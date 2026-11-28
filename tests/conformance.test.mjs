// Conformance: the same components through the old JS runtime (src/ as it was at OLD, read from git) and through this tree's
// runtime - or, with --against wasm, the core's own mount from the core tree - in headless Chrome: state, layout boxes (each
// slot's) and the drawn pixels (the spec's rendering tolerance), after the same pointer, wheel and key events.
//   node tests/conformance.test.mjs [--against web|wasm] [--only <case>] [--out <dir>]
// OOIDGET_CORE: the core tree (../ooidget-core); OOIDGET_WASM_BUILD: its wasm build (../build-core-wasm);
// OOIDGET_SITE: the website's checkout (../ooidget-website), its demos and live examples; OOIDGET_SPEC: the spec's (../ooidget-spec), its layout and
// token cases. tests/conformance.known.json: what differs, each with its reason.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const OLD = '5b0920f'   // (the last commit of the JS runtime: the reference these cases were first held to)
const here = path.dirname(fileURLToPath(import.meta.url)), web = path.dirname(here), all = path.dirname(web), dev = path.dirname(all)
const CORE = path.resolve(process.env.OOIDGET_CORE || path.join(all, 'ooidget-core'))
const BUILD = path.resolve(process.env.OOIDGET_WASM_BUILD || path.join(all, 'build-core-wasm'))
const SITE = path.resolve(process.env.OOIDGET_SITE || path.join(all, 'ooidget-website'))
const SPEC = path.resolve(process.env.OOIDGET_SPEC || path.join(all, 'ooidget-spec'))
const { startChrome, compare, summary, writePng } = await import(pathToFileURL(path.join(CORE, 'wasm', 'tests', 'helpers.mjs')))

const arg = (name, fallback) => { const k = process.argv.indexOf(`--${name}`); return k < 0 ? fallback : process.argv[k + 1] }
const against = arg('against', 'web'), only = arg('only', ''), OUT = arg('out')
const read = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8').replace(/^﻿/, ''))
const known = (read(here, 'conformance.known.json')[against]) || {}

// --- the site: this tree, the core's wasm and kit, the website's demos, the old runtime out of git ---------------------------
const oldFile = f => execFileSync('git', ['show', `${OLD}:src/${f}`], { cwd: web, maxBuffer: 1 << 26 })
const mounts = { '/web/': web, '/core-wasm/': path.join(CORE, 'wasm'), '/core-kit/': path.join(CORE, 'kit'), '/build/': BUILD, '/site/': SITE }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml' }
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (p.startsWith('/old/src/')) { try { const b = oldFile(p.slice(9)); res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); return res.end(b) } catch { res.writeHead(404); return res.end() } }
  const hit = Object.keys(mounts).find(m => p.startsWith(m)); const base = hit && path.resolve(mounts[hit]), file = hit && path.join(base, p.slice(hit.length))
  if (!hit || !file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res)
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const site = `http://127.0.0.1:${server.address().port}`

// --- the cases ------------------------------------------------------------------------------------------------------------
// (an example of the site: its bundle as tools/examples.mjs packs it, and the code modules its page registers - for the old runtime)
const example = id => {
  const js = fs.readFileSync(path.join(SITE, 'demo', `${id}.js`), 'utf8'), urls = {}
  for (const [, m, file] of js.matchAll(/import \* as (m\d+) from "\.\/([^"?]+)/g)) urls[m] = `/site/demo/${file}`
  const map = /const modules = \{([^}]*)\}/.exec(js)?.[1] ?? ''
  const modules = Object.fromEntries([...map.matchAll(/"([^"]+)": (m\d+)/g)].map(([, name, m]) => [name, urls[m]]))
  return { bundle: read(SITE, 'demo', `${id}.json`), modules }
}
// (the docs' live examples: a JSON block after each <div class="live">, as assets/live.js mounts it)
const live = () => {
  const out = []
  for (const f of ['authoring.md', 'first-component.md']) {
    const md = fs.readFileSync(path.join(SITE, 'routes', 'docs', f), 'utf8')
    for (const [, attrs, src] of md.matchAll(/<div class="live"([^>]*)><\/div>\s*```json\r?\n([\s\S]*?)```/g)) {
      const scale = +(/data-scale="([\d.]+)"/.exec(attrs)?.[1] || 2), name = `live${out.length + 1}`
      out.push({ name: `${f.replace('.md', '')}-${name}`, bundle: { components: { [name]: JSON.parse(src) } }, root: name, options: { scale }, probe: [3, 2] })
    }
  }
  return out
}
const grid = (w, h, cols, rows) => { const out = []; for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push([Math.round(w * (i + 0.5) / cols), Math.round(h * (j + 0.5) / rows)]); return out }
const themes = () => read(SITE, 'demo', 'themes.json')
// (procedural fields, made on WebGPU - in software here - while the widget draws without them: a fill of noise through a ramp, as is and turned)
const fieldShape = (box, radius, rotate) => ({ widget: { size: [96, 64], layers: [{ shape: 'rect', box, radius, ...(rotate ? { rotate } : {}), effects: [
  { type: 'dropShadow', color: '#000000', opacity: 0.6, x: 0, y: 3, blur: 6 },
  { type: 'fill', field: { field: 'ramp', of: { field: 'noise' }, stops: [[0, '#3a4a5e'], [1, '#c8a070']] } },
  { type: 'stroke', color: '#e4e6ea', opacity: 0.5, width: 1, position: 'inside' }] }] } })
const fields = { components: { fill_field: fieldShape([24, 12, 48, 40], 8), turned_field: fieldShape([28, 14, 40, 36], 6, -18) } }
const cases = [
  { name: 'toggle', bundle: read(web, 'examples', 'toggle.bundle.json'), root: 'toggle', options: { scale: 2 }, probe: [2, 1], keys: ['Tab', 'Enter', ' '] },
  ...live(),
  { name: 'knob', ...example('knob'), root: 'temp_control', options: { scale: 2, fontBase: '/site/demo/' }, steps: [['move', 120, 120], ['down', 120, 120], ['move', 120, 100], ['move', 120, 70], ['up', 120, 70], ['wheel', 120, 120, -100], ['wheel', 120, 120, 300], ['move', -50, -50]], probe: [3, 3] },
  { name: 'transport', ...example('transport'), root: 'fl_transport', options: { scale: 2, fontBase: '/site/demo/' }, probe: [6, 2] },
  { name: 'acid', ...example('acid'), root: 'acid', options: { scale: 1, fontBase: '/site/demo/' }, probe: [4, 4] },
  { name: 'themes-dialog', bundle: themes(), root: 'ctl_dialog', w: 640, h: 550, options: { themes: ['Style/fluent-dark'], fit: true }, probe: [4, 3] },
  ...['fluent-light', 'aqua-dark'].map(t => ({ name: `themes-${t}`, bundle: themes(), root: 'ctl_dialog', options: { themes: [`Style/${t}`] } })),
  ...Object.keys(fields.components).map(root => ({ name: root, bundle: fields, root, options: { scale: 2 }, wait: 4000 }))
]
const sized = c => {
  if (c.w) return c
  const [dw, dh] = c.bundle.components[c.root].widget.size, k = c.options?.scale || 1
  return { ...c, w: Math.ceil(dw * k), h: Math.ceil(dh * k) }
}

// --- comparing -------------------------------------------------------------------------------------------------------------
const near = (a, b, tol = 1e-4) => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a))
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => near(x, b[i], tol))
  if (a && b && typeof a === 'object' && typeof b === 'object') { const ka = Object.keys(a).sort(), kb = Object.keys(b).sort(); return near(ka, kb) && ka.every(k => near(a[k], b[k], tol)) }
  return a === b
}
const firstDiff = (a, b, at = '') => {
  if (near(a, b)) return null
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], `${at}.${k}`); if (d) return d }
  return `${at || '.'}: ${JSON.stringify(a)?.slice(0, 160)} against ${JSON.stringify(b)?.slice(0, 160)}`
}
// (a known difference: by its check's id, or a pattern - "^..." - over several; each listed must still differ somewhere)
const failures = [], seen = new Set(), knownOf = id => Object.keys(known).find(k => k === id || (k[0] === '^' && new RegExp(k).test(id)))
const check = (id, ok, detail) => {
  const k = knownOf(id)
  if (ok) { if (k === id) failures.push(`${id}: listed in conformance.known.json but it conforms - take it off`); return }
  if (k) { if (!seen.has(k)) console.log(`  known: ${k} - ${known[k]}`); seen.add(k); return }
  failures.push(`${id}: ${detail}`)
}

const chrome = await startChrome(['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'])   // (WebGPU in software: the fields')
// (as a browser sends them: the button pressed and the one let go named, a move's none; held, its buttons)
const mouse = (type, x, y, down) => chrome.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
const KEYS = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39 }
const key = async k => {
  const base = { key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: KEYS[k] || k.toUpperCase().charCodeAt(0) }
  await chrome.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base }); await chrome.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}
let held = false
const act = async ([kind, x, y, dy]) => {
  if (kind === 'move') return mouse('mouseMoved', x, y, held)
  if (kind === 'down') { held = true; return mouse('mousePressed', x, y, true) }
  if (kind === 'up') { held = false; return mouse('mouseReleased', x, y, false) }
  if (kind === 'wheel') return chrome.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy })
  if (kind === 'key') return key(x)
}
// (a widget's steps: its own, then a probe of points - each hovered, pressed, let go - then its keys; a look after each)
const stepsOf = c => {
  const out = [...(c.steps || [])]
  if (c.probe) for (const [x, y] of grid(c.w, c.h, ...c.probe)) out.push(['move', x, y], ['down', x, y], ['up', x, y])
  for (const k of c.keys || []) out.push(['key', k])
  return out
}
const page = `${site}/ooidget-web/tests/conformance.html?against=${against}`
const run = async (runtime, c) => {
  await chrome.open(page)   // (a page of its own: nothing the other runtime loaded - a font, a module - lent to it)
  await chrome.evaluate(`show(${JSON.stringify({ runtime, bundle: c.bundle, name: c.root, w: c.w, h: c.h, options: c.options || {}, modules: c.modules || {} })})`)
  if (c.wait) await chrome.evaluate(`settle(${c.wait})`)   // (what lands later - a field's picture - drawn)
  const looks = [{ ...(await chrome.evaluate('look()')), shot: await chrome.shot(c.w, c.h) }]
  for (const s of stepsOf(c)) { await act(s); await chrome.evaluate('settle(450)'); looks.push({ ...(await chrome.evaluate('look()')), shot: await chrome.shot(c.w, c.h) }) }
  await mouse('mouseMoved', -50, -50, false)
  return { looks, told: await chrome.evaluate('told') }
}

try {
  for (const c0 of cases) {
    if (only && c0.name !== only) continue
    const c = sized(c0), a = await run('old', c), b = await run('new', c), steps = ['rest', ...stepsOf(c).map(s => s.join(' '))]
    let pixelsOff = 0
    a.looks.forEach((la, i) => {
      const lb = b.looks[i], id = `${c.name} #${i} ${steps[i]}`
      check(`${id} state`, near(la.state, lb.state), firstDiff(la.state, lb.state))
      check(`${id} boxes`, near(la.slots, lb.slots, 0.01), firstDiff(la.slots, lb.slots))
      if (la.editing || lb.editing) { check(`${id} editing`, la.editing === lb.editing, `editing ${la.editing} against ${lb.editing}`); return }   // (a caret blinks on each one's own clock: no pixels)
      const px = compare(lb.shot, la.shot); if (!px.passes) pixelsOff++
      check(`${id} pixels`, px.passes, summary(px))
      if (OUT && !px.identical) { fs.mkdirSync(OUT, { recursive: true }); const f = `${c.name}-${i}`; writePng(path.join(OUT, `${f}.old.png`), la.shot.w, la.shot.h, la.shot.px); writePng(path.join(OUT, `${f}.new.png`), lb.shot.w, lb.shot.h, lb.shot.px); writePng(path.join(OUT, `${f}.diff.png`), px.w, px.h, px.diff) }
    })
    const cmd = t => t.filter(x => x[0] === 'command')
    check(`${c.name} commands`, near(cmd(a.told), cmd(b.told)), firstDiff(cmd(a.told), cmd(b.told)))
    console.log(`${c.name}: ${a.looks.length} looks; ${pixelsOff} outside the pixel tolerance`)
  }

  await chrome.open(page)
  // the spec's random layout cases: each a root laying out one child per item. The old runtime's boxes read back as its slots'; the
  // core's as it laid them out (boxes(), by child index) - its slots are those boxes snapped to the device's pixels, as drawn
  if (!only || only === 'layout') {
    const file = read(SPEC, 'conformance', 'tests', 'layout-random.json'), picked = file.cases.slice(0, 300)
    const bundles = picked.map(lc => {
      const components = { root: { widget: { size: lc.size, layout: lc.layout, children: lc.items.map(({ size, ...entry }, k) => ({ use: `c${k}`, ...entry })) } } }
      lc.items.forEach((it, k) => { components[`c${k}`] = { widget: { size: it.size, layers: [{ slot: `c${k}` }] } } })
      return { components }
    })
    const boxes = await chrome.evaluate(`(() => { const el = document.getElementById('stage'), out = { old: [], new: [] }
      for (const b of ${JSON.stringify(bundles)}) { el.innerHTML = ''; const w = runtimes.old.mountWidget(el, b, 'root', {}); out.old.push(w.slots()); w.destroy() }
      for (const [i, b] of ${JSON.stringify(bundles)}.entries()) { const [W, H] = ${JSON.stringify(picked.map(lc => lc.size))}[i], w = runtimes.new.core.widget({ ...b, root: 'root' }); w.frame(W, H, { zoom: 1, now: 16 })
        out.new.push(Object.fromEntries(Object.entries(w.boxes()).filter(([k]) => /^\\d+$/.test(k)).map(([k, r]) => ['c' + k, r]))); w.destroy() }
      return out })()`)
    let spec = 0, oldOff = 0
    picked.forEach((lc, i) => {
      // (every item shown, a collapsing one's rect too - its size scaled by its fade about its room's centre; one gone has no slot)
      const want = Object.fromEntries(lc.expect.map((r, k) => [`c${k}`, r]).filter((_, k) => (lc.fade?.[k] ?? 1) >= (lc.items[k].minScale ?? 0.7) && (lc.fade?.[k] ?? 1) > 0))
      const got = boxes.new[i]
      const conforms = near(want, got, 0.01); if (conforms) spec++; else check(`layout ${lc.name} spec`, false, firstDiff(got, want))
      // (the old runtime where it differs: the spec decides)
      if (!near(boxes.old[i], boxes.new[i], 0.01)) { if (conforms) oldOff++; else check(`layout ${lc.name}`, false, firstDiff(boxes.old[i], boxes.new[i])) }
    })
    console.log(`layout: ${picked.length} cases; ${spec} as the spec places them; the old runtime off the spec in ${oldOff}`)
  }
  if (chrome.logs.length) console.log(`page errors:\n${[...new Set(chrome.logs)].slice(0, 10).join('\n').slice(0, 2000)}`)
} finally { await chrome.close(); server.close() }

// (the core this package runs, as the core's checkout and build have it: tools/sync-core.mjs copies it)
if (against === 'web') { const { stale: coreStale } = await import(pathToFileURL(path.join(web, 'tools', 'sync-core.mjs'))); if (coreStale().length) failures.push(`src/core/ differs from the core's checkout and build: ${coreStale().join(', ')} - node tools/sync-core.mjs`) }
const stale = Object.keys(known).filter(id => !seen.has(id) && !only)
if (stale.length) failures.push(...stale.map(id => `${id}: listed in conformance.known.json but nothing differs there`))
// (grouped: a case's check of one kind - its pixels, its state - counted, its first shown)
const groups = new Map()
for (const f of failures) { const [id] = f.split(': '), key = id.startsWith('layout ') ? `layout${id.endsWith(' spec') ? ' spec' : ''}` : `${id.split(' ')[0]} ${id.split(' ').at(-1)}`; if (!groups.has(key)) groups.set(key, { n: 0, first: f }); groups.get(key).n++ }
console.log(failures.length ? `\n${failures.length} failing:\n${[...groups.values()].map(g => `${g.n} x ${g.first}`).join('\n')}` : '\nconformance: all alike')
assert.equal(failures.length, 0)
