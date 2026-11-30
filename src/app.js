// @ooidget/web/app: the application host (https://ooidget.org/spec/app-host) in a page - windows of Ooidget components,
// the app loop, state and commands, the clipboard, timers, text measuring and the environment. A shown window lives in an
// element of the page; a headless one needs no DOM (node, tests).
//
//   import { createApplication } from '@ooidget/web/app'
//   const app = await createApplication()
//   const window = app.open({ element, title: 'Notes', width: 640, height: 480, bundle, root: 'notes' })
//   window.onCommand((method, params, from) => ...); window.onChange(patch => ...); window.setState({ title: 'Today' })
//
// No operation throws: one that fails does nothing, answers false (or null) and leaves the reason in app.lastError.
import { createCore } from './core/core.mjs'
import { AppWindow } from './app-window.js'
import { fieldPicture } from './field-pictures.js'
import { hasComponent, isLength, isObject, isText, jsonCopy, jsonObject } from './app-values.js'

// text where there is no canvas to ask (node): the core's own estimate, given as a port so that the faces the
// application adds are still measured by their outlines, as natively
const ESTIMATE = {
  style () {},
  family () {},
  line: size => [size * 0.8, size * 1.2, size * 0.7, size * 0.3],
  ink: (unit, size) => [0, size * 0.5, size * 0.5],
  textWidth: (css, text) => text.length * (+/([\d.]+)px/.exec(css)?.[1] || 0) * 0.5,
  baseBelow: () => 0.36,
  lineBox: () => 1.21
}
// a component whose method asks for a script's measure(): the width a component gets for the same arguments
const RULER = {
  widget: { size: [1, 1], state: { width: 0 }, layers: [] },
  interface: { methods: { measure: { source: '(s, a) => ({ width: measure(a.text, a.size, a.family, a.weight) })' } } }
}
const SCHEMES = { dark: '(prefers-color-scheme: dark)', hover: '(hover: hover)', reducedMotion: '(prefers-reduced-motion: reduce)' }

// (the longest delay a page's timer holds: a longer one would fire at once)
const LONGEST_DELAY = 2147483647
// the cores an application has: each core has one clipboard port, so one application
const taken = new WeakSet()

const pageClipboard = {
  read: () => navigator.clipboard.readText(),
  write: text => navigator.clipboard.writeText(text)
}
// a macrotask of its own, so that the page's frames and input come between posted works (setTimeout would wait 4 ms)
const soon = typeof setImmediate === 'function'
  ? work => setImmediate(work)
  : work => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => { channel.port1.close(); work() }
    channel.port2.postMessage(null)
  }

/**
 * The application: one a page, and one a core. Options: core (a createCore() of this package's; else one is made),
 * uiFont (the interface's face: bytes or an address), clipboard ({ read(), write(text) }, each answering now or later;
 * else the page's), matchMedia (else the page's). Null, the reason logged, when the core has an application already.
 */
export async function createApplication (options) {
  const { core, uiFont, clipboard = pageClipboard, matchMedia = globalThis.matchMedia?.bind(globalThis) } = options ?? {}
  const canvas = typeof document === 'object' || typeof OffscreenCanvas === 'function'
  const own = core ?? await createCore({
    moduleUrl: new URL('./core/ooidget-core.js', import.meta.url).href,
    measure: canvas ? true : { ...ESTIMATE },
    field: canvas ? fieldPicture : undefined
  })
  if (taken.has(own)) {
    console.error('ooidget: the core has an application already; free it first')
    return null
  }
  let app
  try {
    app = new Application(own, clipboard, matchMedia)
  } catch (error) {
    console.error('ooidget: no application with these options:', error)
    return null
  }
  taken.add(own)
  if (uiFont && !await app.addFont('Inter', uiFont)) console.error('ooidget:', app.lastError)
  return app
}

class Application {
  lastError = ''
  #core
  #clipboard
  #windows = new Set()
  #posted = []
  #pumping = false
  #timers = new Map()
  #nextTimer = 1
  #media = []
  #overrides = {}
  #environmentHeard = null
  #ruler = null
  #pagePort   // (where the core's copies went before this application: they go there again)
  #freeing = false
  #freed = false
  /** The window whose call into the core is under way: whose copy the clipboard port is given. */
  active = null

  constructor (core, clipboard, matchMedia) {
    this.#core = core
    this.#clipboard = clipboard
    this.#watch(matchMedia)
    this.#pagePort = core.ports.clipboardSet
    core.ports.clipboardSet = text => this.#copied(text)
  }

  /** An operation failed: the reason kept; false. */
  fail (why) { this.lastError = String(why?.message ?? why); return false }
  /** A callback of the application's threw: kept and logged, the host unharmed. */
  report (error) { this.fail(error); console.error('ooidget:', error) }

  // --- windows ------------------------------------------------------------------------------------------------------

  /** A window shown in `element`, its area width x height; null when it cannot be opened. */
  open (options) {
    const { element, title = '', width, height, bundle, root } = options ?? {}
    if (!element?.ownerDocument) return this.fail('a shown window needs an element of the page'), null
    return this.#open({ element, title, width, height, bundle, root })
  }

  /** A window never shown (tests, hosts without a screen); null when it cannot be opened. */
  openHeadless (options) {
    const { width, height, bundle, root } = options ?? {}
    return this.#open({ title: '', width, height, bundle, root })
  }

  #open ({ bundle, root, width, height, ...rest }) {
    try {
      if (this.#freeing) throw new Error('the application is freed')
      if (!isLength(width) || !isLength(height)) throw new Error('a window needs a positive width and height')
      if (rest.title !== undefined && !isText(rest.title)) throw new Error('a title is a text')
      const document = isText(bundle) ? JSON.parse(bundle) : bundle
      if (!hasComponent(document, root)) throw new Error(`the bundle has no component ${isText(root) ? root : 'of that name'}`)
      const window = new AppWindow({ app: this, core: this.#core, bundle: document }, { root, width, height, ...rest })
      this.#windows.add(window)
      this.#pump()   // (work that waited out a time with no window)
      return window
    } catch (error) {
      this.fail(error)
      return null
    }
  }

  /** A closed window's: let go of. */
  closed (window) {
    this.#windows.delete(window)
  }

  // --- the app loop -------------------------------------------------------------------------------------------------

  /** The loop is the page's: returns at once; false when there is no window to run. */
  run () { return this.#windows.size > 0 || this.fail('no window is open') }

  /** Closes the application's windows. */
  quit () { for (const window of [...this.#windows]) window.close() }

  /** Runs `work` once, soon; false, and never run, with no window open. */
  post (work) {
    if (typeof work !== 'function') return this.fail('posted work is a function')
    if (!this.#windows.size) return this.fail('no window is open to run posted work')
    this.#posted.push(work)
    this.#pump()
    return true
  }

  #pump () {
    if (this.#pumping || !this.#posted.length) return
    this.#pumping = true
    soon(() => {
      this.#pumping = false
      // (with no window left, what waits is run as the application is freed)
      if (this.#windows.size) this.#runPosted()
    })
  }

  // (what is waiting now; what these post waits for the next turn. One at a time: one that frees the application has
  //  the rest run there)
  #runPosted () {
    for (let left = this.#posted.length; left > 0 && this.#posted.length; left--) this.#run(this.#posted.shift())
    this.#pump()
  }

  #run (work) {
    try { work() } catch (error) { this.report(error) }
  }

  /** Closes what is open, runs the work no loop ran, cancels the timers and lets go of the core's widgets. */
  free () {
    if (this.#freeing) return
    this.#freeing = true   // (no window or timer from here on, so no work can be posted once the windows are closed)
    this.quit()
    while (this.#posted.length) this.#run(this.#posted.shift())
    this.#freed = true
    for (const id of [...this.#timers.keys()]) this.cancel(id)
    for (const [query, listener] of this.#media) query.removeEventListener?.('change', listener)
    this.#ruler?.destroy()
    this.#ruler = null
    if (this.#pagePort) this.#core.ports.clipboardSet = this.#pagePort
    else delete this.#core.ports.clipboardSet
    taken.delete(this.#core)
  }

  // --- timers -------------------------------------------------------------------------------------------------------

  /** Runs `work` once, no sooner than `milliseconds` from now: the timer, or null. */
  after (milliseconds, work) {
    const id = this.#timer(setTimeout, clearTimeout, milliseconds, work, () => { this.#timers.delete(id); this.#run(work) })
    return id
  }

  /** Runs `work` repeatedly (the page joins runs that would pile up): the timer, or null. */
  every (milliseconds, work) {
    return this.#timer(setInterval, clearInterval, milliseconds, work, () => this.#run(work))
  }

  // `fire`: what the page's timer calls, over the application's `work`
  #timer (start, stop, milliseconds, work, fire) {
    if (this.#freeing) return this.fail('the application is freed'), null
    if (typeof work !== 'function') return this.fail('a timer runs a function'), null
    if (!(Number.isFinite(milliseconds) && milliseconds >= 0 && milliseconds <= LONGEST_DELAY)) return this.fail(`a delay is 0 to ${LONGEST_DELAY} milliseconds`), null
    const id = this.#nextTimer++, handle = start(fire, milliseconds)
    this.#timers.set(id, () => stop(handle))
    return id
  }

  /** The timer runs no more; false when there is no such timer. */
  cancel (timer) {
    const stop = this.#timers.get(timer)
    if (!stop) return this.fail('no such timer')
    stop()
    return this.#timers.delete(timer)
  }

  // --- the clipboard ------------------------------------------------------------------------------------------------

  /** Puts `text` on the clipboard: a promise of whether it took it (a page's clipboard answers later). */
  copyText (text) {
    return new Promise(resolve => resolve(this.#clipboard.write(String(text)))).then(
      took => took !== false || this.fail('the clipboard did not take the text'),
      error => this.fail(error))
  }

  /** The clipboard's text: a promise of it, '' when it cannot be read. */
  readText () {
    return new Promise(resolve => resolve(this.#clipboard.read())).then(
      text => text ?? '',
      error => (this.fail(error), ''))
  }

  // the runtime's own copy (a selection's, an edit's): a refusal is told to its window, from the loop. One of no
  // window's - another widget's on the same core - goes where it went before
  #copied (text) {
    const window = this.active
    if (!window) return this.#pagePort?.(text)
    this.copyText(text).then(took => { if (!took) this.post(() => window?.copyRefused()) })
  }

  // --- text -----------------------------------------------------------------------------------------------------------

  /**
   * Another face components may name, from bytes (an ArrayBuffer or a view of one) or an address: a promise of whether
   * it was added. Add it before the windows that use it open.
   */
  async addFont (family, source) {
    try {
      if (!family) throw new Error('a face needs its family name')
      const bytes = await fontBytes(source)
      if (!this.#core.addFont(family, bytes)) throw new Error(`the face ${family} could not be read`)
      if (typeof FontFace === 'function' && typeof document === 'object') document.fonts.add(await new FontFace(family, bytes).load())
      this.#core.ports.clear?.()
      for (const window of this.#windows) window.refont()
      return true
    } catch (error) {
      return this.fail(error)
    }
  }

  /** The width a component's measure(text, size, family, weight) gives, with the application's faces; 0 when it fails. */
  textWidth (text, size, family = '', weight = 0) {
    if (this.#freed) return this.fail('the application is freed'), 0
    if (!isText(text) || !isText(family) || !Number.isFinite(size) || !Number.isFinite(weight)) return this.fail('a width is of a text, at a size, in a family and a weight'), 0
    this.#ruler ??= this.#core.widget({ components: { ruler: RULER }, root: 'ruler' })
    if (!this.#ruler.method('measure', { text, size, family, weight })) return this.fail(this.#ruler.error()), 0
    return this.#ruler.state().width
  }

  // --- the environment ------------------------------------------------------------------------------------------------

  #watch (matchMedia) {
    this.#media = Object.entries(matchMedia ? SCHEMES : {}).map(([member, text]) => {
      const query = matchMedia(text), listener = () => this.#environmentChanged()
      query.member = member
      query.addEventListener?.('change', listener)
      return [query, listener]
    })
  }

  /** The members of `env` the host gives (a page's frame is not its window's to draw: "system"). */
  environment () {
    const system = Object.fromEntries(this.#media.map(([query]) => [query.member, query.matches]))
    return { platform: 'web', desktop: '', windowFrame: 'system', dark: false, ...system, ...jsonCopy(this.#overrides) }
  }

  /** Members that replace the host's for every window from now on; false when they are not an object. */
  overrideEnvironment (members) {
    const copy = jsonObject(members)
    if (!copy) return this.fail('an environment is a JSON object')
    Object.assign(this.#overrides, copy)
    for (const window of this.#windows) window.environmentChanged()
    return true
  }

  /** `heard(environment)` each time the system's settings change; every window has the change already. */
  onEnvironment (heard) { this.#environmentHeard = heard }

  #environmentChanged () {
    for (const window of this.#windows) window.environmentChanged()
    this.#run(() => this.#environmentHeard?.(this.environment()))
  }
}

async function fontBytes (source) {
  if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)
  if (source instanceof ArrayBuffer) return source
  const response = await fetch(source)
  if (!response.ok) throw new Error(`${source}: ${response.status}`)
  return response.arrayBuffer()
}
