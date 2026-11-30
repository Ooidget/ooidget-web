// The web application host in a shown window, in headless Chrome: what only a page has. Runs with the core checkout's
// page-test helpers, and is skipped without a Chrome to run (CHROME: its program).
//   CHROME=... node --test tests/app-page.test.mjs          OOIDGET_CORE: the core's checkout; OOIDGET_SPEC: the spec's
// OOIDGET_APP_SHOTS: a folder for the pictures taken, to look at.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CORE } from '../tools/sync-core.mjs'

const web = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const spec = path.resolve(process.env.OOIDGET_SPEC || path.join(web, '..', 'ooidget-spec'))
const skip = !process.env.CHROME && 'no Chrome: set CHROME to its program'
const options = { skip, timeout: 60000 }
const shots = process.env.OOIDGET_APP_SHOTS
const helpers = () => import(pathToFileURL(path.join(CORE, 'wasm', 'tests', 'helpers.mjs')))

// the page opened, with a folder of the test's files, and `body(page)` run on it: no policy broken, nothing logged
async function onPage (t, body) {
  const { serve, startChrome, writePng, readPng, kitDir } = await helpers()
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ooidget-app-page-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  writePng(path.join(folder, 'green.png'), 2, 2, Buffer.alloc(16, Buffer.from([0, 255, 0, 255])))
  fs.copyFileSync(path.join(spec, 'conformance', 'app', 'fonts', 'JetBrainsMono-Regular.ttf'), path.join(folder, 'carried.ttf'))
  fs.copyFileSync(path.join(kitDir, 'fonts', 'InterVariable.ttf'), path.join(folder, 'other.ttf'))
  const site = await serve({ '/web/': web, '/pictures/': folder, '/fonts/': path.join(spec, 'conformance', 'app', 'fonts') })
  const chrome = await startChrome(['--disable-extensions'])
  try {
    await chrome.open(`${site.url}/web/tests/app-page.html`)
    await body({ ...pageOf(chrome, readPng), folder })
    assert.deepEqual(await chrome.evaluate('violations'), [])
    assert.deepEqual(chrome.logs, [])
  } finally {
    await chrome.close()
    await site.close()
  }
}

// what the tests do to the page, with points in the shown window's units
function pageOf (chrome, readPng) {
  const { evaluate, send } = chrome
  const settle = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  const corner = () => evaluate("(() => { const r = document.querySelector('#host svg').getBoundingClientRect(); return [r.left, r.top] })()")
  const mouse = async (type, x, y) => {
    const [left, top] = await corner()
    await send('Input.dispatchMouseEvent', { type, x: left + x, y: top + y, button: 'left', clickCount: 1 })
  }
  const click = async (x, y) => {
    await mouse('mousePressed', x, y)
    await mouse('mouseReleased', x, y)
    await settle()
  }
  // (modifiers as the protocol numbers them: 8, Shift)
  const key = async (name, code, modifiers = 0) => {
    const given = { key: name, code: name, windowsVirtualKeyCode: code, modifiers }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...given, ...(name === 'Enter' && { text: '\r' }) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...given })
    await settle()
  }
  const type = async text => {
    for (const ch of text) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch })
    await settle()
  }
  const picture = (name, base64) => {
    const bytes = Buffer.from(base64, 'base64')
    if (shots && name) fs.writeFileSync(path.join(shots, `${name}.png`), bytes)
    return readPng(bytes)
  }
  // the shown window's corner, width x height of it
  const screenshot = async (name, width, height, scale = 1) => {
    const [x, y] = await corner()
    return picture(name, (await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width, height, scale } })).result.data)
  }
  // a snapshot taken by the page: its picture read, or why there is none
  const snapshot = async (name, request, changed = '') => {
    const answer = await evaluate(`(() => { const given = structuredClone(bundle); ${changed}; return app.snapshot({ bundle: given, ...${JSON.stringify(request)} })
      .then(png => png ? { png: btoa(Array.from(png, b => String.fromCharCode(b)).join('')) } : { why: app.lastError }) })()`)
    return answer.png ? picture(name, answer.png) : answer
  }
  return { chrome, evaluate, send, settle, corner, click, key, type, screenshot, snapshot }
}

const pixel = ({ w, px }, x, y) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)]
const RED = [255, 0, 0], GREEN = [0, 255, 0], BLUE = [0, 0, 255]
const focused = page => page.evaluate('document.activeElement.id || document.activeElement.localName')

test('a shown window, under a strict policy: it takes a click and typed text, and its minimum follows its root and themes', options, t => onPage(t, async page => {
  const minimum = () => page.evaluate("(() => { const s = document.querySelector('#host > div').style; return [s.minWidth, s.minHeight] })()")
  assert.deepEqual(await minimum(), ['200px', '100px'])
  await page.click(200, 34)
  await page.type(' Lovelace')
  assert.equal(await page.evaluate('shown.editing'), true)
  await page.screenshot('typed', 240, 70, 4)
  assert.equal(await page.evaluate("shown.setThemes(['Size/large'])"), true)
  assert.deepEqual(await minimum(), ['320px', '100px'])
  // (the edit goes on through the change of themes, typed into; the root left commits it and tells it)
  assert.deepEqual(await page.evaluate('[told, shown.editing]'), [[], true])
  await page.type('!')
  assert.equal(await page.evaluate("shown.setRoot('bare')"), true)
  assert.deepEqual(await page.evaluate('told.slice(0, 2)'), [['named', 'page'], [{ name: 'Ada Lovelace!' }, 'page']])
  assert.deepEqual(await minimum(), ['', ''])
}))

test('input method composition: shown at the caret while under way, committed to the field once', options, t => onPage(t, async page => {
  const entry = () => page.evaluate(`(() => { const e = document.querySelector('#host input'), r = e.getBoundingClientRect(), s = document.querySelector('#host svg').getBoundingClientRect()
    return { opacity: e.style.opacity, x: r.left - s.left, y: r.top - s.top, h: r.height } })()`)
  const compose = async text => {
    await page.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await page.settle()
  }
  await page.click(200, 34)
  assert.equal(await focused(page), 'input')
  await compose('に')
  await compose('にほん')
  const shown = await entry()
  assert.equal(shown.opacity, '1')
  // (after "Ada", inside the field framed at 20, 20 with its text 8 in)
  assert.ok(shown.x > 40 && shown.x < 70 && shown.y >= 20 && shown.y + shown.h <= 50, JSON.stringify(shown))
  await page.screenshot('composing', 240, 70, 4)
  await page.send('Input.insertText', { text: '日本\u{1F642}' })
  await page.settle()
  assert.equal((await entry()).opacity, '0')
  await page.type('!')
  await page.key('Backspace', 8)
  await page.type('?')
  await page.screenshot('composed', 240, 70, 4)
  await page.key('Enter', 13)
  assert.equal(await page.evaluate('shown.state().name'), 'Ada日本\u{1F642}?')
  assert.equal(await page.evaluate('shown.editing'), false)
  assert.equal(await focused(page), 'svg')
  // (a press elsewhere with a composition under way: it goes to the field it was composed in, once)
  await page.click(200, 34)
  await compose('ü')
  await page.click(300, 200)
  assert.equal(await page.evaluate('shown.state().name'), 'Ada日本\u{1F642}?ü')
  assert.equal(await page.evaluate('shown.editing'), false)
}))

const composing = async (page, text) => {
  await page.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await page.settle()
}

test('composition under way: it goes on through a change of themes; what ends the edit - a root, the page\'s focus - keeps it', options, t => onPage(t, async page => {
  const showing = () => page.evaluate("[...document.querySelectorAll('#host input')].some(e => e.style.opacity === '1')")
  await page.click(200, 34)
  await composing(page, 'e')
  assert.equal(await page.evaluate("shown.setThemes(['Size/large'])"), true)
  await page.settle()
  assert.deepEqual([await page.evaluate('shown.editing'), await showing(), await focused(page)], [true, true, 'input'])
  await page.send('Input.insertText', { text: 'é' })
  await page.settle()
  assert.equal(await showing(), false)
  await composing(page, 'ü')
  await page.evaluate('document.querySelector("#after").focus()')
  await page.settle()
  assert.deepEqual([await page.evaluate('shown.state().name'), await showing()], ['Adaéü', false])
  await page.click(200, 34)
  await composing(page, 'ñ')
  await page.evaluate("told.length = 0; shown.setRoot('bare')")
  await page.settle()
  assert.deepEqual(await page.evaluate('told.map(([what]) => what)'), ['named', { name: 'Adaéüñ' }])
  assert.equal(await showing(), false)
}))

test('a typed emoji takes the width it is drawn with: no gap after it', options, t => onPage(t, async page => {
  await page.click(200, 34)
  await page.send('Input.insertText', { text: '\u{1F642}b' })
  await page.settle()
  // (from the emoji's origin to the next character's, and the emoji as the browser draws it at the field's size)
  const [taken, drawn] = await page.evaluate(`(() => {
    const at = ch => Number([...document.querySelectorAll('#host svg text')].find(t => t.textContent === ch).getAttribute('x'))
    const canvas = new OffscreenCanvas(1, 1).getContext('2d'); canvas.font = '13px sans-serif'
    return [at('b') - at('\u{1F642}'), canvas.measureText('\u{1F642}').width]
  })()`)
  assert.ok(Math.abs(taken - drawn) < 0.5, `${taken} taken, ${drawn} drawn`)
}))

// (the page's policy refuses style attributes: what the drawing styles - a text layer's, the text menu's - is set
// all the same, and nothing is refused: onPage's check)
test('the text menu, under a strict policy: drawn as styled', options, t => onPage(t, async page => {
  assert.equal(await page.evaluate("shown.setRoot('words')"), true)
  await page.settle()
  const [left, top] = await page.corner()
  // (a secondary press on the words, which the window shows in its middle)
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: left + 140, y: top + 150, button: 'right', clickCount: 1 })
  await page.settle()
  await page.screenshot('text-menu', 400, 300, 2)
  const sizing = await page.evaluate("[...document.querySelectorAll('#host svg text')].filter(t => t.textContent === 'Copy').map(t => getComputedStyle(t).fontOpticalSizing)")
  assert.deepEqual(sizing, ['none'])
}))

test('markup under a strict policy: its style attributes set, nothing else of it rewritten', options, t => onPage(t, async page => {
  const made = await page.evaluate(`(async () => {
    const { setMarkup } = await import('/web/src/core/safe-markup.mjs')
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    document.querySelector('#host svg').append(g)
    setMarkup(g, '<text aria-label="a style=b, &gt; c style = d" data-tip=\\'<x style="y">\\' style="font-optical-sizing:none">say style="loud"</text><rect data-a="1"style="opacity:0.5"/>')
    const [text, rect] = g.children
    return [text.getAttribute('aria-label'), text.getAttribute('data-tip'), text.textContent, text.style.fontOpticalSizing, rect.style.opacity]
  })()`)
  assert.deepEqual(made, ['a style=b, > c style = d', '<x style="y">', 'say style="loud"', 'none', '0.5'])
}))

test('a mounted widget destroyed with a composition under way commits it', options, t => onPage(t, async page => {
  await page.evaluate(`(async () => {
    shown.close()
    const { createCore } = await import('/web/src/core/core.mjs'), { mount } = await import('/web/src/core/render-svg.mjs')
    const core = await createCore({ moduleUrl: new URL('/web/src/core/ooidget-core.js', location.href).href })
    window.committed = []
    window.mounted = mount(document.querySelector('#host'), core, { ...bundle, root: 'field' }, { size: [200, 28], state: { name: 'Ada' }, onCommand: c => committed.push([c.method, window.mounted.core.state().name]) })
    return true
  })()`)
  await page.settle()
  await page.click(180, 14)
  await composing(page, 'é')
  await page.evaluate('mounted.destroy()')
  assert.deepEqual(await page.evaluate("[committed, document.querySelectorAll('#host input').length]"), [[['named', 'Adaé']], 0])
}))

test('a window in a shadow root: typed and composed text reaches the field', options, t => onPage(t, async page => {
  await page.evaluate(`(() => {
    shown.close()
    const host = document.body.insertBefore(document.createElement('section'), document.body.firstChild)
    const root = host.attachShadow({ mode: 'open' })
    window.shown = app.open({ element: root.appendChild(document.createElement('div')), width: 400, height: 300, bundle, root: 'page' })
    window.inside = root
    return true
  })()`)
  await page.settle()
  const [left, top] = await page.evaluate("(() => { const r = inside.querySelector('svg').getBoundingClientRect(); return [r.left, r.top] })()")
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: left + 200, y: top + 34, button: 'left', clickCount: 1 })
  await page.settle()
  // (the edit's focus the text entry, named as the part edited)
  assert.deepEqual(await page.evaluate("[inside.activeElement.localName, inside.activeElement.getAttribute('aria-label')]"), ['input', 'Name'])
  await page.type('1')
  await composing(page, 'にほん')
  await page.send('Input.insertText', { text: '日本' })
  await page.settle()
  await page.key('Enter', 13)
  assert.equal(await page.evaluate('shown.state().name'), 'Ada1日本')
  assert.equal(await page.evaluate('inside.activeElement.localName'), 'svg')
}))

test('composing at a window\'s edge: the text entry stays inside it, and nothing scrolls', options, t => onPage(t, async page => {
  // (a field ending at the window's right edge, its caret at that edge)
  await page.evaluate(`(() => { shown.resize(220, 100); document.querySelector('#host > div').style.minWidth = ''; shown.setState({ name: 'wider than the field it is in, wider' }); return true })()`)
  await page.settle()
  const layout = () => page.evaluate(`(() => { const w = document.querySelector('#host > div'), r = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom] }
    return { scrolled: [w.scrollLeft, w.scrollTop, scrollX, scrollY], window: r(w), drawing: r(w.querySelector('svg')), entry: r(w.querySelector('input')) } })()`)
  await page.click(210, 34)
  await page.key('End', 35)
  const before = await layout()
  await composing(page, 'にほんごのながいぶんしょうです'.repeat(3))
  const during = await layout()
  await page.screenshot('composing-edge', 220, 100, 4)
  assert.deepEqual([during.scrolled, during.drawing], [[0, 0, 0, 0], before.drawing])
  const [left, top, right, bottom] = during.entry, [l, t0, r, b] = during.window
  assert.ok(left >= l && top >= t0 && right <= r + 0.5 && bottom <= b + 0.5, JSON.stringify(during))
}))

test("a touch screen's keyboard: what it inserts and composes typed once", options, t => onPage(t, async page => {
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const [left, top] = await page.corner()
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: left + 200, y: top + 34 }] })
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.settle()
  assert.equal(await focused(page), 'input')
  await page.send('Input.insertText', { text: ' in' })
  await page.key('Backspace', 8)
  await page.type('s')
  await page.send('Input.imeSetComposition', { text: 'ée', selectionStart: 2, selectionEnd: 2 })
  await page.send('Input.insertText', { text: 'é' })
  await page.key('Enter', 13)
  assert.equal(await page.evaluate('shown.state().name'), 'Ada isé')
}))

test("an edit's keys: Tab goes on past the window, Shift+Tab back before it, each committing", options, t => onPage(t, async page => {
  await page.click(200, 34)
  await page.type('1')
  await page.key('Tab', 9)
  assert.deepEqual([await focused(page), await page.evaluate('shown.state().name')], ['after', 'Ada1'])
  await page.click(200, 34)
  await page.type('2')
  await page.key('Tab', 9, 8)
  assert.deepEqual([await focused(page), await page.evaluate('shown.state().name')], ['before', 'Ada12'])
  // (the focus taken by the page: the edit ends)
  await page.click(200, 34)
  await page.type('3')
  await page.evaluate("document.querySelector('#after').focus()")
  await page.settle()
  assert.deepEqual(await page.evaluate('[shown.editing, shown.state().name]'), [false, 'Ada123'])
  // (a root switched mid-edit keeps the window's focus)
  await page.click(200, 34)
  await page.evaluate("shown.setRoot('field')")
  assert.equal(await focused(page), 'svg')
}))

test("images: a bundle's asset by its name, any other name against the asset base", options, t => onPage(t, async page => {
  await page.evaluate("shown.setRoot('pictures')")
  await page.evaluate("Promise.all([...document.querySelectorAll('#host image')].map(i => { const p = new Image(); p.src = i.getAttribute('href'); return p.decode() }))")
  await page.settle()
  const addresses = await page.evaluate("[...document.querySelectorAll('#host image')].map(i => i.getAttribute('href').slice(0, 19))")
  assert.deepEqual(addresses, ['data:image/svg+xml;', '/pictures/green.png'])
  // (the root's 100 x 50 fitted in the window's 400 x 300: four times as large, 50 down)
  const picture = await page.screenshot('pictures', 400, 300)
  assert.deepEqual([pixel(picture, 100, 150), pixel(picture, 300, 150)], [RED, GREEN])
}))

test("an image's radius: its box's corners cut, in a window and in a snapshot", options, t => onPage(t, async page => {
  const rounded = 'given.components.pictures.widget.layers.forEach(layer => { layer.radius = 20 })'
  // (the two boxes side by side, each one's middle drawn, its corners not: points in the root's 100 x 50 units)
  const spots = (picture, k, top = 0) => [[25, 25], [75, 25], [1, 1], [49, 49], [98, 1], [51, 49]].map(([x, y]) => pixel(picture, x * k, top + y * k))
  const cut = ground => [RED, GREEN, ground, ground, ground, ground]
  const taken = await page.snapshot('snapshot-rounded', { root: 'pictures', width: 100, height: 50, scale: 2 }, rounded)
  assert.deepEqual(spots(taken, 2), cut([0, 0, 0]))   // (transparent there)
  await page.evaluate(`(() => { const given = structuredClone(bundle); ${rounded}; shown.close()
    window.shown = app.open({ element: document.getElementById('host'), width: 400, height: 300, bundle: given, root: 'pictures' }) })()`)
  await page.evaluate("Promise.all([...document.querySelectorAll('#host image')].map(i => { const p = new Image(); p.src = i.getAttribute('href'); return p.decode() }))")
  await page.settle()
  // (four times as large and 50 down, as the test above has it, on the page's white)
  assert.deepEqual(spots(await page.screenshot('rounded', 400, 300), 4, 50), cut([255, 255, 255]))
}))

test('snapshots: a root drawn into a PNG, with its state, themes, size, scale and images', options, t => onPage(t, async page => {
  const request = { root: 'pictures', width: 100, height: 50, scale: 2 }
  const plain = await page.snapshot('snapshot-pictures', request)
  assert.deepEqual([plain.w, plain.h, pixel(plain, 50, 50), pixel(plain, 150, 50)], [200, 100, RED, GREEN])
  const given = await page.snapshot('snapshot-state', { ...request, state: { picture: 'blue.svg' } })
  assert.deepEqual(pixel(given, 50, 50), BLUE)
  const themed = { root: 'themed', width: 10, height: 10 }
  assert.deepEqual(pixel(await page.snapshot('snapshot-theme', themed), 5, 5), RED)
  assert.deepEqual(pixel(await page.snapshot('snapshot-themed', { ...themed, themes: ['Size/large'] }), 5, 5), BLUE)
  const missing = await page.snapshot('', { ...request, state: { picture: 'none.png' } }, "delete given.assets")
  assert.deepEqual([missing.w, pixel(missing, 150, 50)], [200, GREEN])
  assert.equal(await page.evaluate("document.querySelectorAll('body > div').length"), 1)   // (the window's host alone: nothing left behind)
  page.chrome.logs.length = 0   // (the browser's own word of the picture that is not there)
}))

test("snapshots: the application's faces and the bundle's, as a window shows them", options, t => onPage(t, async page => {
  await page.evaluate("shown.setRoot('words')")
  await page.evaluate('document.fonts.ready.then(() => true)')
  await page.settle()
  const window = await page.screenshot('window-words', 400, 300)
  const request = { root: 'words', width: 400, height: 300 }
  // (pixels differing by far more than the anti-aliasing of the same glyphs in the same place)
  // (over the root's own area, fitted in the middle of the window: around it a snapshot is transparent)
  const apart = picture => {
    let n = 0
    for (let y = 125; y < 175; y++) for (let x = 25; x < 375; x++) if (Math.abs(pixel(window, x, y)[0] - pixel(picture, x, y)[0]) > 128) n++
    return n
  }
  const picture = await page.snapshot('snapshot-words', request)
  const fallback = await page.snapshot('snapshot-fallback', request, "given.components.words.widget.layers[1].font = 'nothing'")
  assert.ok(apart(picture) * 5 < apart(fallback), `${apart(picture)} pixels apart in the face, ${apart(fallback)} in another`)
  // (a face the bundle alone names, from the asset base: drawn with it, and gone from the page after, its file read once)
  const left = () => page.evaluate('[document.fonts.size, performance.getEntriesByType("resource").filter(e => e.name.endsWith("carried.ttf")).length]')
  const [faces] = await left()
  const own = "given.components.words.widget.layers[1].font = 'carried'; given.fonts = [{ family: 'carried', src: 'carried.ttf' }]"
  for (let i = 0; i < 5; i++) {
    const bundled = await page.snapshot('snapshot-bundle-face', request, own)
    assert.ok(apart(bundled) * 5 < apart(fallback), `${apart(bundled)} pixels apart in the bundle's face`)
  }
  assert.deepEqual(await left(), [faces, 1])
}))

test("snapshots: a family the application or a window has is theirs, and nothing they draw changes", options, t => onPage(t, async page => {
  await page.evaluate(`(async () => {
    const carried = structuredClone(bundle)
    carried.components.words.widget.layers[1].font = 'windows'
    carried.fonts = [{ family: 'windows', src: 'carried.ttf' }]
    window.second = app.open({ element: document.body.appendChild(document.createElement('div')), width: 400, height: 300, bundle: carried, root: 'words' })
    await document.fonts.ready
    shown.setRoot('words')
    return true
  })()`)
  for (let i = 0; i < 20 && !(await page.evaluate("[...document.fonts].some(f => f.family.includes('windows'))")); i++) await page.settle()
  await page.settle()
  const request = { root: 'words', width: 400, height: 300 }
  const window = await page.screenshot('window-owned', 400, 300)
  const faces = await page.evaluate('document.fonts.size')
  for (const family of ['mono', 'windows']) {
    const named = `given.components.words.widget.layers[1].font = '${family}'`
    const theirs = await page.snapshot(`snapshot-${family}`, request, named)
    const other = await page.snapshot(`snapshot-${family}-other`, request, `${named}; given.fonts = [{ family: '${family}', src: 'other.ttf' }]`)
    assert.ok(other.px.equals(theirs.px), `a snapshot's own ${family} took the place of the one the page has`)
  }
  assert.equal(await page.evaluate('document.fonts.size'), faces)
  await page.evaluate('shown.setRoot("page"); shown.setRoot("words")')
  await page.settle()
  assert.ok((await page.screenshot('window-owned-after', 400, 300)).px.equals(window.px), 'the window is drawn otherwise')
}))

test('snapshots: steps given to the root, an unknown one refused; nothing copied reaches the clipboard', options, t => onPage(t, async page => {
  // (the same copy from a window reaches the application's clipboard: the watch sees one)
  const range = { anchor: { path: '', layer: 1, offset: 0 }, focus: { path: '', layer: 1, offset: 5 } }
  await page.evaluate("navigator.clipboard.writeText = async text => { copied.push(`page ${text}`) }; true")
  await page.evaluate(`shown.setRoot('words'); shown.draw(); shown.select(${JSON.stringify(range)}); shown.keyDown('c', { ctrl: true })`)
  await page.settle()
  assert.deepEqual(await page.evaluate('copied.splice(0)'), ['Hambu'])
  const violated = await page.evaluate('violations.length')
  assert.equal(violated, 0)
  const request = { root: 'page', width: 400, height: 300 }
  const before = await page.snapshot('snapshot-field', request)
  const editing = await page.snapshot('snapshot-editing', { ...request, steps: [{ click: [200, 34] }, { type: ' Z' }] })
  assert.notDeepEqual(editing.px, before.px)
  const stepped = await page.snapshot('snapshot-stepped', { ...request, steps: [{ move: [200, 34] }, { click: [200, 34] }, { type: ' Z' }, 'Enter'] })
  const stated = await page.snapshot('snapshot-stated', { ...request, state: { name: 'Ada Z' } })
  assert.deepEqual(stepped.px, stated.px)
  const keyed = await page.snapshot('snapshot-keys', { ...request, steps: ['Tab', 'Enter', 'Home', { type: 'Q ' }, 'Enter'] })
  const focusedField = await page.snapshot('snapshot-keyed', { ...request, state: { name: 'Q Ada' }, steps: ['Tab'] })
  assert.deepEqual(keyed.px, focusedField.px)
  const words = { root: 'words', width: 200, height: 40 }
  const selected = await page.snapshot('snapshot-selected', { ...words, steps: [{ select: range }] })
  assert.notDeepEqual(selected.px, (await page.snapshot('snapshot-unselected', words)).px)
  // (the text menu opened and its first item, Copy, pressed)
  const large = { ...words, width: 400, height: 300 }
  const menu = await page.snapshot('snapshot-menu', { ...large, steps: [{ select: range }, { menu: [60, 150] }] })
  assert.ok(pixel(menu, 200, 195)[0] > 200, 'the menu shows past the root, which ends 186 down')
  await page.snapshot('snapshot-menu-copy', { ...large, steps: [{ select: range }, { menu: [60, 150] }, { click: [100, 183] }] })
  assert.deepEqual(await page.evaluate('copied'), [])
  assert.match((await page.snapshot('', { ...request, steps: ['PageUp'] })).why, /key 'PageUp' is none of/)
  assert.match((await page.snapshot('', { ...request, steps: [{ drag: [1, 1] }] })).why, /step is a key name, menu, move, click, type or select/)
}))

test('snapshots: one still waiting when the application is freed runs no step, and copies nothing', options, t => onPage(t, async page => {
  await page.evaluate("navigator.clipboard.writeText = async text => { copied.push(`page ${text}`) }; true")
  const range = { anchor: { path: '', layer: 1, offset: 0 }, focus: { path: '', layer: 1, offset: 5 } }
  const answer = await page.evaluate(`(async () => {
    const taken = app.snapshot({ bundle, root: 'words', width: 200, height: 40, steps: [{ select: ${JSON.stringify(range)} }, 'Ctrl+Home', { menu: [20, 20] }] })
    app.free()
    return [await taken, app.lastError, copied]
  })()`)
  assert.deepEqual(answer, [null, 'the application is freed', []])
}))

// the page's File System Access pickers stood in for by its origin's private files: real handles, no dialog
const PICKERS = `(async () => {
  const root = await navigator.storage.getDirectory()
  const put = async (folder, name, text) => { const file = await folder.getFileHandle(name, { create: true }); const w = await file.createWritable(); await w.write(text); await w.close(); return file }
  const chosen = await root.getDirectoryHandle('chosen', { create: true })
  const a = await put(chosen, 'a.txt', 'alpha'), deep = await chosen.getDirectoryHandle('deep', { create: true })
  await put(deep, 'b.md', 'beta')
  const saved = await put(root, 'saved.txt', 'old')
  window.asked = []
  window.cancel = false
  const picker = (kind, answer) => async given => { asked.push([kind, given ?? null]); if (cancel) throw new DOMException('no', 'AbortError'); return answer }
  window.showOpenFilePicker = picker('open', [a])
  window.showDirectoryPicker = picker('folder', chosen)
  window.showSaveFilePicker = picker('save', saved)
  window.text = async file => new TextDecoder().decode(await file.bytes())
  window.read = async files => Promise.all(files.map(async f => [f.name, f.folder, f.folder ? await Promise.all((await f.files()).map(async g => [g.name, await text(g)])) : await text(f)]))
  return true
})()`

test('file dialogs: chosen files give a name and bytes, a folder its files, a save takes bytes; cancelled, none', options, t => onPage(t, async page => {
  await page.evaluate(PICKERS)
  const opened = await page.evaluate("app.openFiles({ window: shown, many: true, filters: [{ label: 'Text', extensions: ['txt', '.md'] }] }).then(async files => [await read(files), 'write' in files[0]])")
  assert.deepEqual(opened, [[['a.txt', false, 'alpha']], false])
  assert.deepEqual(await page.evaluate('asked.pop()'), ['open', { multiple: true, types: [{ description: 'Text', accept: { 'application/octet-stream': ['.txt', '.md'] } }] }])
  assert.deepEqual(await page.evaluate('app.openFiles({ folders: true }).then(read)'), [['chosen', true, [['a.txt', 'alpha'], ['deep/b.md', 'beta']]]])
  const saved = await page.evaluate("app.saveFile({ suggestedName: 'notes.txt' }).then(async ([file]) => [file.name, await file.write(new TextEncoder().encode('new')), await text(file), await file.write('words'), app.lastError])")
  assert.deepEqual(saved.slice(0, 4), ['saved.txt', true, 'new', false])
  assert.match(saved[4], /bytes/)
  assert.equal(await page.evaluate('asked.at(-1)[1].suggestedName'), 'notes.txt')
  await page.evaluate('cancel = true')
  for (const dialog of ['openFiles()', 'openFiles({ folders: true })', "saveFile({ suggestedName: 'x' })"]) assert.deepEqual(await page.evaluate(`app.${dialog}`), [], dialog)
  assert.equal(await page.evaluate('app.saveFile({})'), null)
  assert.equal(await page.evaluate("app.openFiles({ filters: [{ label: 'none' }] })"), null)
  await page.evaluate("showOpenFilePicker = async () => { throw new DOMException('not now', 'SecurityError') }")
  assert.deepEqual(await page.evaluate('app.openFiles().then(answer => [answer, app.lastError])'), [null, 'not now'])
}))

const NO_PICKERS = "for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) window[name] = undefined"

test('file dialogs without pickers: a file input, its cancel, and a download for a save', options, t => onPage(t, async page => {
  const { chrome, folder } = page
  const chosen = path.join(folder, 'chosen'), downloads = path.join(folder, 'downloads')
  fs.mkdirSync(path.join(chosen, 'sub'), { recursive: true })
  fs.mkdirSync(downloads)
  fs.writeFileSync(path.join(chosen, 'one.txt'), 'one')
  fs.writeFileSync(path.join(chosen, 'sub', 'two.txt'), 'two')
  await page.evaluate(PICKERS)
  await page.evaluate(NO_PICKERS)
  await page.send('Page.setInterceptFileChooserDialog', { enabled: true })
  await page.send('DOM.enable')
  // (asked from a person's input, as a dialog is: the input it clicks then given the files)
  const ask = async (expression, files) => {
    const chooser = new Promise(resolve => chrome.on('Page.fileChooserOpened', resolve))
    await page.send('Runtime.evaluate', { expression: `window.answer = app.${expression}; 1`, userGesture: true })
    const { backendNodeId } = await chooser
    const input = await page.evaluate("(() => { const i = document.querySelector('body > input[type=file]'); return [i.accept, i.multiple, i.webkitdirectory] })()")
    if (files) await page.send('DOM.setFileInputFiles', { files, backendNodeId })
    else await page.evaluate("document.querySelector('body > input[type=file]').dispatchEvent(new Event('cancel'))")
    return input
  }
  const filters = "[{ label: 'Text', extensions: ['txt'] }, { label: 'Notes', extensions: ['md'] }]"
  assert.deepEqual(await ask(`openFiles({ many: true, filters: ${filters} })`, [path.join(chosen, 'one.txt'), path.join(chosen, 'sub', 'two.txt')]), ['.txt,.md', true, false])
  assert.deepEqual(await page.evaluate('answer.then(read)'), [['one.txt', false, 'one'], ['two.txt', false, 'two']])
  assert.deepEqual(await ask('openFiles({ folders: true })', [chosen]), ['', false, true])
  assert.deepEqual(await page.evaluate('answer.then(read)'), [['chosen', true, [['one.txt', 'one'], ['sub/two.txt', 'two']]]])
  await ask('openFiles()', null)
  assert.deepEqual(await page.evaluate('answer'), [])
  assert.equal(await page.evaluate("document.querySelectorAll('input[type=file]').length"), 0)
  await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
  const saved = await page.evaluate("app.saveFile({ suggestedName: 'out.txt' }).then(async ([file]) => [file.name, await file.bytes(), await file.write(new TextEncoder().encode('saved'))])")
  assert.deepEqual(saved, ['out.txt', null, true])
  const out = path.join(downloads, 'out.txt')
  for (let i = 0; i < 100 && !(fs.existsSync(out) && fs.statSync(out).size); i++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(fs.readFileSync(out, 'utf8'), 'saved')
  // (one unanswered when another is asked, or when the application is freed, answers that nothing was chosen)
  for (const name of ['first', 'second']) await page.send('Runtime.evaluate', { expression: `window.${name} = app.openFiles(); 1`, userGesture: true })
  assert.deepEqual(await page.evaluate('first'), [])
  await page.evaluate('app.free()')
  assert.deepEqual(await page.evaluate('second'), [])
}))

test('a file dialog not asked from input fails rather than never answer', options, t => onPage(t, async page => {
  await page.evaluate(NO_PICKERS)
  assert.deepEqual(await page.evaluate('app.openFiles().then(answer => [answer, app.lastError])'), [null, "a file dialog opens from a person's input"])
}))

test('file drop: hover as files come and go over the window, and the files dropped', options, t => onPage(t, async page => {
  const { folder } = page
  fs.mkdirSync(path.join(folder, 'books', 'old'), { recursive: true })
  fs.writeFileSync(path.join(folder, 'books', 'old', 'c.txt'), 'gamma')
  fs.writeFileSync(path.join(folder, 'note.txt'), 'delta')
  await page.evaluate("window.hovers = []; window.drops = []; shown.onFileHover(over => hovers.push(over)); shown.onFileDrop(files => drops.push(files)); true")
  const data = { items: [], files: [path.join(folder, 'note.txt'), path.join(folder, 'books')], dragOperationsMask: 1 }
  const drag = async (type, x, y) => {
    const [left, top] = await page.corner()
    await page.send('Input.dispatchDragEvent', { type, x: left + x, y: top + y, data })
    await page.settle()
  }
  await drag('dragEnter', 30, 30)
  await drag('dragOver', 40, 30)   // (over the field's drawing and past it: one hover)
  await drag('dragOver', 300, 200)
  assert.deepEqual(await page.evaluate('hovers'), [true])
  await drag('dragOver', 600, 200)   // (off the window)
  assert.deepEqual(await page.evaluate('hovers'), [true, false])
  await drag('dragEnter', 30, 30)
  await drag('dragOver', 30, 30)
  await drag('drop', 30, 30)
  assert.deepEqual(await page.evaluate('hovers'), [true, false, true, false])
  const read = await page.evaluate(`Promise.all(drops[0].map(async f => [f.name, f.folder, f.folder
    ? await Promise.all((await f.files()).map(async g => [g.name, new TextDecoder().decode(await g.bytes())]))
    : new TextDecoder().decode(await f.bytes())]))`)
  assert.deepEqual(read, [['note.txt', false, 'delta'], ['books', true, [['old/c.txt', 'gamma']]]])
  // (with nothing to hear a drop, none is taken - and the browser does not open the file in the page's place)
  await page.evaluate('shown.onFileDrop(undefined); drops.length = 0; true')
  await drag('dragEnter', 30, 30)
  await drag('dragOver', 30, 30)
  await drag('drop', 30, 30)
  assert.deepEqual(await page.evaluate('[drops.length, location.pathname]'), [0, '/web/tests/app-page.html'])
}))

test("paragraph height: the browser's wrapping at a width", options, t => onPage(t, async page => {
  const height = (text, width) => page.evaluate(`shown.paragraphHeight(${JSON.stringify(text)}, 20, ${width}, 'mono')`)
  const one = await height('one two', 300)
  assert.ok(one > 20 && one < 32, String(one))
  assert.equal(await height('one two', 60), 2 * one)
  assert.equal(await height('one\ntwo\nthree', 300), 3 * one)
  assert.equal(await page.evaluate("shown.paragraphHeight('x', 0, 10)"), 0)
}))
