// Procedural fields on the web (the Ooidget Component Format's "Procedural fields"): a field description - gradient noise, its
// sums, cellular noise, operations, ramps, and the author's own code in the field subset of ECMAScript, or WGSL - compiled to
// WGSL by the offline renderer's C++ (fields.wasm: the same compiler native runs), then run by WebGPU, which compiles it to the GPU's
// code. Pipelines kept by their source. Without WebGPU a field is unsupported, as the specification has it - not evaluated
// more slowly some other way.
//
//   const F = await createFields()                       (null: no WebGPU)
//   F.compile(description)  -> { wgsl, colour, error }   (error: what is wrong, with its line and column)
//   await F.render(description, width, height, { x0, y0, step, z0 })  -> ImageData (sRGB, straight alpha) | { error }
import { FIELDS } from './fields-shaders.js'

export async function loadFieldCompiler (url = new URL('./fields.wasm', import.meta.url)) {
  const wasi = new Proxy({}, { get: () => () => 0 })
  const { instance } = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), { wasi_snapshot_preview1: wasi })
  const x = instance.exports; x._initialize?.()
  const enc = new TextEncoder(), dec = new TextDecoder()
  return (description) => {
    const s = enc.encode(typeof description === 'string' ? description : JSON.stringify(description))
    const p = x.fl_alloc(s.length), len = x.fl_alloc(4)
    new Uint8Array(x.memory.buffer).set(s, p)
    const r = x.fl_compile(p, s.length, len), n = new Int32Array(x.memory.buffer)[len / 4]
    const out = JSON.parse(dec.decode(new Uint8Array(x.memory.buffer, r, n).slice()))
    x.fl_free(p); x.fl_free(len)
    return out
  }
}

export async function createFields (opts = {}) {
  if (!navigator.gpu) return null
  const adapter = await navigator.gpu.requestAdapter(); if (!adapter) return null
  const device = opts.device || await adapter.requestDevice()
  const compileFn = opts.compiler || await loadFieldCompiler(opts.wasmUrl)
  const pipes = new Map()   // (WGSL -> its pipeline)
  const shader = (field) => `struct Grid { w: u32, h: u32, x0: f32, y0: f32, step: f32, z0: f32, pad0: f32, pad1: f32 }
@group(0) @binding(0) var<storage, read_write> fields_out: array<vec4f>;
@group(0) @binding(1) var<uniform> fields_grid: Grid;
${FIELDS}
${field}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) q: vec3u) {
  if (q.x >= fields_grid.w || q.y >= fields_grid.h) { return; }
  fields_out[q.y * fields_grid.w + q.x] = field(vec3f(fields_grid.x0 + f32(q.x) * fields_grid.step, fields_grid.y0 + f32(q.y) * fields_grid.step, fields_grid.z0));
}`
  async function pipeline (wgsl) {
    let p = pipes.get(wgsl); if (p) return p
    const module = device.createShaderModule({ code: shader(wgsl) })
    const info = await module.getCompilationInfo(); const bad = info.messages.find((m) => m.type === 'error')
    if (bad) return { error: `the field's WGSL (line ${bad.lineNum}): ${bad.message}` }
    p = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } }); pipes.set(wgsl, p); return p
  }
  const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
  return {
    device,
    compile: compileFn,
    // (the field over a grid: width x height points from (x0, y0), a step apart, at z0 - in the description's units)
    async render (description, width, height, { x0 = 0, y0 = 0, step = 1, z0 = 0 } = {}) {
      const c = compileFn(description); if (c.error) return { error: c.error }
      const pipe = await pipeline(c.wgsl); if (pipe.error) return pipe
      const bytes = width * height * 16
      const out = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })
      const grid = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      const read = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
      const g = new ArrayBuffer(32); new Uint32Array(g, 0, 2).set([width, height]); new Float32Array(g, 8, 4).set([x0, y0, step, z0])
      device.queue.writeBuffer(grid, 0, g)
      const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: out } }, { binding: 1, resource: { buffer: grid } }] })
      const enc = device.createCommandEncoder(), pass = enc.beginComputePass()
      pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8)); pass.end()
      enc.copyBufferToBuffer(out, 0, read, 0, bytes); device.queue.submit([enc.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const f = new Float32Array(read.getMappedRange()), img = new ImageData(width, height)
      for (let k = 0; k < width * height; k++) {
        for (let q = 0; q < 3; q++) img.data[k * 4 + q] = Math.round(Math.min(1, Math.max(0, toSrgb(f[k * 4 + q]))) * 255)
        img.data[k * 4 + 3] = Math.round(Math.min(1, Math.max(0, f[k * 4 + 3])) * 255)
      }
      read.unmap(); out.destroy(); grid.destroy(); read.destroy()
      return img
    }
  }
}
