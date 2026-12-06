// The offline renderer's GPU path tracer in the browser (WebGPU): the native tracer's own shader (LatheTrace.comp's WEB build,
// translated to WGSL - trace-shaders.js), so a scene traced here is traced as the offline renderer traces it. Its scene comes from the offline renderer as
// the shader receives it (a dump: parameters, lights, triangles, BVH, materials); meshes may be added as instances - each its
// own subtree of the BVH, moved and turned about z - and moved at any time.
//
// Progressive: a sample a pass into each pixel's running sum. Moving an instance starts over only where it was and where it
// is now (its picture, and round it for its shadow); the rest keeps its samples. A backdrop - the scene traced before, by
// The offline renderer, without its instances - seeds every pixel while the view is the one it was traced from: then only where instances
// stand is traced here.
//
//   const t = await createTracer(canvas, { scene, meshes, camera, backdrop, samples })   // (null: no WebGPU)
//   t.setInstances([{ id, mesh, material, position: [x, y, z], turn }])  t.setCamera({ target, distance, ... })
//   t.resize()  t.setView({ cx, cy, scale })  t.ray(x, y)  t.project(p)  await t.colourAt(x, y)  t.onConverged = f  t.destroy()
// opts.film: { width, height } - the picture traced, fixed; the canvas a view of it (setView: zoomed, moved - only shown)
//
// scene: { params, lights, tris, nodes, mats, tex } - ArrayBuffers, as the offline renderer writes them (OOIDGET_UI_GPU_DUMP)
// meshes: { name: { positions, normals (Float32Array xyz), indices (Uint32Array) } }   (the scene's units, z up)
// camera: { target, tilt, yaw (degrees), distance, tanHalf (the tangent of half the view across), aperture, focus }
// backdrop: { rgb: Float32Array (linear, 3 a pixel), size, camera, instances (the ones traced into it) }
// samples: each pixel's most
// atlas: { rgb: Float32Array (linear, 3 a pixel), width, height } - pictures traced before, that setInstances(list, seeds) drops into
//   the pixels a move starts over (seedSamples: their weight, as samples); a seed { from: 'backdrop' | 'atlas', x0, y0, w, h, sx0, sy0 }
import { TRACE, DISPLAY } from './trace-shaders.js'

const MAX_PROBES = 32   // (a move's instances, as they were and as they are)
const MAX_DIRTY = 64   // (the shader's Rows.dirty)

// (the blit: the display pass's 8-bit pixels onto the canvas - through the view: the picture's pixel at the canvas's middle and
//  its pixels a canvas pixel, filtered (bilinear; past its edge, its edge's))
export const BLIT = /* wgsl */ `
@group(0) @binding(0) var<storage, read> px: array<u32>;
@group(0) @binding(1) var<uniform> size: vec4u;   // (the picture's W, H; the canvas's)
@group(0) @binding(2) var<uniform> view: vec4f;   // (cx, cy, scale)
@vertex fn vs(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f { let p = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3)); return vec4f(p[v], 0, 1); }
fn at(x: i32, y: i32) -> vec4f { let i = clamp(x, 0, i32(size.x) - 1); let j = clamp(y, 0, i32(size.y) - 1); return unpack4x8unorm(px[u32(j) * size.x + u32(i)]); }
@fragment fn fs(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let q = view.xy + (fc.xy - vec2f(size.zw) * 0.5) * view.z - 0.5;
  let b = floor(q); let f = q - b; let x = i32(b.x); let y = i32(b.y);
  return mix(mix(at(x, y), at(x + 1, y), f.x), mix(at(x, y + 1), at(x + 1, y + 1), f.x), f.y);
}
`
// (the backdrop's seed: each pixel its linear light, counted as `most` samples - done)
const SEED = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> sums: array<vec4f>;
@group(0) @binding(1) var<storage, read> rgb: array<f32>;
@group(0) @binding(2) var<uniform> s: vec4u;   // (W, H, the backdrop's size, most)
@group(0) @binding(3) var<uniform> a: vec4f;   // (x: backdrop pixels a canvas pixel - the same eye, the same aim; its field and this view's)
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= s.x || g.y >= s.y) { return; }
  let fx = f32(s.z) * 0.5 + (f32(g.x) + 0.5 - f32(s.x) * 0.5) * a.x; let fy = f32(s.z) * 0.5 + (f32(g.y) + 0.5 - f32(s.y) * 0.5) * a.x;
  if (fx < 0.0 || fy < 0.0 || fx >= f32(s.z) || fy >= f32(s.z)) { sums[g.y * s.x + g.x] = vec4f(0.0); return; }
  let k = (u32(fy) * s.z + u32(fx)) * 3u; let n = f32(s.w);
  sums[g.y * s.x + g.x] = vec4f(rgb[k] * n, rgb[k + 1u] * n, rgb[k + 2u] * n, n);
}
`

// (a seed: pixels just started over given a picture traced before - a backdrop's, or a piece's from an atlas - counted as k samples,
//  the trace going on from there)
const SEEDFROM = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> sums: array<vec4f>;
@group(0) @binding(1) var<storage, read> rgb: array<f32>;
@group(0) @binding(2) var<uniform> r: vec4i;   // (the destination's x0, y0, w, h - in the picture)
@group(0) @binding(3) var<uniform> s: vec4i;   // (the source's x0, y0, its width, its height)
@group(0) @binding(4) var<uniform> m: vec4u;   // (the picture's W, H; k)
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let x = r.x + i32(g.x); let y = r.y + i32(g.y);
  if (i32(g.x) >= r.z || i32(g.y) >= r.w || x < 0 || y < 0 || x >= i32(m.x) || y >= i32(m.y)) { return; }
  let sx = s.x + i32(g.x); let sy = s.y + i32(g.y);
  if (sx < 0 || sy < 0 || sx >= s.z || sy >= s.w) { return; }
  let i = u32(y) * m.x + u32(x); let a = sums[i];
  if (a.w > 1.5) { return; }   // (only a pixel just started over)
  let k = u32(sy * s.z + sx) * 3u; let n = f32(m.z);
  sums[i] = a + vec4f(rgb[k] * n, rgb[k + 1u] * n, rgb[k + 2u] * n, n);
}
`

// ---- a mesh's BVH, built as the offline renderer builds it (TriBvh: split at the middle of the widest axis of centres, else at the
//      median; four triangles a leaf; a node, its left half next, then its right) - its triangles packed as the shader's
function packMesh (m, triBase, nodeBase, tris, nodes) {
  const n = m.indices.length / 3, P = m.positions, N = m.normals, I = m.indices
  const cen = new Float32Array(n * 3), tlo = new Float32Array(n * 3), thi = new Float32Array(n * 3)
  for (let t = 0; t < n; t++) for (let a = 0; a < 3; a++) {
    const v0 = P[I[t * 3] * 3 + a], v1 = P[I[t * 3 + 1] * 3 + a], v2 = P[I[t * 3 + 2] * 3 + a]
    cen[t * 3 + a] = (v0 + v1 + v2) / 3; tlo[t * 3 + a] = Math.min(v0, v1, v2); thi[t * 3 + a] = Math.max(v0, v1, v2)
  }
  const idx = new Int32Array(n); for (let i = 0; i < n; i++) idx[i] = i
  const out = []
  const make = (b, e) => {
    const nd = { lo: [1e30, 1e30, 1e30], hi: [-1e30, -1e30, -1e30], first: b, count: e - b, right: -1 }; out.push(nd)
    const clo = [1e30, 1e30, 1e30], chi = [-1e30, -1e30, -1e30]
    for (let i = b; i < e; i++) { const k = idx[i] * 3; for (let a = 0; a < 3; a++) { nd.lo[a] = Math.min(nd.lo[a], tlo[k + a]); nd.hi[a] = Math.max(nd.hi[a], thi[k + a]); clo[a] = Math.min(clo[a], cen[k + a]); chi[a] = Math.max(chi[a], cen[k + a]) } }
    if (e - b <= 4) return
    let ax = 0; for (let a = 1; a < 3; a++) if (chi[a] - clo[a] > chi[ax] - clo[ax]) ax = a
    const mid = (clo[ax] + chi[ax]) / 2
    let i = b, j = e - 1
    while (i <= j) { if (cen[idx[i] * 3 + ax] < mid) i++; else { const t = idx[i]; idx[i] = idx[j]; idx[j] = t; j-- } }
    let m2 = i
    if (m2 === b || m2 === e) { const s = Array.from(idx.subarray(b, e)).sort((x, y) => cen[x * 3 + ax] - cen[y * 3 + ax]); idx.set(s, b); m2 = (b + e) >> 1 }
    nd.count = 0; make(b, m2); nd.right = out.length; make(m2, e)
  }
  if (n) make(0, n)
  const nf = new Float32Array(1), ni32 = new Int32Array(nf.buffer)
  const bits = (x) => { nf[0] = x; return ni32[0] }
  for (const nd of out) nodes.push(bits(nd.lo[0]), bits(nd.lo[1]), bits(nd.lo[2]), 0, bits(nd.hi[0]), bits(nd.hi[1]), bits(nd.hi[2]), 0,
    nd.first + triBase, nd.count, nd.count ? 0 : nd.right + nodeBase, 0)
  for (let k = 0; k < n; k++) {
    const t = idx[k], a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2]
    const v = (i, q) => P[i * 3 + q], nn = (i, q) => N[i * 3 + q]
    tris.push(v(a, 0), v(a, 1), v(a, 2), 0, v(b, 0) - v(a, 0), v(b, 1) - v(a, 1), v(b, 2) - v(a, 2), 0, v(c, 0) - v(a, 0), v(c, 1) - v(a, 1), v(c, 2) - v(a, 2), 0,
      nn(a, 0), nn(a, 1), nn(a, 2), 0, nn(b, 0), nn(b, 1), nn(b, 2), 0, nn(c, 0), nn(c, 1), nn(c, 2), 0, 0, 0, 0, 0, 0, 0, 0, 0)
  }
  return { root: nodeBase, nodes: out.length, tris: n, lo: out[0].lo, hi: out[0].hi }
}

// (the picture's display transform - Display.inc's, for reading a pixel back as it is shown)
const toSrgb = (c) => { c = Math.min(1, Math.max(0, c)); return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055 }
function displayTransform (c, exposure) {
  c = c.map((x) => x * exposure)
  const x = Math.min(...c), offset = x < 0.08 ? x - 6.25 * x * x : 0.04
  c = c.map((v) => v - offset)
  const peak = Math.max(...c), start = 0.76, d = 1 - start
  if (peak >= start) {
    const np = 1 - d * d / (peak + d - start); c = c.map((v) => v * np / peak)
    const gk = 1 - 1 / (0.15 * (peak - np) + 1); c = c.map((v) => v * (1 - gk) + np * gk)
  }
  return c.map(toSrgb)
}

export async function createTracer (canvas, opts) {
  if (!navigator.gpu) return null
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }); if (!adapter) return null
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBuffersPerShaderStage: 8, maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize } })
  const ctx = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({ device, format, alphaMode: 'opaque' })
  const sc = opts.scene, most = opts.samples ?? 1024

  // ---- the scene's triangles and BVH, then each mesh's after them
  const tris = Array.from(new Float32Array(sc.tris)), nodes = Array.from(new Int32Array(sc.nodes))
  const meshes = {}
  for (const [name, m] of Object.entries(opts.meshes || {})) meshes[name] = packMesh(m, tris.length / 32, nodes.length / 12, tris, nodes)
  const storage = (data) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, data); return b }
  const params = new Float32Array(sc.params.slice(0)), pu = new Int32Array(params.buffer), puu = new Uint32Array(params.buffer)
  const bufs = {
    P: device.createBuffer({ size: params.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
    L: storage(new Uint8Array(sc.lights)), T: storage(new Float32Array(tris)), N: storage(new Int32Array(nodes)), M: storage(new Uint8Array(sc.mats)),
    X: storage(sc.tex && sc.tex.byteLength ? new Uint8Array(sc.tex) : new Uint32Array(4)),
    R: device.createBuffer({ size: 64 + 16 * MAX_DIRTY + 32 * (64 + MAX_PROBES), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
    V: device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
    B: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    Vw: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    S: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    A: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  }
  const trace = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: TRACE }), entryPoint: 'main' } })
  const display = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: DISPLAY }), entryPoint: 'main' } })
  const blitMod = device.createShaderModule({ code: BLIT })
  const blit = device.createRenderPipeline({ layout: 'auto', vertex: { module: blitMod, entryPoint: 'vs' }, fragment: { module: blitMod, entryPoint: 'fs', targets: [{ format }] } })
  const seedPipe = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: SEED }), entryPoint: 'main' } })
  const bd = opts.backdrop, bdBuf = bd ? storage(bd.rgb) : null
  const seedFrom = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: SEEDFROM }), entryPoint: 'main' } })
  const atlasBuf = opts.atlas ? storage(opts.atlas.rgb) : null, seedK = opts.seedSamples ?? 128
  const seedU = [0, 1, 2].map(() => device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }))
  let seeds = []   // (waiting for the pass that starts their pixels over: { from: 'backdrop' | 'atlas', x0, y0, w, h, sx0, sy0 })

  // ---- what changes: the size, the camera, the instances
  // (the picture traced: the canvas's size - or, with opts.film, a size of its own, the canvas a view of it: zoomed and moved
  //  by setView, nothing traced again)
  let CW = 0, CH = 0, view = null
  let W = 0, H = 0, sums = null, px = null, bindT = null, bindD = null, bindB = null, bindS = null
  let camera = { ...opts.camera }, instances = [], area = null, done = 0, dirty = [], probes = [], raf = 0, alive = true, perFrame = 1, onConverged = null
  const exposure = params[26]
  function frameOf (c) {   // (as the offline renderer's camera: forward from tilt and yaw, right level, up)
    const t = c.tilt * Math.PI / 180, y = c.yaw * Math.PI / 180
    const f = [Math.sin(t) * Math.sin(y), -Math.sin(t) * Math.cos(y), -Math.cos(t)], r = [Math.cos(y), Math.sin(y), 0]
    let u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
    if (u[2] < 0 || (u[2] === 0 && u[1] > 0)) u = u.map((x) => -x)
    return { f, r, up: u }
  }
  function writeParams () {
    const { f, r, up } = frameOf(camera)
    params.set(camera.target, 0); params.set(r, 4); params.set(up, 8); params.set(f, 12)
    params[3] = Math.max(params[3], camera.distance * 2)   // (far: past everything)
    params[18] = camera.aperture ?? 0; params[19] = camera.focus ?? 0
    pu[28] = W; pu[29] = H; pu[30] = 1; if (opts.bounces) pu[31] = opts.bounces; pu[32] = 0; pu[33] = 0; pu[35] = 0   // (a sample a pass; not oblique, the whole scene, not adaptive)
    params[52] = camera.tanHalf; params[53] = camera.distance; params[54] = 0
    puu[42] = 0; puu[43] = 0
    device.queue.writeBuffer(bufs.P, 0, params)
  }
  function writeView () {
    const v = view || { cx: W / 2, cy: H / 2, scale: W / Math.max(1, CW) }
    device.queue.writeBuffer(bufs.B, 0, new Uint32Array([W, H, CW, CH])); device.queue.writeBuffer(bufs.Vw, 0, new Float32Array([v.cx, v.cy, v.scale, 0]))
  }
  function resize () {
    const dpr = Math.min(window.devicePixelRatio || 1, opts.maxDpr ?? 1.5)
    CW = canvas.width = Math.max(8, Math.round(canvas.clientWidth * dpr)); CH = canvas.height = Math.max(8, Math.round(canvas.clientHeight * dpr))
    const w = opts.film ? opts.film.width : CW, h = opts.film ? opts.film.height : CH
    if (w === W && h === H && sums) { writeView(); present(); return }
    W = w; H = h
    if (sums) { sums.destroy(); px.destroy() }
    sums = device.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST })
    px = device.createBuffer({ size: W * H * 4, usage: GPUBufferUsage.STORAGE })
    const e = (b, i) => ({ binding: i, resource: { buffer: b } })
    bindT = device.createBindGroup({ layout: trace.getBindGroupLayout(0), entries: [e(bufs.P, 0), e(bufs.L, 1), e(bufs.T, 2), e(bufs.N, 3), e(bufs.M, 4), e(sums, 5), e(bufs.X, 7), e(bufs.R, 8)] })
    bindD = device.createBindGroup({ layout: display.getBindGroupLayout(0), entries: [e(sums, 0), e(px, 1), e(bufs.V, 2)] })
    bindB = device.createBindGroup({ layout: blit.getBindGroupLayout(0), entries: [e(px, 0), e(bufs.B, 1), e(bufs.Vw, 2)] })
    if (bdBuf) bindS = device.createBindGroup({ layout: seedPipe.getBindGroupLayout(0), entries: [e(sums, 0), e(bdBuf, 1), e(bufs.S, 2), e(bufs.A, 3)] })
    const v = new ArrayBuffer(16); new Int32Array(v).set([W, H, 0]); new Float32Array(v)[3] = exposure; device.queue.writeBuffer(bufs.V, 0, v)
    writeView()
    restart()
  }
  // (the backdrop holds this view: the same eye and aim - any lens, while it has most of a pixel for each of this view's)
  const bdScale = () => bd.size / Math.max(W, H) * camera.tanHalf / bd.camera.tanHalf
  const sameView = () => bd && ['tilt', 'yaw', 'distance'].every((k) => Math.abs(bd.camera[k] - camera[k]) < 1e-6) && bd.camera.target.every((v, k) => Math.abs(v - camera.target[k]) < 1e-6) && bdScale() >= 0.7
  const same = (a, b) => a && b && a.mesh === b.mesh && a.material === b.material && Math.abs((a.turn ?? 0) - (b.turn ?? 0)) < 1e-6 && a.position.every((v, k) => Math.abs(v - b.position[k]) < 1e-4)
  const union = (a, b) => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b)
  // (from nothing; or, while the view is the backdrop's, from the backdrop - every pixel done but where an instance stands)
  function restart () {
    if (!sums) return
    writeParams(); dirty = []
    if (sameView()) {
      const a = bdScale(); device.queue.writeBuffer(bufs.S, 0, new Uint32Array([W, H, bd.size, most])); device.queue.writeBuffer(bufs.A, 0, new Float32Array([a, 0, 0, 0]))
      const enc = device.createCommandEncoder(), cp = enc.beginComputePass(); cp.setPipeline(seedPipe); cp.setBindGroup(0, bindS); cp.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); cp.end(); device.queue.submit([enc.finish()])
      // (traced here: an instance not in the backdrop as it is now, and where one the backdrop holds is no longer)
      const baked = bd.instances || [], held = (a, list) => list.some((b) => same(a, b))
      probes = [...instances.filter((it) => !held(it, baked)), ...baked.filter((b) => !held(b, instances))]
      const rects = probes.map(footprint).filter((r) => r[2] > r[0] && r[3] > r[1])
      dirty = rects.length > MAX_DIRTY ? [rects.reduce((u, r) => union(u, r), null)] : rects
      area = dirty.length ? dirty.reduce((u, r) => union(u, r), null) : null
      // (a window wider than the backdrop's field: the rest of it traced here)
      if (Math.max(W, H) / 2 * a > bd.size / 2) { area = [0, 0, W, H]; dirty = []; probes = [] }
      done = area ? 0 : most; wake(); return
    }
    probes = []; device.queue.writeBuffer(sums, 0, new Float32Array(W * H * 4)); area = [0, 0, W, H]; done = 0; wake()
  }

  // (a canvas CSS pixel's place in the picture, and back)
  function toFilm (x, y) {
    const v = view || { cx: W / 2, cy: H / 2, scale: W / Math.max(1, CW) }, k = CW / Math.max(1, canvas.clientWidth)
    return [v.cx + (x * k - CW / 2) * v.scale, v.cy + (y * k - CH / 2) * v.scale]
  }
  function fromFilm (fx, fy) {
    const v = view || { cx: W / 2, cy: H / 2, scale: W / Math.max(1, CW) }, k = CW / Math.max(1, canvas.clientWidth)
    return [((fx - v.cx) / v.scale + CW / 2) / k, ((fy - v.cy) / v.scale + CH / 2) / k]
  }

  // ---- the camera's rays: as the shader's (a perspective eye distance back from the target, its view tanHalf across)
  function rayPx (x, y) {
    const { f, r, up } = frameOf(camera), k = 1 / (Math.max(W, H) / 2), nx = (x - W / 2) * k * camera.tanHalf, ny = (H / 2 - y) * k * camera.tanHalf
    const d = f.map((v, i) => v + r[i] * nx + up[i] * ny), l = Math.hypot(...d)
    return { origin: camera.target.map((t, i) => t - f[i] * camera.distance), dir: d.map((v) => v / l) }
  }
  function projectPx (p) {
    const { f, r, up } = frameOf(camera), o = camera.target.map((t, i) => t - f[i] * camera.distance), d = p.map((v, i) => v - o[i])
    const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2], k = Math.max(W, H) / 2 / camera.tanHalf
    return [W / 2 + (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / z * k, H / 2 - (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / z * k]
  }
  // (where an instance shows: its box, and round its foot for its shadow, as pixels)
  function footprint (it) {
    const m = meshes[it.mesh]; if (!m) return [0, 0, 0, 0]
    const rr = Math.max(Math.abs(m.lo[0]), Math.abs(m.lo[1]), m.hi[0], m.hi[1]), h = m.hi[2], spread = rr + h * 0.8 + 6
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) for (const [z, s] of [[it.position[2] + h, rr], [it.position[2], spread], [0, spread]]) {
      const [x, y] = projectPx([it.position[0] + dx * s, it.position[1] + dy * s, z])
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    }
    const pad = 6 + (camera.aperture ? 6 : 0)
    return [Math.max(0, Math.floor(x0 - pad)), Math.max(0, Math.floor(y0 - pad)), Math.min(W, Math.ceil(x1 + pad)), Math.min(H, Math.ceil(y1 + pad))]
  }
  function setInstances (list, withSeeds = []) {
    const before = new Map(instances.map((it) => [it.id, it])), after = new Map(list.map((it) => [it.id, it]))
    const moved = []   // (each changed instance as it was and as it is: the probes - only the pixels they touch start over)
    for (const [id, it] of after) if (!same(it, before.get(id))) { moved.push(it); if (before.get(id)) moved.push(before.get(id)) }
    for (const [id, it] of before) if (!after.has(id)) moved.push(it)
    instances = list.filter((it) => meshes[it.mesh]).slice(0, 64)
    if (!W) return
    const rects = moved.map(footprint).filter((r) => r[2] > r[0] && r[3] > r[1]); if (!rects.length) return
    // (added to what is still waiting for a pass - several moves a frame, a drag's, all start over; past the probes' room,
    //  their rectangles whole)
    const pending = dirty.length > 0
    if (!(pending && !probes.length)) {
      const more = [...(pending ? probes : []), ...moved.filter((it) => meshes[it.mesh])]
      probes = more.length > MAX_PROBES ? [] : more
    }
    seeds = [...(pending ? seeds : []), ...withSeeds]
    const all = [...(pending ? dirty : []), ...rects]
    dirty = all.length > MAX_DIRTY ? [all.reduce((a, r) => union(a, r), null)] : all
    area = dirty.reduce((a, r) => union(a, r), done >= most ? null : area); done = 0; wake()
  }
  function writeRows (rects, probe) {
    const all = [...instances, ...probe], n = instances.length
    const b = new ArrayBuffer(64 + 16 * MAX_DIRTY + 32 * Math.max(1, all.length)), i32 = new Int32Array(b), f32 = new Float32Array(b)
    i32.set([area[1], area[3], area[0], area[2], n, most, rects.length, probe.length], 0)
    rects.forEach((r, k) => i32.set(r, 8 + k * 4))
    const base = 8 + MAX_DIRTY * 4
    all.forEach((it, k) => {
      const m = meshes[it.mesh], t = it.turn ?? 0
      f32.set(it.position, base + k * 8); i32[base + k * 8 + 3] = m.root
      f32.set([Math.cos(t), Math.sin(t), it.material ?? -1, 0], base + k * 8 + 4)
    })
    device.queue.writeBuffer(bufs.R, 0, b)
  }
  function pass (rects, probe) {
    writeRows(rects, probe)
    const enc = device.createCommandEncoder(), cp = enc.beginComputePass()
    cp.setPipeline(trace); cp.setBindGroup(0, bindT); cp.dispatchWorkgroups(Math.ceil((area[2] - area[0]) / 8), Math.ceil((area[3] - area[1]) / 8)); cp.end()
    device.queue.submit([enc.finish()])
  }
  function seedPass (list) {
    for (const sd of list) {
      const src = sd.from === 'atlas' ? atlasBuf : bdBuf, sw = sd.from === 'atlas' ? opts.atlas.width : bd.size, sh = sd.from === 'atlas' ? opts.atlas.height : bd.size
      if (!src) continue
      device.queue.writeBuffer(seedU[0], 0, new Int32Array([sd.x0, sd.y0, sd.w, sd.h]))
      device.queue.writeBuffer(seedU[1], 0, new Int32Array([sd.sx0, sd.sy0, sw, sh]))
      device.queue.writeBuffer(seedU[2], 0, new Uint32Array([W, H, seedK, 0]))
      const e = (b, i) => ({ binding: i, resource: { buffer: b } })
      const bg = device.createBindGroup({ layout: seedFrom.getBindGroupLayout(0), entries: [e(sums, 0), e(src, 1), e(seedU[0], 2), e(seedU[1], 3), e(seedU[2], 4)] })
      const enc = device.createCommandEncoder(), cp = enc.beginComputePass(); cp.setPipeline(seedFrom); cp.setBindGroup(0, bg)
      cp.dispatchWorkgroups(Math.ceil(sd.w / 8), Math.ceil(sd.h / 8)); cp.end(); device.queue.submit([enc.finish()])
    }
  }
  function present () {
    const enc = device.createCommandEncoder(), cp = enc.beginComputePass()
    cp.setPipeline(display); cp.setBindGroup(0, bindD); cp.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); cp.end()
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] })
    rp.setPipeline(blit); rp.setBindGroup(0, bindB); rp.draw(3); rp.end(); device.queue.submit([enc.finish()])
  }
  // (each frame: as many passes as fit in about 25 ms, the first clearing the moved ones' rectangles)
  async function tick () {
    if (!alive || !W) return
    const t0 = performance.now()
    for (let k = 0; k < perFrame && done < most && area; k++) {
      const fresh = dirty.length > 0
      pass(dirty, fresh ? probes : []); dirty = []; probes = []; done++
      if (fresh && seeds.length) { seedPass(seeds); seeds = [] }
    }
    present()
    await device.queue.onSubmittedWorkDone()
    const ms = performance.now() - t0
    perFrame = Math.max(1, Math.min(64, Math.round(perFrame * (ms < 16 ? 1.3 : ms > 32 ? 0.7 : 1)) || 1))
    if (done < most && area) wake(); else if (onConverged) onConverged()
  }
  // (the next frame - or, where frames are not drawn (a hidden window), a moment later: the trace goes on regardless)
  let timer = 0
  const next = () => { if (raf) cancelAnimationFrame(raf); clearTimeout(timer); raf = 0; timer = 0; tick() }
  function wake () { if (raf || timer || !alive) return; raf = requestAnimationFrame(next); timer = setTimeout(next, 100) }

  setInstances(opts.instances || []); resize()
  return {
    setInstances,
    setCamera (c) { camera = { ...camera, ...c }; restart() },
    get camera () { return { ...camera, target: camera.target.slice() } },
    resize,
    // (the view: the picture's pixel at the canvas's middle, and its pixels a canvas pixel - only shown, never traced)
    setView (v) { view = v ? { ...v } : null; if (sums) { writeView(); present() } },
    get view () { return view ? { ...view } : { cx: W / 2, cy: H / 2, scale: W / Math.max(1, CW) } },
    get film () { return [W, H] },
    filmAt (p) { return projectPx(p) },   // (a point's pixel in the picture traced)
    ray (x, y) { return rayPx(...toFilm(x, y)) },
    project (p) { return fromFilm(...projectPx(p)) },
    async colourAt (x, y) {   // (a CSS pixel's colour as shown now - a page's background to match)
      const [fx, fy] = toFilm(x, y), i = Math.max(0, Math.min(W - 1, Math.round(fx))), j = Math.max(0, Math.min(H - 1, Math.round(fy)))
      const rb = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
      const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(sums, (j * W + i) * 16, rb, 0, 16); device.queue.submit([enc.finish()])
      await rb.mapAsync(GPUMapMode.READ); const a = new Float32Array(rb.getMappedRange().slice(0)); rb.destroy()
      const c = displayTransform([0, 1, 2].map((k) => a[k] / Math.max(1, a[3])), exposure).map((v) => Math.round(v * 255))
      return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
    },
    capture () { present(); return new Promise((r) => canvas.toBlob(r, 'image/png')) },
    set onConverged (f) { onConverged = f },
    get samples () { return done },
    get tracing () { return area && done < most ? area.slice() : null },   // (the rectangle still being traced, in canvas pixels)
    destroy () { alive = false; if (raf) cancelAnimationFrame(raf); device.destroy() }
  }
}
