// The web application host (src/app.js) where it goes past the specification's shared cases (app-cases.test.mjs): what
// the page gives it - its loop, timers, clipboard and settings -, failures, and callbacks that change what called them.
//   node --test tests/app.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApplication } from '../src/app.js'
import { createCore } from '../src/core/core.mjs'
import { createFieldPictures } from '../src/field-pictures.js'

const web = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const spec = path.resolve(process.env.OOIDGET_SPEC || path.join(web, '..', 'ooidget-spec'))
const bundle = JSON.parse(fs.readFileSync(path.join(spec, 'conformance', 'app', 'bundle.json'), 'utf8'))
// (the middles of the form's field, add button and words, as bundle.json frames them)
const FIELD = [200, 34], ADD = [50, 144]

const soon = (milliseconds = 0) => new Promise(resolve => setTimeout(resolve, milliseconds))
// a media query as a page's, which the test changes
function media () {
  const queries = {}
  const matchMedia = text => (queries[text] ??= {
    matches: false,
    listeners: new Set(),
    addEventListener (type, f) { this.listeners.add(f) },
    removeEventListener (type, f) { this.listeners.delete(f) }
  })
  const set = (text, matches) => { queries[text].matches = matches; for (const f of queries[text].listeners) f() }
  return { matchMedia, set, queries }
}
async function application (t, options = {}) {
  const app = await createApplication({ clipboard: { read: () => '', write: () => true }, matchMedia: null, ...options })
  t.after(() => app.free())
  return app
}
const form = (app, root = 'form') => app.openHeadless({ width: 400, height: 300, bundle, root })
const click = (window, [x, y]) => { window.pointerMove(x, y); window.pointerDown(x, y); window.pointerUp(x, y) }

test('an operation that fails answers so and says why, and throws nothing', async t => {
  const app = await application(t)
  assert.equal(app.openHeadless({ width: 400, height: 300, bundle, root: 'nothing' }), null)
  assert.match(app.lastError, /no component nothing/)
  assert.equal(app.openHeadless({ width: 400, height: 300, bundle: '{', root: 'form' }), null)
  assert.equal(app.openHeadless({ width: 0, height: 300, bundle, root: 'form' }), null)
  assert.equal(app.open({ width: 400, height: 300, bundle, root: 'form' }), null)
  assert.match(app.lastError, /element/)
  assert.equal(app.run(), false)
  const window = form(app)
  assert.equal(app.run(), true)
  assert.equal(window.setState([1]), false)
  assert.equal(window.setRoot('other', 3), false)
  assert.equal(window.setThemes('Mode/dark'), false)
  assert.equal(window.select({ anchor: 1 }), false)
  assert.ok(app.lastError)
  assert.equal(window.close(), true)
  for (const answer of [window.close(), window.setState({}), window.setTitle('x'), window.draw(), window.pointerDown(1, 1)]) assert.equal(answer, false)
  assert.equal(window.state(), null)
  assert.equal(window.size(), null)
  assert.equal(await window.copyText('x'), false)
  assert.equal(await window.paste(), false)
})

test('a bundle given as text, a title, and a patch before any input', async t => {
  const app = await application(t)
  const window = app.openHeadless({ width: 400, height: 300, bundle: JSON.stringify(bundle), root: 'form' })
  assert.equal(window.title, '')
  window.setTitle('Notes')
  assert.equal(window.title, 'Notes')
  const changes = []
  window.onChange(patch => changes.push(patch))
  window.setState({ count: 3 })
  click(window, ADD)
  assert.deepEqual(changes, [{ count: 4 }])
})

test("a child's own state is kept with the root's and given back, but not reported", async t => {
  const app = await application(t)
  const nested = { components: { page: { widget: { size: [100, 100], layers: [], children: [{ use: 'toggle', frame: { l: 0, t: 0, w: 100, h: 100 } }] } }, toggle: { widget: { size: [100, 100], state: { on: false }, interaction: '({ click(s) { return { on: !s.on } } })', layers: [{ shape: 'rect' }] } }, away: { widget: { size: [100, 100], layers: [] } } } }
  const window = app.openHeadless({ width: 100, height: 100, bundle: nested, root: 'page' })
  const changes = []
  window.onChange(patch => changes.push(patch))
  click(window, [50, 50])
  const left = window.state()
  assert.match(JSON.stringify(left), /"on":true/)
  assert.deepEqual(changes, [])
  window.setRoot('away')
  window.setRoot('page', left)
  window.draw()
  assert.deepEqual(window.state(), left)
})

test('posted work is run by the loop, the next turn for what it posts; a failure is kept', async t => {
  const app = await application(t)
  form(app)
  const ran = [], logged = t.mock.method(console, 'error', () => {})
  assert.equal(app.post(() => { ran.push('a'); app.post(() => ran.push('c')) }), true)
  app.post(() => { throw new Error('broken work') })
  app.post(() => ran.push('b'))
  assert.deepEqual(ran, [])
  await soon(20)
  assert.deepEqual(ran, ['a', 'b', 'c'])
  assert.equal(app.lastError, 'broken work')
  assert.equal(logged.mock.callCount(), 1)
})

test('work waiting when the windows closed is run by the loop of the next', async t => {
  const app = await application(t)
  const ran = []
  const window = form(app)
  app.post(() => ran.push('kept'))
  window.close()
  await soon(10)
  assert.deepEqual(ran, [])
  form(app)
  await soon(10)
  assert.deepEqual(ran, ['kept'])
})

test('timers: once, repeatedly, cancelled, and ended with the application', async t => {
  const app = await application(t)
  let once = 0, often = 0, never = 0
  app.after(5, () => once++)
  const every = app.every(5, () => often++)
  const cancelled = app.after(5, () => never++)
  assert.equal(app.cancel(cancelled), true)
  assert.equal(app.cancel(cancelled), false)
  await soon(40)
  assert.equal(once, 1)
  assert.ok(often >= 2)
  assert.equal(app.cancel(every), true)
  app.every(5, () => never++)
  app.free()
  await soon(20)
  assert.equal(never, 0)
  assert.equal(app.after(1, () => {}), null)
  assert.equal(form(app), null)
})

test('quit closes the windows, each told once', async t => {
  const app = await application(t)
  const told = []
  for (const name of ['one', 'two']) form(app).onClose(() => told.push(name))
  app.quit()
  app.quit()
  assert.deepEqual(told, ['one', 'two'])
})

test("the environment: the page's settings, the application's over them, and their changes", async t => {
  const page = media()
  const app = await application(t, { matchMedia: page.matchMedia })
  assert.deepEqual(app.environment(), { platform: 'web', desktop: '', windowFrame: 'system', dark: false, hover: false, reducedMotion: false })
  const window = form(app)
  const heard = []
  app.onEnvironment(env => heard.push(env.dark))
  const seen = () => { click(window, [50, 184]); return window.state().seen }
  assert.equal(seen(), 'web|system|Mode/light|#111111')
  app.overrideEnvironment({ platform: 'windows' })
  assert.equal(seen(), 'windows|system|Mode/light|#111111')
  page.set('(prefers-color-scheme: dark)', true)
  assert.deepEqual(heard, [true])
  assert.equal(app.environment().dark, true)
  assert.equal(app.environment().platform, 'windows')
  app.free()
  assert.ok(Object.values(page.queries).every(query => !query.listeners.size))
})

test('a callback may close its window', async t => {
  const app = await application(t)
  const window = form(app)
  const told = []
  window.onCommand(method => { told.push(method); window.close() })
  window.onChange(() => told.push('change'))
  window.onClose(() => told.push('close'))
  click(window, ADD)
  // (what the press wrote is told as the root is left, before the close)
  assert.deepEqual(told, ['pressed', 'change', 'close'])
})

test('a window closed, or the application quit, mid-edit: the edit committed and told first', async t => {
  const app = await application(t)
  for (const close of [window => window.close(), () => app.quit()]) {
    const window = form(app)
    const told = []
    window.onCommand((method, params) => told.push(`${method} ${params.value}`))
    window.onChange(patch => told.push(patch.name))
    window.onClose(() => told.push('close'))
    click(window, FIELD)
    window.type('!')
    close(window)
    assert.deepEqual(told, ['named Ada!', 'Ada!', 'close'])
  }
})

test('a root asked for as a change is told waits for it, and is shown before the input returns', async t => {
  const app = await application(t)
  const window = form(app)
  window.onChange(() => { window.setRoot('other'); assert.equal(window.root, 'form') })
  click(window, ADD)
  assert.equal(window.root, 'other')
})

test('a resize is told before its frame, whose state it may set and whose root it may replace', async t => {
  const app = await application(t)
  const window = form(app)
  window.onResize(width => window.setState({ count: width }))
  window.resize(500, 300)
  window.draw()
  assert.equal(window.state().count, 500)
  window.onResize(() => window.setRoot('other'))
  window.resize(600, 300)
  window.draw()
  assert.equal(window.root, 'other')
  window.onResize(() => window.close())
  window.resize(700, 300)
  assert.equal(window.draw(), true)
  assert.equal(window.state(), null)
  await soon()
})

test("a resize holds the area at the root's minimum", async t => {
  const app = await application(t)
  const window = form(app)
  window.resize(10, 10)
  assert.deepEqual(window.size(), { width: 200, height: 150 })
})

test("a callback that throws is kept, and the window goes on", async t => {
  const app = await application(t)
  t.mock.method(console, 'error', () => {})
  const window = form(app)
  const changes = []
  window.onCommand(() => { throw new Error('handler') })
  window.onChange(patch => changes.push(patch))
  click(window, ADD)
  assert.equal(app.lastError, 'handler')
  assert.deepEqual(changes, [{ count: 1 }])
})

test("Ctrl+V types the application's clipboard into the field edited", async t => {
  const app = await application(t, { clipboard: { read: async () => ' L.', write: () => true } })
  const window = form(app)
  click(window, FIELD)
  assert.equal(window.keyDown('v', { ctrl: true }), true)
  await soon()
  window.keyDown('Enter')
  assert.equal(window.state().name, 'Ada L.')
})

test('a focus lost ends an edit, committed', async t => {
  const app = await application(t)
  const window = form(app)
  const commands = []
  window.onCommand(method => commands.push(method))
  click(window, FIELD)
  window.type('!')
  window.focusLost()
  assert.deepEqual(commands, ['named'])
  assert.equal(window.editing, false)
})

test("with no page clipboard a copy is refused, said in lastError", async t => {
  const app = await createApplication({ matchMedia: null })
  t.after(() => app.free())
  assert.equal(await app.copyText('x'), false)
  assert.ok(app.lastError)
  assert.equal(await app.readText(), '')
})

test('text width: without a window, and a face added by name', async t => {
  const app = await application(t)
  assert.equal(app.textWidth('iiii', 20), 40)   // (no face: the core's estimate)
  const face = fs.readFileSync(path.join(spec, 'conformance', 'app', 'fonts', 'JetBrainsMono-Regular.ttf'))
  assert.equal(await app.addFont('', face), false)
  assert.equal(await app.addFont('mono', new Uint8Array([1, 2, 3])), false)
  assert.equal(await app.addFont('mono', face), true)
  assert.equal(app.textWidth('iiii', 20, 'mono'), 48)
  assert.equal(form(app).textWidth('iiii', 20, 'mono'), 48)
})

test('a face added while a field is edited leaves the edit going on', async t => {
  const app = await application(t)
  const window = form(app)
  click(window, FIELD)
  window.type('!')
  assert.equal(await app.addFont('mono', fs.readFileSync(path.join(spec, 'conformance', 'app', 'fonts', 'JetBrainsMono-Regular.ttf'))), true)
  assert.equal(window.editing, true)
  window.type('?')
  window.keyDown('Enter')
  assert.equal(window.state().name, 'Ada!?')
})

test('a face added leaves a selection as it was, before any frame is asked for', async t => {
  const app = await application(t)
  const window = app.openHeadless({ width: 300, height: 20, bundle, root: 'words' })
  window.draw()
  assert.equal(window.select({ anchor: { path: '', layer: 0, offset: 0 }, focus: { path: '', layer: 0, offset: 5 } }), true)
  window.draw()
  assert.equal(await app.addFont('mono', fs.readFileSync(path.join(spec, 'conformance', 'app', 'fonts', 'JetBrainsMono-Regular.ttf'))), true)
  assert.equal(window.selection()?.text, 'hello')
})

test('arguments no operation can take are refused, never thrown', async t => {
  const app = await application(t)
  const window = form(app)
  const cycle = {}
  cycle.self = cycle
  const refused = {
    'open()': () => app.open(),
    'openHeadless()': () => app.openHeadless(),
    'openHeadless(null)': () => app.openHeadless(null),
    'a root that is a symbol': () => app.openHeadless({ width: 1, height: 1, bundle, root: Symbol('r') }),
    'a title that is no text': () => app.open({ element: { ownerDocument: {} }, title: Symbol('t'), width: 1, height: 1, bundle, root: 'form' }),
    'setState(a cycle)': () => window.setState(cycle),
    'setState(a BigInt)': () => window.setState({ count: 1n }),
    'setState(a date)': () => window.setState(new Date()),
    'setRoot(state: a cycle)': () => window.setRoot('other', cycle),
    'setRoot(state: a BigInt)': () => window.setRoot('other', { visits: 1n }),
    'setRoot(a symbol)': () => window.setRoot(Symbol('r')),
    'setTitle(no text)': () => window.setTitle(Object.create(null)),
    'overrideEnvironment(a cycle)': () => app.overrideEnvironment(cycle),
    'overrideEnvironment(a BigInt)': () => app.overrideEnvironment({ dark: 1n }),
    'select(a cycle)': () => window.select(cycle),
    'select(a BigInt)': () => window.select({ anchor: 1n }),
    'keyDown()': () => window.keyDown(),
    'keyDown(key, null)': () => window.keyDown('a', null),
    'keyUp()': () => window.keyUp(),
    'type()': () => window.type(),
    'pointerDown(1, 1, null)': () => window.pointerDown(1, 1, null),
    'pointerDown(button: a BigInt)': () => window.pointerDown(1, 1, { button: 1n }),
    'pointerMove(BigInts)': () => window.pointerMove(1n, 1n),
    'pointerUp()': () => window.pointerUp(),
    'contextMenu(1, 1, null)': () => window.contextMenu(1, 1, null),
    'wheel(1, 1)': () => window.wheel(1, 1),
    'textWidth(size: a BigInt)': () => app.textWidth('a', 1n),
    'textWidth(no text)': () => app.textWidth(Object.create(null), 10),
    'post()': () => app.post(),
    'after(1)': () => app.after(1),
    'every(1)': () => app.every(1)
  }
  for (const [name, operation] of Object.entries(refused)) {
    app.lastError = ''
    let answer
    assert.doesNotThrow(() => { answer = operation() }, name)
    assert.ok(!answer, `${name} answered ${answer}`)
    assert.ok(app.lastError, `${name} says why`)
  }
  assert.equal(window.state().count, 0)
  assert.equal(window.root, 'form')
  assert.equal(await createApplication(null).then(made => { made?.free(); return !!made }), true)
  t.mock.method(console, 'error', () => {})
  for (const options of [{ core: 5 }, { matchMedia: 5 }]) assert.equal(await createApplication(options), null, JSON.stringify(options))
})

test('a window and a size need positive finite numbers', async t => {
  const app = await application(t)
  const window = form(app)
  for (const [width, height] of [[0, 100], [-1, 100], [NaN, 100], [Infinity, 100], [100, undefined], ['300', 200]]) {
    assert.equal(window.resize(width, height), false, `resize ${width} ${height}`)
    assert.equal(app.openHeadless({ width, height, bundle, root: 'form' }), null, `open ${width} ${height}`)
  }
  assert.deepEqual(window.size(), { width: 400, height: 300 })
})

test("a root is one of the bundle's own components", async t => {
  const app = await application(t)
  assert.equal(form(app, '__proto__'), null)
  assert.match(app.lastError, /no component/)
  const window = form(app)
  assert.equal(window.setRoot('__proto__'), false)
  assert.equal(window.root, 'form')
})

test('freeing refuses new windows and ends, whatever closing and posted work ask', async t => {
  const app = await application(t)
  const window = form(app)
  let opened = 'not asked', runs = 0
  const again = () => {
    runs++
    if (runs > 50) return
    form(app)
    app.post(again)
  }
  window.onClose(() => { opened = form(app) })
  app.post(again)
  app.free()
  assert.equal(opened, null)
  assert.equal(runs, 1)
  assert.equal(app.run(), false)
})

test('freeing from posted work runs the rest of that turn first, each once', async t => {
  const app = await application(t)
  form(app)
  const ran = []
  app.post(() => { ran.push('a'); app.free(); ran.push('freed') })
  app.post(() => ran.push('b'))
  await soon(20)
  assert.deepEqual(ran, ['a', 'b', 'freed'])
})

test("one application a core, which gets its clipboard back when it is freed", async t => {
  const core = await createCore({ moduleUrl: new URL('../src/core/ooidget-core.js', import.meta.url).href, measure: false })
  const own = () => {}
  core.ports.clipboardSet = own
  t.mock.method(console, 'error', () => {})
  const first = await createApplication({ core, matchMedia: null })
  assert.notEqual(core.ports.clipboardSet, own)
  assert.equal(await createApplication({ core, matchMedia: null }), null)
  first.free()
  assert.equal(core.ports.clipboardSet, own)
  const next = await createApplication({ core, matchMedia: null })
  assert.ok(next)
  next.free()
})

test("a copy from a widget that is no window's goes where the core's copies went", async t => {
  const core = await createCore({ moduleUrl: new URL('../src/core/ooidget-core.js', import.meta.url).href, measure: false })
  const page = [], own = []
  core.ports.clipboardSet = text => page.push(text)
  const app = await application(t, { core, clipboard: { read: () => '', write: text => own.push(text) } })
  const window = form(app)
  click(window, FIELD)   // (a window's call before the widget's copy)
  const widget = core.widget({ ...bundle, root: 'words' })
  widget.frame(300, 20, { zoom: 1 })
  widget.key(65, { key: 'a', ctrl: true })
  widget.key(67, { key: 'c', ctrl: true })
  widget.destroy()
  assert.deepEqual(page, ['hello world'])
  assert.deepEqual(own, [])
})

test("a change's patch is the application's own to change", async t => {
  const app = await application(t)
  const tags = { components: { page: { widget: { size: [100, 100], state: { tags: [] }, interaction: "({ click(s) { return { tags: [...s.tags, 'x'] } }, wheel() { return { $cmd: 'wheel' } } })", layers: [{ shape: 'rect' }] } } } }
  const window = app.openHeadless({ width: 100, height: 100, bundle: tags, root: 'page' })
  const changes = []
  window.onChange(patch => { changes.push(structuredClone(patch)); patch.tags.push('mine') })
  click(window, [50, 50])
  window.wheel(50, 50, 1)
  assert.deepEqual(changes, [{ tags: ['x'] }])
})

test('a timer the page cannot hold that long is refused, not run at once', async t => {
  const app = await application(t)
  let ran = 0
  for (const milliseconds of [2147483648, Infinity, NaN, -1, '5']) {
    assert.equal(app.after(milliseconds, () => ran++), null, `after ${milliseconds}`)
    assert.equal(app.every(milliseconds, () => ran++), null, `every ${milliseconds}`)
  }
  const long = app.after(2147483647, () => ran++)
  assert.ok(long)
  await soon(20)
  assert.equal(ran, 0)
})

const MODULES = { components: { text: { module: `
export const size = text => text.length
export const echo = value => value
export const fill = megabytes => { const all = []; for (let i = 0; i < megabytes; i++) all.push(new Uint8Array(1 << 20)); return all.length }
export const hoard = () => { const all = []; for (;;) all.push(new Uint8Array(1 << 24)) }
export const deeper = () => { const down = () => down() + 1; return down() }
export const slow = milliseconds => { const until = Date.now() + milliseconds; while (Date.now() < until); return 'done' }
export const spend = () => { let n = 0; for (let i = 0; i < 3e7; i++) n += i; return n > 0 }
` } } }

test('module calls: a result may be null, and a call that cannot be made answers undefined and why', async t => {
  const app = await application(t)
  assert.equal(app.call('text', 'size', 'abc'), undefined)
  assert.match(app.lastError, /add them first/)
  assert.equal(app.addModules('{'), false)
  assert.equal(app.addModules([1]), false)
  assert.match(app.lastError, /a bundle is a JSON object/)
  assert.equal(app.addModules(JSON.stringify(MODULES)), true)
  assert.equal(app.call('text', 'size', 'abc'), 3)
  assert.equal(app.call('text', 'echo'), null)
  for (const [argument, why] of [[() => {}, /a JSON value/], [1n, /BigInt/]]) {
    assert.equal(app.call('text', 'echo', argument), undefined)
    assert.match(app.lastError, why)
  }
  assert.equal(app.call('text', 'nothing'), undefined)
  assert.match(app.lastError, /exports no function nothing/)
  assert.equal(app.call('other', 'size'), undefined)
  assert.match(app.lastError, /no module other/)
  assert.equal(app.call(1, 'size'), undefined)
  app.free()
  assert.equal(app.call('text', 'size', 'abc'), undefined)
  assert.equal(app.addModules(MODULES), false)
})

test("module calls: far more time and memory than an expression's, and running out of either harms nothing", async t => {
  const app = await application(t)
  const window = form(app)
  app.addModules(MODULES)
  // (a document of megabytes in and out, work past a component's budget, a second of time, memory past its 32 MB)
  const text = 'a line of prose, é and \u{1F642}\n'.repeat(100000)
  assert.equal(app.call('text', 'echo', text), text)
  assert.equal(app.call('text', 'spend'), true)
  assert.equal(app.call('text', 'slow', 1000), 'done')
  assert.equal(app.call('text', 'fill', 200), 200)
  assert.equal(app.call('text', 'fill', 600), undefined)
  assert.match(app.lastError, /out of memory/)
  for (let i = 0; i < 3; i++) {
    assert.equal(app.call('text', 'hoard'), undefined)
    assert.match(app.lastError, /out of memory: the text needs more than the 512 MB/)
  }
  assert.equal(app.call('text', 'deeper'), undefined)
  assert.match(app.lastError, /call stack/)
  assert.equal(app.call('text', 'size', 'still'), 5)
  click(window, ADD)
  assert.equal(window.state().count, 1)
})

test('without a page: no file dialog, snapshot or paragraph height, each saying why', async t => {
  const app = await application(t)
  const window = form(app)
  window.onFileHover(() => {})
  window.onFileDrop(() => {})
  for (const dialog of [() => app.openFiles(), () => app.saveFile({ suggestedName: 'a.txt' })]) {
    assert.equal(await dialog(), null)
    assert.match(app.lastError, /a file dialog needs a page/)
  }
  const request = { bundle, root: 'form', width: 40, height: 30 }
  assert.equal(await app.snapshot(request), null)
  assert.match(app.lastError, /a snapshot needs a page/)
  // (what is wrong with the request is said first, page or none)
  const wrong = [
    [{ root: 'nothing' }, /no component nothing/], [{ width: 0 }, /positive/], [{ scale: 0.001 }, /a pixel/], [{ state: 3 }, /state/],
    [{ themes: 'dark' }, /themes/], [{ steps: 'Tab' }, /a list/], [{ steps: ['Delete'] }, /key 'Delete'/], [{ steps: [{ click: [1] }] }, /point/],
    [{ steps: [3] }, /step/], [{ bundle: '{' }, /JSON/]
  ]
  for (const [given, why] of wrong) {
    assert.equal(await app.snapshot({ ...request, ...given }), null)
    assert.match(app.lastError, why)
  }
  assert.equal(await app.snapshot(), null)
  assert.equal(window.paragraphHeight('a', 10, 100), 0)
  assert.match(app.lastError, /needs a page/)
  window.close()
  assert.equal(await app.openFiles({ window }), null)
  assert.match(app.lastError, /an open one/)
  app.free()
  assert.equal(await app.openFiles(), null)
  assert.equal(await app.snapshot(request), null)
  assert.match(app.lastError, /freed/)
})

test("a bundle's assets are drawn from the bundle, other names against the asset base", async () => {
  const core = await createCore({ moduleUrl: new URL('../src/core/ooidget-core.js', import.meta.url).href, measure: false })
  const painted = {
    painters: { p: '(c, s) => { c.image([0, 0, 5, 5], "a"); c.image([5, 0, 5, 5], "b") }' },
    size: [10, 10],
    layers: [{ paint: 'p', box: [0, 0, 10, 10] }, { image: 'a', box: [0, 0, 5, 5] }, { image: 'b', box: [5, 0, 5, 5] }]
  }
  const widget = core.widget({ components: { page: { widget: painted } }, assets: { a: 'data:image/png;base64,AAAA' }, root: 'page' })
  widget.page({ assetBase: 'pictures/' })
  const { changes } = widget.frame(10, 10, { zoom: 1 })
  assert.equal(changes.match(/href="data:image\/png;base64,AAAA"/g)?.length, 2, changes)
  assert.equal(changes.match(/href="pictures\/b"/g)?.length, 2, changes)
  widget.destroy()
  assert.equal(await createApplication({ core, assetBase: 3 }), null)
})

test('every core waiting for a picture of a field is told when it lands, and one that asks later has it', async () => {
  let land
  const pictures = createFieldPictures(() => new Promise(resolve => { land = resolve }))
  const told = []
  const first = () => told.push('first'), second = () => told.push('second')
  assert.equal(pictures({ noise: 1 }, 2, 2, 1, first), '')
  assert.equal(pictures({ noise: 1 }, 2, 2, 1, second), '')
  assert.equal(pictures({ noise: 1 }, 2, 2, 1, first), '')
  land('data:image/png;base64,x')
  await soon()
  assert.deepEqual(told, ['first', 'second'])
  assert.equal(pictures({ noise: 1 }, 2, 2, 1, second), 'data:image/png;base64,x')
})
