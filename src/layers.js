// The hybrid renderer's compositor on the web: a scene path traced by the offline renderer as layers - its set once, each object its
// picture, the light its shadow keeps and the light its reflection adds - put together on the GPU with nothing traced, shown
// through the offline renderer's display transform. The same code decides it as native: the camera, the order and the reach of each object's
// layers are the offline renderer's C++ (render/Composite.cpp) compiled to WebAssembly (composite.wasm); the compositing is its GPU shader
// (render/shaders/Composite.comp) in WGSL. A moved object puts together only the pixels its layers reach, before and after.
//
//   const L = await createLayers(canvas, { set, atlas, camera, exposure })   // (null: no WebGPU)
//   L.setSprites([{ id, tile: [x, y], foot: [x, y, z], lift, ground, opacity }])   (ground false: its picture alone - set aside off the surface)  L.setMarks([{ centre: [x, y], z, half, rgb, alpha }])
//   L.setMirror([[x, y, z] x 4])   (the surface that reflects)  L.setView({ cx, cy, scale })  L.resize()  L.ray(x, y)  L.project(p)
// marks: squares on the set - highlighted, over it and its shadows, under the pictures
// opts.top: a second canvas, over the first - the pictures drawn there, transparent round them, the set and its ground layers on
//   the first: a page's own layer (an Ooidget component, say) between the two
// Light as RGBE (Composite.h): 4 bytes a pixel, as QOI decodes it - kept so on the GPU too, a quarter of floats' size
// set: { rgbe: Uint8Array, width, height } - the static scene, from the camera
// atlas: { colour: Uint8Array (premultiplied, RGBE), cover: Uint8Array (4 a pixel: alpha, light kept, -, -), reflect: Uint8Array
//          (RGBE), width, height, tile } - each object's layers, a tile each, its foot in the middle
// camera: { yaw, tilt (degrees), target: [x, y, z], upp } - orthographic, as the offline renderer traced the layers
// opts.detail: () => Promise<{ factor, atlas, at, set: { width, height }, tileSize, tile(k) => Promise<Uint8Array (RGBE)> }> - a
//   finer level (factor times the set's resolution), streamed as a map is: asked for the first time the view zooms past the set's
//   own pixels, then only the tiles the view shows fetched, put together where they are and faded in over the set. Which tiles,
//   where they go and what a change makes stale: the offline renderer's C++ (render/Tiles.cpp), in the same WebAssembly. A sprite's `key` names
//   its tile in the detail atlas (at[key])
// opts.live: { archive: Uint8Array (OOSH - the offline renderer's receivers: each one's first hit and its direct light from each light sample),
//   scale, x0, y0 (where the receivers' grid lies over the picture: a receiver's centre at (x + .5) * scale + x0 - .5), meshes:
//   { name: Uint8Array (the shadow pass's triangles - a corner and two edges, 4 floats each) } } - the objects' shadows cast
//   live where they stand, on the GPU (the offline renderer's Shadows pass, render/Shadows.*), in place of each one's baked shadow; a sprite's
//   body: { mesh, turn (radians about z), transmission, ior, absorption: [r, g, b] (a unit's extinction) } - at its foot, raised
//   by its lift. Which receivers a move reaches, what a pose is and how many groups a pass takes: the C++, in WebAssembly
import { COMPOSITE, SHADOWS } from './trace-shaders.js'
import { BLIT } from './trace.js'

// ---- the compositor's C++, as WebAssembly
// (a detail tile over the set's picture: its rectangle in the canvas, its pixels sampled as the set's are - Composite's output, one slot)
const TILE = /* wgsl */ `
@group(0) @binding(0) var<storage, read> px: array<u32>;
@group(0) @binding(1) var<uniform> place: array<vec4f, 2>;   // (its x0, y0, w, h in the detail picture; the detail's factor)
@group(0) @binding(2) var<uniform> size: vec4u;              // (the set's W, H; the canvas's)
@group(0) @binding(3) var<uniform> view: vec4f;              // (cx, cy, scale - in the set's pixels)
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let c = array(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1))[i];
  let b = (place[0].xy + c * place[0].zw) / place[1].x;                       // (the set's pixels)
  let s = (b - view.xy) / view.z + vec2f(size.zw) * 0.5;                      // (the canvas's)
  return vec4f(s.x / f32(size.z) * 2.0 - 1.0, 1.0 - s.y / f32(size.w) * 2.0, 0, 1);
}
fn at(x: i32, y: i32) -> vec4f { let w = i32(place[0].z); let i = clamp(x, 0, w - 1); let j = clamp(y, 0, i32(place[0].w) - 1); return unpack4x8unorm(px[u32(j * w + i)]); }
@fragment fn fs(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let q = (view.xy + (fc.xy - vec2f(size.zw) * 0.5) * view.z) * place[1].x - place[0].xy - 0.5;
  let b = floor(q); let f = q - b; let x = i32(b.x); let y = i32(b.y);
  return mix(mix(at(x, y), at(x + 1, y), f.x), mix(at(x, y + 1), at(x + 1, y + 1), f.x), f.y);
}
`

export async function loadComposite (url = new URL('./composite.wasm', import.meta.url)) {
  const wasi = new Proxy({}, { get: () => () => 0 })   // (its few WASI imports - files it never opens - answered with nothing)
  const { instance } = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), { wasi_snapshot_preview1: wasi })
  const x = instance.exports; x._initialize?.()
  const scratch = x.cw_alloc(4096), f32 = () => new Float32Array(x.memory.buffer), i32 = () => new Int32Array(x.memory.buffer)
  return {
    ortho (c, width, height) { x.cw_ortho(c.yaw, c.tilt, c.target[0], c.target[1], c.target[2], c.upp, width, height) },
    project (p) { x.cw_project(p[0], p[1], p[2], scratch); const m = f32(); return [m[scratch / 4], m[scratch / 4 + 1]] },
    ray (px, py) { x.cw_ray(px, py, scratch); const m = f32(), o = scratch / 4; return { origin: [m[o], m[o + 1], m[o + 2]], dir: [m[o + 3], m[o + 4], m[o + 5]] } },
    depth (p) { return x.cw_depth(p[0], p[1], p[2]) },
    // (sprites: { tileX, tileY, footX, footY, lift, depth } -> the GPU's records, back to front)
    records (atlas, sprites) {
      const n = sprites.length, inp = x.cw_alloc(Math.max(1, n) * 32), out = x.cw_alloc(Math.max(1, n) * 32)
      const m = f32(); sprites.forEach((s, k) => m.set([s.tileX, s.tileY, s.footX, s.footY, s.lift, s.depth, s.ground === false ? 0 : 1, s.opacity ?? 1], inp / 4 + k * 8))
      const count = x.cw_records(atlas.width, atlas.height, atlas.tile, inp, n, out), r = i32().slice(out / 4, out / 4 + count)
      x.cw_free(inp); x.cw_free(out); return r
    },
    // (an object's outline in its tile - Composite.h's silhouette: loops of [x, y] in the tile's pixels; cover: the tile's, w x h)
    silhouette (cover, w, h) {
      const p = x.cw_alloc(cover.length), out = x.cw_alloc(65536 * 4); new Uint8Array(x.memory.buffer).set(cover, p)
      const n = x.cw_silhouette(p, w, h, out, 65536), m = f32().slice(out / 4, out / 4 + n); x.cw_free(p); x.cw_free(out)
      const loops = []; for (let k = 0; k < n;) { const c = m[k++], loop = []; for (let j = 0; j < c; j++, k += 2) loop.push([m[k], m[k + 1]]); loops.push(loop) }
      return loops
    },
    // (a square's mark: its GPU record - 12 numbers as ints - and its reach)
    mark (centre, z, half, rgb, alpha) {
      x.cw_mark(centre[0], centre[1], z, half, rgb[0], rgb[1], rgb[2], alpha, scratch); const m = i32()
      return { rec: m.slice(scratch / 4, scratch / 4 + 12), reach: Array.from(m.slice(scratch / 4 + 12, scratch / 4 + 16)) }
    },
    // (Tiles.h: a detail level streamed in tiles)
    tiles: {
      wanted (v, cw, ch, f) { return x.tl_wanted(v.cx, v.cy, v.scale, cw, ch, f) === 1 },
      visible (W, H, size, f, v, cw, ch, margin = 1) { const n = x.tl_visible(W, H, size, f, v.cx, v.cy, v.scale, cw, ch, margin, scratch, 1024); return Array.from(i32().slice(scratch / 4, scratch / 4 + n)) },
      touching (W, H, size, a) { const n = x.tl_touching(W, H, size, a[0], a[1], a[2], a[3], scratch, 1024); return Array.from(i32().slice(scratch / 4, scratch / 4 + n)) },
      rect (W, H, size, k) { x.tl_rect(W, H, size, k, scratch); return Array.from(i32().slice(scratch / 4, scratch / 4 + 4)) },
      cache (slots) {
        const c = x.tl_cache(slots)
        return {
          request (want) { const p = x.cw_alloc(Math.max(1, want.length) * 4); i32().set(want, p / 4); const n = x.tl_request(c, p, want.length, scratch, 1024); x.cw_free(p); const m = i32(); return Array.from({ length: n }, (_, k) => [m[scratch / 4 + k * 2], m[scratch / 4 + k * 2 + 1]]) },
          slot (k) { return x.tl_slot(c, k) },
          drop (k) { x.tl_drop(c, k) },
          free () { x.tl_cache_free(c) }
        }
      }
    },
    reach (tile, s) { f32().set([s.tileX, s.tileY, s.footX, s.footY, s.lift, s.depth, s.ground === false ? 0 : 1, s.opacity ?? 1], scratch / 4); x.cw_reach(tile, scratch, scratch + 64); return Array.from(i32().slice(scratch / 4 + 16, scratch / 4 + 20)) },
    // (Shadows.h: the set's receivers and the objects' meshes, in a context of their own)
    shadows (archive, meshes) {
      const put = (bytes) => { const p = x.cw_alloc(Math.max(4, bytes.length)); new Uint8Array(x.memory.buffer).set(bytes, p); return p }
      const a = put(archive), c = x.sw_create(a, archive.length); x.cw_free(a); if (!c) throw new Error('live shadows: the receivers do not decode')
      const roots = {}
      for (const [k, m] of Object.entries(meshes)) { const p = put(m); roots[k] = x.sw_mesh(c, p, m.length / 48); x.cw_free(p); if (roots[k] === 0xffffffff) throw new Error('live shadows: mesh ' + k) }
      const head = new Uint32Array(archive.buffer, archive.byteOffset, 8), width = head[2], height = head[3], count = width * height
      const u8 = () => new Uint8Array(x.memory.buffer), u32 = () => new Uint32Array(x.memory.buffer)
      return {
        width, height, count,
        buffer (binding) { return u8().slice(x.sw_buffer(c, binding), x.sw_buffer(c, binding) + x.sw_bytes(c, binding)) },   // (0-4: receivers, samples, weights, triangles, nodes - as the pass reads them)
        total () { const p = x.cw_alloc(count * 16); x.sw_total(c, p); const t = u8().slice(p, p + count * 16); x.cw_free(p); return t },
        // (a body's pose: 64 bytes, as the pass reads it - null: none)
        pose (b, at) { if (!b) return null; const a = b.absorption || [0, 0, 0]; x.sw_instance(roots[b.mesh], at[0], at[1], at[2], b.turn || 0, b.transmission || 0, b.ior || 1.5, a[0], a[1], a[2], scratch); return u8().slice(scratch, scratch + 64) },
        // (the receivers a move reaches - before and after, either null - their indices)
        reach (before, after) {
          const b = before ? put(before) : 0, f = after ? put(after) : 0
          let cap = 4096, out = x.cw_alloc(cap * 4), n = x.sw_reach(c, b, f, out, cap)
          if (n > cap) { x.cw_free(out); cap = n; out = x.cw_alloc(cap * 4); n = x.sw_reach(c, b, f, out, cap) }
          const r = n > 0 ? u32().slice(out / 4, out / 4 + n) : new Uint32Array(0); x.cw_free(out); if (b) x.cw_free(b); if (f) x.cw_free(f); return r
        },
        // (a pass's work: its header and the receivers - and its groups)
        work (pixels, instances) {
          const p = x.cw_alloc(Math.max(4, pixels.length * 4)), out = x.cw_alloc(16 + pixels.length * 4); u32().set(pixels, p / 4)
          x.sw_work(c, p, pixels.length, instances, out); x.sw_dispatch(pixels.length, scratch)
          const w = u8().slice(out, out + 16 + pixels.length * 4), g = Array.from(u32().slice(scratch / 4, scratch / 4 + 3)); x.cw_free(p); x.cw_free(out); return { bytes: w, groups: g }
        },
        workBytes (n) { return x.sw_work_bytes(n) }
      }
    },
    exports: x
  }
}

export async function createLayers (canvas, opts) {
  if (!navigator.gpu) return null
  const adapter = await navigator.gpu.requestAdapter(); if (!adapter) return null
  const stamps = !!opts.timing && adapter.features.has('timestamp-query')   // (a page measuring: each pass timed on the GPU itself)
  const device = await adapter.requestDevice({ requiredFeatures: stamps ? ['timestamp-query'] : [], requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize } })
  const TS = stamps ? { set: device.createQuerySet({ type: 'timestamp', count: 8 }), out: device.createBuffer({ size: 64, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }) } : null
  const ctx = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({ device, format, alphaMode: 'opaque' })
  const top = opts.top, ctxTop = top ? top.getContext('webgpu') : null
  if (ctxTop) ctxTop.configure({ device, format, alphaMode: 'premultiplied' })
  const parts = top ? [1, 2] : [0]   // (Composite.h's Part: all on one canvas; else the ground below, the pictures over)
  const cw = opts.wasm || await loadComposite(), { set, atlas } = opts, W = set.width, H = set.height
  cw.ortho(opts.camera, W, H)
  const storage = (data, extra = 0) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra }); device.queue.writeBuffer(b, 0, data); return b }
  const MAX = 64, MARKS = 64, HEAD = 128
  const bufs = {
    set: storage(set.rgbe), colour: storage(atlas.colour), cover: storage(atlas.cover), reflect: storage(atlas.reflect),
    rec: parts.map(() => device.createBuffer({ size: HEAD + MAX * 32 + MARKS * 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })),
    px: parts.map(() => device.createBuffer({ size: W * H * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })),   // (each canvas's picture: put together and shown in one pass)
    size: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    show: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    none: device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE })   // (the live shadows' kept and total: none yet)
  }
  const pipe = (code) => device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } })
  const compose = pipe(COMPOSITE)
  // (the live shadows: the receivers and meshes once; the poses and a pass's work as things move; what each receiver keeps now,
  //  and with nothing moved - the compositor's two at bindings 6 and 7)
  const S = opts.live ? cw.shadows(opts.live.archive, opts.live.meshes) : null
  if (S) {
    const fixed = [0, 1, 2, 3, 4].map((b) => storage(S.buffer(b)))
    bufs.poses = device.createBuffer({ size: MAX * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
    bufs.work = device.createBuffer({ size: S.workBytes(S.count), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
    bufs.kept = device.createBuffer({ size: S.count * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST })
    bufs.total = storage(S.total())
    S.pipe = pipe(SHADOWS)
    S.bind = device.createBindGroup({ layout: S.pipe.getBindGroupLayout(0), entries: [...fixed.map((b, i) => ({ binding: i, resource: { buffer: b } })), { binding: 5, resource: { buffer: bufs.poses } }, { binding: 6, resource: { buffer: bufs.work } }, { binding: 7, resource: { buffer: bufs.kept } }] })
  }
  const kept = S ? bufs.kept : bufs.none, total = S ? bufs.total : bufs.none
  const bm = device.createShaderModule({ code: BLIT })
  const blit = device.createRenderPipeline({ layout: 'auto', vertex: { module: bm, entryPoint: 'vs' }, fragment: { module: bm, entryPoint: 'fs', targets: [{ format }] } })
  const blitTop = top ? device.createRenderPipeline({ layout: 'auto', vertex: { module: bm, entryPoint: 'vs' }, fragment: { module: bm, entryPoint: 'fs', targets: [{ format, blend: { color: { srcFactor: 'one', dstFactor: 'zero' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } } }] } }) : null
  const e = (b, i) => ({ binding: i, resource: { buffer: b } })
  const bindC = parts.map((_, k) => device.createBindGroup({ layout: compose.getBindGroupLayout(0), entries: [e(bufs.set, 0), e(bufs.colour, 1), e(bufs.cover, 2), e(bufs.reflect, 3), e(bufs.rec[k], 4), e(bufs.px[k], 5), e(kept, 6), e(total, 7)] }))
  // (Composite.comp's Records: count, atlas width, W, H, area, exposure, marks, part, live, its size, scale and origin, the window)
  const head = new ArrayBuffer(HEAD), headI = new Int32Array(head), headF = new Float32Array(head)
  const header = (count, atlasWidth, w, h, a, part, win, mq, f = 1) => {   // (f: the picture's pixels a set's pixel - the detail level's)
    headI.fill(0); headI.set([count, atlasWidth, w, h, ...a]); headF[8] = opts.exposure ?? 1; headI[9] = marks.length; headI[10] = part
    if (S) { headI[11] = 1; headI[12] = S.width; headI[13] = S.height; headF[14] = opts.live.scale * f; headF[15] = (opts.live.x0 ?? 0) * f; headF[16] = (opts.live.y0 ?? 0) * f }
    if (win) headI.set(win, 17)
    if (mq) { headI[20] = 1; headF.set(mq, 22) }   // (the mirror: the surface that reflects, as a quad in this picture)
    return head
  }
  // (the mirror's quad in the picture the compositor's camera is set to now)
  let mirror = null
  const outlines = new Map()   // (each tile's outline, traced once)
  const mirrorQuad = () => (mirror ? mirror.flatMap((p) => cw.project(p)) : null)
  const bindB = parts.map((_, k) => device.createBindGroup({ layout: (k ? blitTop : blit).getBindGroupLayout(0), entries: [e(bufs.px[k], 0), e(bufs.size, 1), e(bufs.show, 2)] }))

  // ---- the frame: the sprites' records; on a change, the pixels their layers reach put together again, then shown
  let onView = null, marks = [], markList = [], sprites = new Map(), raw = [], view = null, CW = 0, CH = 0, pending = null, raf = 0
  const toSprite = (s) => {
    const [fx, fy] = cw.project(s.foot), lifted = s.lift ? cw.project([s.foot[0], s.foot[1], s.foot[2] + s.lift])[1] : fy
    return { tileX: s.tile[0], tileY: s.tile[1], footX: fx, footY: fy, lift: fy - lifted, depth: cw.depth(s.foot), ground: s.ground !== false, opacity: s.opacity ?? 1 }
  }
  const union = (a, b) => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b)
  function setSprites (list) {
    const next = new Map(list.map((s) => [s.id, toSprite(s)]))
    const same = (a, b) => a && b && a.tileX === b.tileX && a.tileY === b.tileY && a.footX === b.footX && a.footY === b.footY && a.lift === b.lift && a.ground === b.ground && a.opacity === b.opacity
    let area = sprites.size ? null : [0, 0, W, H]
    for (const [id, s] of next) { const was = sprites.get(id); if (!same(s, was)) { area = union(area, cw.reach(atlas.tile, s)); if (was) area = union(area, cw.reach(atlas.tile, was)) } }
    for (const [id, s] of sprites) if (!next.has(id)) area = union(area, cw.reach(atlas.tile, s))
    sprites = next; raw = list
    if (S) area = union(area, moveBodies(list))
    if (area) { pending = union(pending, area); stale(area); wake() }
  }
  // (the live shadows: each body's pose; the receivers a move reaches - before and after - put through the pass at the next frame
  //  with every pose now; returned, the picture's pixels those receivers reach, a receiver's spread round them)
  let poses = new Map(), liveWork = null, fresh = true
  const same64 = (a, b) => a === b || (a && b && a.every((v, i) => v === b[i]))
  function moveBodies (list) {
    const next = new Map()
    for (const s of list) if (s.body && next.size < MAX) next.set(s.id, S.pose(s.body, [s.foot[0], s.foot[1], s.foot[2] + (s.lift || 0)]))
    const work = new Set(liveWork || [])
    if (fresh) { fresh = false; for (let i = 0; i < S.count; i++) work.add(i) }   // (the first: every receiver)
    for (const [id, p] of next) { const was = poses.get(id); if (!same64(p, was)) for (const i of S.reach(was || null, p)) work.add(i) }
    for (const [id, was] of poses) if (!next.has(id)) for (const i of S.reach(was, null)) work.add(i)
    poses = next
    if (!work.size) return null
    liveWork = work
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const i of work) { const x = i % S.width, y = (i / S.width) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    const k = opts.live.scale, ox = opts.live.x0 ?? 0, oy = opts.live.y0 ?? 0
    return [Math.floor((x0 - 1) * k + ox), Math.floor((y0 - 1) * k + oy), Math.ceil((x1 + 2) * k + ox), Math.ceil((y1 + 2) * k + oy)]
  }
  function shadowPass (enc) {   // (the receivers moves reached: what each keeps now, with every body where it is)
    const pixels = Uint32Array.from(liveWork); liveWork = null
    const all = new Uint8Array(Math.max(1, poses.size) * 64); let n = 0; for (const p of poses.values()) all.set(p, 64 * n++)
    if (n) device.queue.writeBuffer(bufs.poses, 0, all)
    const w = S.work(pixels, n); device.queue.writeBuffer(bufs.work, 0, w.bytes)
    const cp = enc.beginComputePass(); cp.setPipeline(S.pipe); cp.setBindGroup(0, S.bind); cp.dispatchWorkgroups(...w.groups); cp.end()
  }
  function setMarks (list) {
    const next = list.slice(0, MARKS).map((m) => cw.mark(m.centre, m.z ?? 0, m.half, m.rgb ?? [1, 1, 1], m.alpha ?? 0.3))
    let area = null; for (const m of [...marks, ...next]) area = union(area, m.reach)
    marks = next; markList = list.slice(0, MARKS); if (area) { pending = union(pending, area); stale(area); wake() }
  }
  function frame () {
    raf = 0; let pendingArea = 0
    const enc = device.createCommandEncoder()
    if (S && liveWork) { const se = device.createCommandEncoder(); shadowPass(se); device.queue.submit([se.finish()]) }   // (first, on its own: the detail tiles' passes read it too)
    if (pending) {
      const a = [Math.max(0, pending[0]), Math.max(0, pending[1]), Math.min(W, pending[2]), Math.min(H, pending[3])]; pending = null; pendingArea = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1])
      if (a[2] > a[0] && a[3] > a[1]) {
        // (only the objects whose layers reach the area: each pixel walks its objects - the rest would only be passed over)
        const near = [...sprites.values()].filter((s) => { const r = cw.reach(atlas.tile, s); return r[0] < a[2] && r[2] > a[0] && r[1] < a[3] && r[3] > a[1] })
        const rec = cw.records(atlas, near.slice(0, MAX)), mk = new Int32Array(marks.length * 12)
        marks.forEach((m, k) => mk.set(m.rec, k * 12))
        const all = new Int32Array(Math.max(8, rec.length + mk.length)); all.set(rec); all.set(mk, rec.length)
        parts.forEach((part, k) => {
          device.queue.writeBuffer(bufs.rec[k], 0, header(rec.length / 8, atlas.width, W, H, a, part, null, mirrorQuad())); device.queue.writeBuffer(bufs.rec[k], HEAD, all)
          const cp = enc.beginComputePass(TS ? { timestampWrites: { querySet: TS.set, beginningOfPassWriteIndex: k * 2, endOfPassWriteIndex: k * 2 + 1 } } : undefined); cp.setPipeline(compose); cp.setBindGroup(0, bindC[k]); cp.dispatchWorkgroups(Math.ceil((a[2] - a[0]) / 8), Math.ceil((a[3] - a[1]) / 8)); cp.end()
        })
      }
    }
    const v = view || { cx: W / 2, cy: H / 2, scale: W / Math.max(1, CW) }
    const shown = detailFrame(v)
    device.queue.writeBuffer(bufs.size, 0, new Uint32Array([W, H, CW, CH])); device.queue.writeBuffer(bufs.show, 0, new Float32Array([v.cx, v.cy, v.scale, 0]))
    parts.forEach((part, k) => {
      const c = k ? ctxTop : ctx, rp = enc.beginRenderPass({ colorAttachments: [{ view: c.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: k ? [0, 0, 0, 0] : [0, 0, 0, 1] }], ...(TS ? { timestampWrites: { querySet: TS.set, beginningOfPassWriteIndex: 4 + k * 2, endOfPassWriteIndex: 5 + k * 2 } } : {}) })
      rp.setPipeline(k ? blitTop : blit); rp.setBindGroup(0, bindB[k]); rp.draw(3)
      for (const s of shown) { rp.setPipeline(D.tilePipe); rp.setBindGroup(0, D.bindT[k][s.slot]); rp.setBlendConstant([s.fade, s.fade, s.fade, s.fade]); rp.draw(6) }
      rp.end()
    })
    let read = null
    if (TS) { enc.resolveQuerySet(TS.set, 0, 8, TS.out, 0); read = device.createBuffer({ size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); enc.copyBufferToBuffer(TS.out, 0, read, 0, 64) }
    const t0 = performance.now(); device.queue.submit([enc.finish()])
    if (opts.timing) device.queue.onSubmittedWorkDone().then(async () => {
      const ms = performance.now() - t0; let passes = null
      if (read) {   // (ns stamps: compose part 0, 1 and blit part 0, 1; a pass not run this frame reads 0)
        await read.mapAsync(GPUMapMode.READ); const t = new BigUint64Array(read.getMappedRange().slice(0)); read.destroy()
        const d = (i) => (t[i + 1] > t[i] && t[i] ? Number(t[i + 1] - t[i]) / 1e6 : 0)
        passes = { compose: pendingArea ? d(0) + d(2) : 0, blit: d(4) + d(6) }
      }
      opts.timing(ms, pendingArea, passes)
    })   // (a page's measure: each frame's GPU time to done, and the area put together)
    if (shown.some((s) => s.fade < 1)) wake()   // (fading in)
  }

  // ---- the detail level: tiles of a finer picture, fetched as the view shows them, put together in their own slots
  // (the detail level from when the view shows the set at FROM of its pixels a canvas pixel or finer - before it is magnified,
  //  the finer picture is already sharper; its slots enough for every tile a window shows from there, partly or whole, and a ring round)
  const FROM = opts.detailFrom ?? 1.25
  let SLOTS = 0
  const D = { state: opts.detail ? 'idle' : 'none', cache: null, tiles: new Map(), dirty: new Map() }   // (tiles: k -> { slot, ready, composed, at }; dirty: k -> its area to put together again, in the detail picture)
  const SETTLE = opts.detailSettle ?? 120   // (ms with no change before the stale tiles are put together again)
  const stale = (area) => {   // (a change of the set's picture at area: the detail tiles it touches hidden - the base level
    //  shows there while it moves - and put together again once it settles)
    if (D.state !== 'ready') return
    D.changed = performance.now(); clearTimeout(D.settle); D.settle = setTimeout(wake, SETTLE + 10)
    const f = D.f, a = [Math.floor(area[0] * f) - 8, Math.floor(area[1] * f) - 8, Math.ceil(area[2] * f) + 8, Math.ceil(area[3] * f) + 8]
    for (const k of cw.tiles.touching(D.W, D.H, D.T, a)) if (D.tiles.get(k)?.ready) { D.tiles.get(k).hidden = true; const t = cw.tiles.rect(D.W, D.H, D.T, k), q = D.dirty.get(k), c = [Math.max(t[0], a[0]), Math.max(t[1], a[1]), Math.min(t[2], a[2]), Math.min(t[3], a[3])]; D.dirty.set(k, q ? union(q, c) : c) }
  }
  async function startDetail () {
    D.state = 'loading'
    try {
      const d = await opts.detail(); Object.assign(D, { d, f: d.factor, W: d.set.width, H: d.set.height, T: d.tileSize })
      const T2 = D.T * D.T * 4, side = (n) => Math.ceil(n * FROM * D.f / D.T) + 3
      SLOTS = opts.detailSlots ?? Math.max(64, side(Math.max(CW, screen.width * devicePixelRatio)) * side(Math.max(CH, screen.height * devicePixelRatio)))
      D.colour = storage(d.atlas.colour); D.cover = storage(d.atlas.cover); D.reflect = storage(d.atlas.reflect)
      D.setPool = device.createBuffer({ size: SLOTS * T2, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
      D.out = parts.map(() => device.createBuffer({ size: SLOTS * T2, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }))   // (COPY_SRC: read back by detailTiles)
      D.rec = parts.map(() => device.createBuffer({ size: HEAD + MAX * 32 + MARKS * 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }))
      D.place = Array.from({ length: SLOTS }, () => device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }))
      const slice = (b, s) => ({ buffer: b, offset: s * T2, size: T2 })
      D.bindC = parts.map((_, k) => Array.from({ length: SLOTS }, (_, s) => device.createBindGroup({ layout: compose.getBindGroupLayout(0), entries: [
        { binding: 0, resource: slice(D.setPool, s) }, e(D.colour, 1), e(D.cover, 2), e(D.reflect, 3), e(D.rec[k], 4), { binding: 5, resource: slice(D.out[k], s) }, e(kept, 6), e(total, 7)] })))
      const tm = device.createShaderModule({ code: TILE }), blend = { color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' }, alpha: { srcFactor: 'constant', dstFactor: 'one-minus-constant' } }
      D.tilePipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: tm, entryPoint: 'vs' }, fragment: { module: tm, entryPoint: 'fs', targets: [{ format, blend }] } })
      D.bindT = parts.map((_, k) => Array.from({ length: SLOTS }, (_, s) => device.createBindGroup({ layout: D.tilePipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: slice(D.out[k], s) }, e(D.place[s], 1), e(bufs.size, 2), e(bufs.show, 3)] })))
      D.cache = cw.tiles.cache(SLOTS); D.state = 'ready'
    } catch (err) { console.error('detail', err); D.state = 'none' }
    wake()
  }
  // (the detail's records: the sprites whose layers reach area (the detail's pixels) and the marks, projected on its own
  //  picture, then the base's camera back - each pixel walks its objects: the rest would only be passed over, as the base's)
  function detailRecords (area) {
    const b = [area[0] / D.f, area[1] / D.f, area[2] / D.f, area[3] / D.f], near = new Set()
    for (const [id, sp] of sprites) { const q = cw.reach(atlas.tile, sp); if (q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1]) near.add(id) }
    cw.ortho({ ...opts.camera, upp: opts.camera.upp / D.f }, D.W, D.H)   // (its own pixels: f times finer)
    const list = raw.filter((s) => near.has(s.id)).map((s) => ({ ...s, tile: D.d.at[s.key] ?? s.tile })).map(toSprite)
    const rec = cw.records({ width: D.d.atlas.width, height: D.d.atlas.height, tile: D.d.atlas.tile }, list.slice(0, MAX))
    const mk = markList.map((m) => cw.mark(m.centre, m.z ?? 0, m.half * 1, m.rgb ?? [1, 1, 1], m.alpha ?? 0.3).rec), mq = mirrorQuad()
    cw.ortho(opts.camera, W, H)
    const all = new Int32Array(Math.max(8, rec.length + mk.length * 12)); all.set(rec); mk.forEach((r, k) => all.set(r, rec.length + k * 12))
    return { count: rec.length / 8, all, mq }
  }
  function detailFrame (v) {
    if (D.state === 'none' || !((D.f ?? 2) > 1 && v.scale > 0 && v.scale < FROM)) return []
    if (D.state === 'idle') { startDetail(); return [] }
    if (D.state !== 'ready') return []
    const want = cw.tiles.visible(D.W, D.H, D.T, D.f, v, CW, CH, 1); D.want = want.length
    for (const [k, s] of D.cache.request(want)) {   // (new tiles: fetched, their slot's earlier tile given up)
      for (const [j, t] of D.tiles) if (t.slot === s) { D.tiles.delete(j); D.dirty.delete(j) }
      const t = { slot: s, ready: false, composed: false, at: 0 }; D.tiles.set(k, t)
      D.d.tile(k).then((rgbe) => { if (D.tiles.get(k) !== t) return; device.queue.writeBuffer(D.setPool, s * D.T * D.T * 4, rgbe); t.ready = true; D.dirty.set(k, cw.tiles.rect(D.W, D.H, D.T, k)); wake() })
        .catch(() => { if (D.tiles.get(k) === t) { D.tiles.delete(k); D.cache.drop(k) } })
    }
    if (D.dirty.size) {   // (the stale tiles put together again: each in its own slot, as the base picture is)
      const settled = performance.now() - (D.changed ?? 0) >= SETTLE
      const batch = [...D.dirty].filter(([k]) => settled || !D.tiles.get(k)?.hidden).slice(0, 12)   // (a few a frame: new ones, and once it settles the hidden)
      let area = null; for (const [, a] of batch) area = union(area, a)
      const r = area ? detailRecords(area) : null
      for (const [k, a] of batch) {
        const t = D.tiles.get(k); D.dirty.delete(k); if (!t?.ready) continue
        const w = cw.tiles.rect(D.W, D.H, D.T, k)   // (only its stale area: the rest of its slot stays as it was)
        // (its own submit: the records are written for it alone, before the next tile's)
        const enc = device.createCommandEncoder()
        parts.forEach((part, p) => {
          device.queue.writeBuffer(D.rec[p], 0, header(r.count, D.d.atlas.width, D.W, D.H, a, part, [w[0], w[1], w[2] - w[0]], r.mq, D.f)); device.queue.writeBuffer(D.rec[p], HEAD, r.all)
          const cp = enc.beginComputePass(); cp.setPipeline(compose); cp.setBindGroup(0, D.bindC[p][t.slot]); cp.dispatchWorkgroups(Math.ceil((a[2] - a[0]) / 8), Math.ceil((a[3] - a[1]) / 8)); cp.end()
        })
        device.queue.submit([enc.finish()])
        if (!t.composed || t.hidden) { t.composed = true; t.hidden = false; t.at = performance.now() }   // (fading in)
      }
      if (batch.length && D.dirty.size) wake()   // (the rest the next frame)
    }
    const now = performance.now(), shown = []
    for (const k of want) {
      const t = D.tiles.get(k); if (!t?.composed || t.hidden) continue   // (hidden while it moves: the base level shows there)
      const a = cw.tiles.rect(D.W, D.H, D.T, k)
      device.queue.writeBuffer(D.place[t.slot], 0, new Float32Array([a[0], a[1], a[2] - a[0], a[3] - a[1], D.f, 0, 0, 0]))
      shown.push({ slot: t.slot, fade: Math.min(1, (now - t.at) / 260) })
    }
    D.shown = shown.length
    return shown
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame) }
  function resize () {
    const dpr = Math.min(window.devicePixelRatio || 1, opts.maxDpr ?? 2)
    CW = canvas.width = Math.max(8, Math.round(canvas.clientWidth * dpr)); CH = canvas.height = Math.max(8, Math.round(canvas.clientHeight * dpr))
    if (top) { top.width = CW; top.height = CH }
    wake()
  }
  // (a canvas CSS pixel's place in the picture, and back)
  const scaleOf = () => view || { cx: W / 2, cy: H / 2, scale: W / Math.max(1, CW) }
  const toPicture = (x, y) => { const v = scaleOf(), k = CW / Math.max(1, canvas.clientWidth); return [v.cx + (x * k - CW / 2) * v.scale, v.cy + (y * k - CH / 2) * v.scale] }
  const fromPicture = (px, py) => { const v = scaleOf(), k = CW / Math.max(1, canvas.clientWidth); return [((px - v.cx) / v.scale + CW / 2) / k, ((py - v.cy) / v.scale + CH / 2) / k] }
  resize(); setSprites(opts.sprites || [])
  return {
    setSprites, setMarks, resize,
    // (the surface that reflects: four corners in the scene - the objects' reflections only within it; null: everywhere)
    setMirror (corners) { mirror = corners; pending = [0, 0, W, H]; stale([0, 0, W, H]); wake() },
    setView (v) { view = v ? { ...v } : null; wake(); if (onView) onView() },
    set onView (f) { onView = f },   // (told when the view changes - a page's own layer to follow it)
    get view () { return { ...scaleOf() } },
    get picture () { return [W, H] },
    get detail () { return { slots: SLOTS, wanted: D.want ?? 0, shown: D.shown ?? 0 } },   // (the detail level now: its slots, the tiles the view wants - shown and the ring round - and those shown)
    async detailTiles (part = 0) {   // (each detail tile shown, as put together - part 0 the set, 1 the pictures over it: k -> its bytes - a test's)
      const out = new Map(), T2 = D.T * D.T * 4
      for (const [k, t] of D.tiles) {
        if (!t.composed) continue
        const rb = device.createBuffer({ size: T2, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
        const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(D.out[part], t.slot * T2, rb, 0, T2); device.queue.submit([enc.finish()])
        await rb.mapAsync(GPUMapMode.READ); out.set(k, new Uint8Array(rb.getMappedRange().slice(0))); rb.destroy()
      }
      return out
    },
    // (a sprite's outline as an SVG path in the canvas's CSS pixels - where its picture's alpha crosses half: a page's highlight)
    outline (s) {
      const key = s.tile[0] + ',' + s.tile[1]; let loops = outlines.get(key)
      if (!loops) {
        const T = atlas.tile, cov = new Uint8Array(T * T * 4)
        for (let y = 0; y < T; y++) cov.set(atlas.cover.subarray(((s.tile[1] + y) * atlas.width + s.tile[0]) * 4, ((s.tile[1] + y) * atlas.width + s.tile[0] + T) * 4), y * T * 4)
        loops = cw.silhouette(cov, T, T); outlines.set(key, loops)
      }
      const p = toSprite(s), gx = Math.round(p.footX - atlas.tile / 2), gy = Math.round(p.footY - atlas.tile / 2) - Math.round(p.lift)
      return loops.map((l) => 'M' + l.map(([u, v]) => fromPicture(gx + u, gy + v).map((c) => c.toFixed(1)).join(' ')).join('L') + 'Z').join('')
    },
    ray (x, y) { return cw.ray(...toPicture(x, y)) },
    project (p) { return fromPicture(...cw.project(p)) },
    async colourAt (x, y) {   // (a CSS pixel's colour as shown - a page's background to match)
      frame(); const [px, py] = toPicture(x, y), i = Math.max(0, Math.min(H - 1, Math.round(py))) * W + Math.max(0, Math.min(W - 1, Math.round(px)))
      const rb = device.createBuffer({ size: 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
      const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(bufs.px[0], i * 4, rb, 0, 4); device.queue.submit([enc.finish()])
      await rb.mapAsync(GPUMapMode.READ); const v = new Uint8Array(rb.getMappedRange().slice(0)); rb.destroy()
      return `rgb(${v[0]}, ${v[1]}, ${v[2]})`
    },
    // (the live shadows as they are now - what each receiver keeps, 4 floats a receiver: a check against the C++)
    async readKept () {
      if (!S) return null
      if (liveWork) { const se = device.createCommandEncoder(); shadowPass(se); device.queue.submit([se.finish()]) }
      const rb = device.createBuffer({ size: S.count * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
      const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(bufs.kept, 0, rb, 0, S.count * 16); device.queue.submit([enc.finish()])
      await rb.mapAsync(GPUMapMode.READ); const v = new Float32Array(rb.getMappedRange().slice(0)); rb.destroy(); return v
    },
    destroy () { if (raf) cancelAnimationFrame(raf); device.destroy() }
  }
}
