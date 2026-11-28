// GPU host only. Scene decode, camera, triangle sorting and packing are the baker C++/WASM.
// Input: OORA v1 archive written by bake_raster { scene_out: 'scene.oora' }.
import { RASTERVERT, RASTERFRAG, RASTERWIRE, RASTERHIDDEN } from './raster-shaders.js'

export async function createRaster (canvas, options = {}) {
  if (!navigator.gpu) throw new Error('No raster GPU: WebGPU is unavailable')
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) throw new Error('No raster GPU: no WebGPU adapter')
  const device = await adapter.requestDevice()
  let wasm
  const wasi = new Proxy({}, { get: (_, name) => (...args) => {
    if (name === 'proc_exit') throw new Error(`raster WASM exited: ${args[0]}`)
    if (name === 'random_get') { crypto.getRandomValues(new Uint8Array(wasm.memory.buffer, args[0], args[1])); return 0 }
    if (name === 'clock_time_get') { new DataView(wasm.memory.buffer).setBigUint64(args[2], BigInt(Math.round(performance.now() * 1e6)), true); return 0 }
    if (name === 'environ_sizes_get' || name === 'args_sizes_get') { const view = new DataView(wasm.memory.buffer); view.setUint32(args[0], 0, true); view.setUint32(args[1], 0, true); return 0 }
    if (name === 'fd_write') { new DataView(wasm.memory.buffer).setUint32(args[3], 0, true); return 0 }
    return 0
  } })
  const bytes = await (await fetch(options.wasm || new URL('./raster.wasm', import.meta.url))).arrayBuffer()
  const instance = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi })
  wasm = instance.instance.exports
  if (wasm._initialize) wasm._initialize()
  if (!wasm.rw_load) throw new Error('raster.wasm is missing the baker raster exports; rebuild with tools/web_wasm.py')
  const archive = options.scene instanceof ArrayBuffer ? options.scene : await (await fetch(options.scene)).arrayBuffer()
  const address = wasm.cw_alloc(archive.byteLength)
  if (!address) throw new Error('Raster WASM scene allocation failed')
  new Uint8Array(wasm.memory.buffer, address, archive.byteLength).set(new Uint8Array(archive))
  const loaded = wasm.rw_load(address, archive.byteLength); wasm.cw_free(address)
  if (!loaded) throw new Error('Invalid OORA raster scene')
  const context = canvas.getContext('webgpu'), format = 'rgba8unorm'
  context.configure({ device, format, alphaMode: 'premultiplied', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST })
  const layout = device.createBindGroupLayout({ entries: Array.from({ length: 5 }, (_, binding) => ({ binding, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } })) })
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] })
  const vertex = { module: device.createShaderModule({ code: RASTERVERT }), entryPoint: 'main' }
  const blend = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } }
  const pipeline = (code, write, compare) => device.createRenderPipelineAsync({ layout: pipelineLayout, vertex,
    fragment: { module: device.createShaderModule({ code }), entryPoint: 'main', targets: [{ format, blend }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' }, multisample: { count: 4 },
    depthStencil: { format: 'depth32float', depthWriteEnabled: write, depthCompare: compare } })
  const [solid, glass, wire, hidden] = await Promise.all([pipeline(RASTERFRAG, true, 'less'), pipeline(RASTERFRAG, false, 'less-equal'), pipeline(RASTERWIRE, false, 'less-equal'), pipeline(RASTERHIDDEN, false, 'greater')])
  let colour, depth, output, width = 0, height = 0, group, stopped = false, pending = 0
  const buffers = []
  const camera = { yaw: 0, tilt: 30, extent: wasm.rw_extent(), perspective: 0, distance: 10, ...options.camera }
  let mode = options.mode || 'solid', overlay = !!options.overlay
  function draw () {
    pending = 0
    if (stopped) return
    const w = canvas.width, h = canvas.height
    if (!w || !h) return
    if (width !== w || height !== h) {
      colour?.destroy(); depth?.destroy(); output?.destroy(); width = w; height = h
      colour = device.createTexture({ size: [w, h], format, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT })
      output = device.createTexture({ size: [w, h], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC })
      depth = device.createTexture({ size: [w, h], format: 'depth32float', sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT })
    }
    const target = camera.target || [0, 0, 0]
    wasm.rw_camera(camera.yaw, camera.tilt, camera.extent, w, h, camera.perspective, camera.distance, ...target, camera.target ? 1 : 0, mode === 'wire' ? 1 : 0, overlay ? 1 : 0, options.lineWidth || 1.2)
    let changed = !group
    for (let i = 0; i < 5; ++i) {
      const size = Math.max(16, wasm.rw_bytes(i))
      if (!buffers[i] || buffers[i].size < size) { buffers[i]?.destroy(); buffers[i] = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); changed = true }
      const count = wasm.rw_bytes(i)
      if (count) device.queue.writeBuffer(buffers[i], 0, wasm.memory.buffer, wasm.rw_buffer(i), count)
    }
    if (changed) group = device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) })
    const encoder = device.createCommandEncoder(), pass = encoder.beginRenderPass({
      colorAttachments: [{ view: colour.createView(), resolveTarget: output.createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'discard' }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' }
    })
    const count = wasm.rw_count(), opaque = wasm.rw_opaque()
    pass.setBindGroup(0, group); pass.setPipeline(solid); pass.draw(mode === 'wire' ? count : opaque)
    if (mode !== 'wire') { pass.setPipeline(glass); pass.draw(count - opaque, 1, opaque) }
    if (mode === 'wire' || overlay) { pass.setPipeline(hidden); pass.draw(count); pass.setPipeline(wire); pass.draw(count) }
    pass.end(); encoder.copyTextureToTexture({ texture: output }, { texture: context.getCurrentTexture() }, [width, height]); device.queue.submit([encoder.finish()])
  }
  const request = () => { if (!pending && !stopped) pending = requestAnimationFrame(draw) }
  let pointer
  const down = e => { pointer = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId) }
  const move = e => { if (!pointer) return; camera.yaw += (e.clientX - pointer[0]) * .5; camera.tilt = Math.max(0, Math.min(179, camera.tilt + (e.clientY - pointer[1]) * .5)); pointer = [e.clientX, e.clientY]; request() }
  const up = () => { pointer = null }
  const wheel = e => { e.preventDefault(); const scale = Math.exp(e.deltaY * .001); camera.extent *= scale; camera.distance *= scale; request() }
  canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('wheel', wheel, { passive: false })
  draw()
  return { draw, resize: request, setCamera (value) { Object.assign(camera, value); request() }, setMode (value, edges = false) { if (!['solid', 'wire'].includes(value)) throw new Error('mode must be solid or wire'); mode = value; overlay = edges; request() },
    async read () { await device.queue.onSubmittedWorkDone(); const stride = Math.ceil(width * 4 / 256) * 256; const buffer = device.createBuffer({ size: stride * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); const encoder = device.createCommandEncoder(); encoder.copyTextureToBuffer({ texture: output }, { buffer, bytesPerRow: stride }, [width, height]); device.queue.submit([encoder.finish()]); await buffer.mapAsync(GPUMapMode.READ); const src = new Uint8Array(buffer.getMappedRange()), out = new Uint8Array(width * height * 4); for (let y = 0; y < height; ++y) out.set(src.subarray(y * stride, y * stride + width * 4), y * width * 4); buffer.unmap(); buffer.destroy(); return out },
    destroy () { stopped = true; cancelAnimationFrame(pending); colour?.destroy(); depth?.destroy(); output?.destroy(); buffers.forEach(b => b.destroy()); context.unconfigure(); device.destroy(); canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up); canvas.removeEventListener('wheel', wheel) }
  }
}
