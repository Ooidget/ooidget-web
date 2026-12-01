// A window of the application host (app.js): one root component of a bundle, the state and commands between it and the
// application, its input, and a root's replacement by another with nothing the person typed lost.
//
// Order. The core is called, then what came of it is told: the commands, a root waiting to be shown (the old one left
// first), the changes. A callback runs only from there (and onResize, just before a frame): what it asks that would
// replace what is at work waits until that returns.
import { vkOf } from './core/core.mjs'
import { callMethod, setChecked } from './core/interface.mjs'
import { changedMembers, hasComponent, isLength, isObject, isText, jsonCopy, jsonObject, sameJson } from './app-values.js'
import { HeadlessSurface, ShownSurface, windowElement } from './app-surface.js'
import { listenForDrops } from './app-files.js'

// the commands a host does itself (interaction.md): a page's window can be closed, not minimised or maximised
const WINDOW_COMMANDS = { 'window.close': window => window.close(), 'window.minimise': () => {}, 'window.maximise': () => {} }
// the core's calls that take input or draw: each may write state and send commands
const CALLS = ['pointerMove', 'pointerDown', 'pointerUp', 'pointerCancel', 'contextMenu', 'wheel', 'key', 'keyUp', 'character', 'paste', 'editCommand', 'menuChosen', 'focusIn', 'focusOut', 'method']
const CLOSED = 'the window is closed'

// the host's environment given to a widget, with the themes that apply (with none named, the document's own are the active
// ones: styles-tokens.md, Themes)
export function giveEnvironment (widget, app, bundle, themes) {
  const env = { ...app.environment(), themes: themes.length ? themes : bundle.tokens?.$metadata?.activeThemes ?? [] }
  widget.env(env)
  widget.reducedMotion(!!env.reducedMotion)
}

// a paragraph as the browser wraps it, measured in the page, out of sight
function paragraphHeight (text, size, width, family) {
  const block = document.createElement('div')
  const families = [family && JSON.stringify(family), 'Inter', 'system-ui', 'sans-serif'].filter(Boolean).join(', ')
  Object.assign(block.style, {
    position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden', width: `${width}px`, margin: '0', padding: '0',
    font: `${size}px/normal ${families}`, whiteSpace: 'pre-wrap', overflowWrap: 'break-word'
  })
  block.textContent = text
  document.body.append(block)
  const height = block.getBoundingClientRect().height
  block.remove()
  return height
}

export class AppWindow {
  #app
  #core
  #bundle
  #element
  #assetBase
  #title
  #size   // (the area asked for: a new surface's; null told: not yet drawn)
  #told = null
  #root
  #widget
  #surface = null
  #themes = []
  #seen = {}
  #queue = []
  #pending = null
  #busy = 0   // (calls into the core under way: a callback made meanwhile cannot replace what they work on)
  #telling = false
  #scheduled = false
  #closed = false
  #closeAsked = false   // (closed from inside the core's call mid-edit: closed once that returns)
  #callbacks = {}

  constructor ({ app, core, bundle, assetBase }, { element, title, root, width, height }) {
    this.#app = app
    this.#core = core
    this.#bundle = bundle
    this.#assetBase = assetBase
    this.#size = { width, height }
    this.#element = element ? windowElement(element, width, height) : null
    this.#title = title
    try {
      this.#show(root, this.#widgetOf(root, {}))
    } catch (error) {
      this.#element?.remove()
      throw error
    }
    if (this.#element) {
      const drops = {
        hover: over => this.#tell('fileHover', over),
        drop: files => this.#tell('fileDrop', files),
        takesDrops: () => !!this.#callbacks.fileDrop
      }
      listenForDrops(this.#element, drops, why => this.#app.fail(why))
    }
  }

  // --- callbacks ------------------------------------------------------------------------------------------------------

  /** `heard(method, params, from)`: a command the root or a descendant sent. */
  onCommand (heard) { this.#callbacks.command = heard }
  /** `heard(patch)`: the root's members the interface wrote. */
  onChange (heard) { this.#callbacks.change = heard }
  /** `heard(width, height)`: the area's new size, just before the frame that shows it. */
  onResize (heard) { this.#callbacks.resize = heard }
  /** `heard(root)`: a root asked for by setRoot is shown. */
  onRoot (heard) { this.#callbacks.root = heard }
  /** `heard()`: the window is going away; once. */
  onClose (heard) { this.#callbacks.close = heard }
  /** `heard(over)`: files dragged from outside the page are over the window, or have left it. */
  onFileHover (heard) { this.#callbacks.fileHover = heard }
  /** `heard(files)`: the files dropped on the window, as openFiles gives them. */
  onFileDrop (heard) { this.#callbacks.fileDrop = heard }

  #tell (what, ...args) {
    try { this.#callbacks[what]?.(...args) } catch (error) { this.#app.report(error) }
  }

  // --- the window -------------------------------------------------------------------------------------------------------

  get title () { return this.#title }
  setTitle (title) {
    if (this.#closed) return this.#app.fail(CLOSED)
    if (!isText(title)) return this.#app.fail('a title is a text')
    this.#title = title
    this.#surface.title(this.#title)
    return true
  }

  /** The area's size now, { width, height }; null once closed. */
  size () { return this.#closed ? (this.#app.fail(CLOSED), null) : this.#surface.size() }

  /** The least size the root can be laid out at, [width, height]; null when it has none. */
  minimumSize () {
    if (this.#closed) return null
    const least = this.#bundle.components[this.#root].widget?.minSize
    return least ? this.#core.applyTokens(least, this.#widget.tokens()) : null
  }

  /**
   * The area made width x height, no smaller than the root's minimum: what the platform's resize is to a native window
   * (a headless window's only way; a page may instead size a shown window's element by its own rules).
   */
  resize (width, height) {
    if (this.#closed) return this.#app.fail(CLOSED)
    if (!isLength(width) || !isLength(height)) return this.#app.fail('a window needs a positive width and height')
    const [minWidth, minHeight] = this.minimumSize() ?? [0, 0]
    this.#size = { width: Math.max(width, minWidth), height: Math.max(height, minHeight) }
    this.#surface.resize(this.#size.width, this.#size.height)
    return true
  }

  /** A frame now (a shown window draws its own; a headless one when asked, and before an input that needs one). */
  draw () {
    if (this.#closed) return this.#app.fail(CLOSED)
    this.#surface.draw()
    this.#settle()
    return true
  }

  /**
   * Closes the window, its root left first: an edit under way committed, its commands and changes told. Asked from a
   * callback made inside the core's call while an edit is under way, once that returns.
   */
  close () {
    if (this.#closed) return this.#app.fail(CLOSED)
    // (inside the core's call with nothing under way to lose, at once)
    if (this.#busy && this.#widget.editing()) {
      this.#closeAsked = true
      this.#schedule()
      return true
    }
    if (!this.#busy) this.#leave()
    if (this.#closed) return true   // (closed as it heard the root's last)
    this.#closed = true
    this.#app.closed(this)
    const destroy = () => { this.#surface.destroy(); this.#element?.remove() }
    // (from a callback made inside the core's call: gone once that returns)
    if (this.#busy) queueMicrotask(destroy)
    else destroy()
    this.#tell('close')
    this.#callbacks = {}
    return true
  }

  // --- the root ---------------------------------------------------------------------------------------------------------

  /** The component shown (the old one until a waiting root takes its place). */
  get root () { return this.#root }

  /**
   * Another component of the bundle in place of the root, with `state` as its whole state, or its initial state. The old
   * root is left first: its edit committed, its commands and changes told.
   */
  setRoot (root, state = null) {
    if (this.#closed) return this.#app.fail(CLOSED)
    if (!hasComponent(this.#bundle, root)) return this.#app.fail(`the bundle has no component ${isText(root) ? root : 'of that name'}`)
    const given = state === null ? {} : jsonObject(state)
    if (!given) return this.#app.fail("a root's state is a JSON object")
    this.#pending = { root, state: given }
    this.#settle()
    return true
  }

  /** The bundle's themes that apply, by name (["Mode/dark"]). An edit under way goes on. */
  setThemes (names) {
    if (this.#closed) return this.#app.fail(CLOSED)
    if (!Array.isArray(names) || names.some(name => typeof name !== 'string')) return this.#app.fail('themes are a list of names')
    if (sameJson(names, this.#themes)) return true
    this.#themes = [...names]
    this.#widget.setThemes(this.#themes)
    this.#surface.limit(this.minimumSize())   // (it may be written in tokens)
    this.environmentChanged()
    this.#settle()
    return true
  }

  /** The environment, or the themes it names, changed: the root has it and is drawn again. */
  environmentChanged () {
    this.#giveEnvironment(this.#widget)
    this.#surface.redraw()
  }

  #giveEnvironment (widget) { giveEnvironment(widget, this.#app, this.#bundle, this.#themes) }

  /** A face was added: laid out again in it. */
  refont () {
    this.#widget.fresh()
    this.#surface.redraw()
    this.#surface.prepare()   // (at once: input, and what the application asks, meet a tree laid out)
  }

  // the widget of a root, as its surface and this window call it: each call into the core counted, then settled (a shown
  // window's input comes from the mounting, which asks nothing of the window)
  #facade (widget) {
    const into = (name, changedOnly) => (...args) => {
      const result = this.#into(() => widget[name](...args))
      if (!changedOnly || result) this.#schedule()
      return result
    }
    const calls = Object.fromEntries(CALLS.map(name => [name, into(name, name === 'pointerMove')]))
    const frame = (width, height, options) => {
      const result = this.#into(() => {
        this.#tellSize(width, height)
        return this.#closed ? { changes: '', animating: false } : widget.frame(width, height, options)
      })
      this.#schedule()
      return result
    }
    return { ...widget, ...calls, frame }
  }

  #into (call) {
    const outer = this.#app.active
    this.#app.active = this
    this.#busy++
    try {
      return call()
    } finally {
      this.#busy--
      this.#app.active = outer
    }
  }

  // (at most once a frame, with the latest size, just before the frame that shows it; the first size is no change, and
  //  an element not laid out - hidden, off the page - has none)
  #tellSize (width, height) {
    if (this.#element && !(this.#element.clientWidth && this.#element.clientHeight)) return
    const was = this.#told
    this.#told = { width, height }
    if (was && (was.width !== width || was.height !== height)) this.#tell('resize', width, height)
  }

  // a root's widget, made ready to draw with its state
  #widgetOf (root, state) {
    const widget = this.#core.widget({ ...this.#bundle, root }, { fill: true })
    widget.drawsMenus(true)
    if (this.#themes.length) widget.setThemes(this.#themes)
    this.#giveEnvironment(widget)
    if (Object.keys(state).length) widget.patch(state)
    return widget
  }

  #show (root, widget) {
    this.#root = root
    this.#widget = this.#facade(widget)
    this.#surface = this.#surfaceFor(this.#widget, { ...this.#bundle, root })
    // (the first frame: the root's own initial members, which are not reported, nor what it was given)
    this.#surface.prepare()
    this.#seen = widget.state() ?? {}
    this.#surface.limit(this.minimumSize())
    this.#surface.title(this.#title)
  }

  #surfaceFor (widget, bundle) {
    if (!this.#element) return new HeadlessSurface(widget, this.#size.width, this.#size.height)
    const heard = command => { this.#queue.push(command); this.#schedule() }
    const given = { element: this.#element, core: this.#core, widget, bundle, assetBase: this.#assetBase, heard, keys: event => this.#pasteKey(event) }
    return new ShownSurface(given)
  }

  // --- state ------------------------------------------------------------------------------------------------------------

  /** The root's state now (the waiting root's, while one waits); null once closed. */
  state () {
    if (this.#closed) return this.#app.fail(CLOSED), null
    return this.#pending ? jsonCopy(this.#pending.state) : this.#widget.state()
  }

  /** Members of the root's state replaced by the patch's, checked against its props: all of them, or none. */
  setState (patch) {
    if (this.#closed) return this.#app.fail(CLOSED)
    const members = jsonObject(patch), waiting = this.#pending
    if (!members) return this.#app.fail('a state patch is a JSON object')
    const target = waiting ? { patch: given => Object.assign(waiting.state, given) } : this.#widget
    const errors = setChecked(target, this.#bundle.components[waiting?.root ?? this.#root], members)
    if (errors) return this.#app.fail(errors.join('; '))
    if (!waiting) {
      Object.assign(this.#seen, jsonCopy(members))   // (the application's own: not told back to it)
      this.#surface.redraw()
    }
    return true
  }

  /** Calls a method the root declares. */
  call (method, args = null) {
    if (this.#closed) return this.#app.fail(CLOSED)
    if (this.#pending) return this.#app.fail('the root is being replaced')
    try {
      callMethod(this.#widget, this.#bundle.components[this.#root], method, args)
    } catch (error) {
      return this.#app.fail(error)
    }
    this.#surface.redraw()
    this.#settle()
    return true
  }

  // --- what came of the core's calls ----------------------------------------------------------------------------------

  #schedule () {
    if (this.#scheduled) return
    this.#scheduled = true
    queueMicrotask(() => { this.#scheduled = false; this.#settle() })
  }

  // told in order: the commands, a waiting root put in place, the changes. A call that finds this under way, or the core
  // at work, leaves it to that
  #settle () {
    if (this.#closed || this.#busy || this.#telling) return
    this.#telling = true
    try {
      do {
        if (this.#closeAsked) return void this.close()
        this.#tellCommands()
        while (this.#pending && !this.#closed && !this.#closeAsked) this.#replaceRoot()
        this.#tellChanges()
      } while (!this.#closed && (this.#closeAsked || this.#pending || this.#queue.length))
    } finally {
      this.#telling = false
    }
  }

  #tellCommands () {
    while (!this.#closed) {
      this.#queue.push(...this.#widget.commands())
      const command = this.#queue.shift()
      if (!command) return
      this.#command(command)
    }
  }

  #command ({ method, params, from }) {
    if (Object.hasOwn(WINDOW_COMMANDS, method)) return WINDOW_COMMANDS[method](this)
    // (a field's menu is the application's to show; this host takes no editing command back, so the edit is not kept
    //  waiting for one)
    if (method === 'input.menu') this.#surface.menuClosed()
    this.#tell('command', method, params ?? {}, from ?? '')
  }

  #tellChanges () {
    if (this.#closed) return
    const now = this.#widget.state() ?? {}, patch = changedMembers(now, this.#seen)
    this.#seen = now
    // (a copy: what the application does with it changes nothing it is told next)
    if (Object.keys(patch).length) this.#tell('change', jsonCopy(patch))
  }

  // the root left, nothing of it lost: its edit committed, that commit's command and the changes told, the root still
  // this one
  #leave () {
    this.#surface.finishComposition()
    this.#widget.focusOut()
    this.#tellCommands()
    this.#tellChanges()
  }

  // the root left, then the one waiting (a root asked for meanwhile among them) in its place
  #replaceRoot () {
    this.#leave()
    if (this.#closed) return
    const { root, state } = this.#pending
    this.#pending = null
    let widget
    try {
      widget = this.#widgetOf(root, state)
    } catch (error) {
      return this.#app.report(error)   // (a component the core cannot read: the root stays)
    }
    const focused = this.#surface.hasFocus()
    this.#surface.destroy()
    this.#queue = []
    this.#show(root, widget)
    if (focused) this.#surface.focus()
    this.#tell('root', root)
  }

  /** The runtime's own copy did not reach the clipboard. */
  copyRefused () {
    this.#queue.push({ method: 'clipboardFailed', params: {}, from: '' })
    this.#settle()
  }

  // --- selection and text -----------------------------------------------------------------------------------------------

  /** The root's text selection, { anchor, focus, text }; null while nothing is selected. */
  selection () {
    if (this.#closed) return this.#app.fail(CLOSED), null
    const selection = this.#widget.selection()
    return selection && { ...selection, text: this.#widget.selectionText() }
  }

  /** Sets the selection, as selection() gives it, or clears it (null). */
  select (selection) {
    if (this.#closed) return this.#app.fail(CLOSED)
    const range = selection == null ? null : jsonObject(selection)
    if (selection != null && !range) return this.#app.fail('a selection is a JSON object, or null')
    if (!this.#widget.select(range)) return this.#app.fail(this.#widget.error())
    this.#surface.redraw()
    return true
  }

  /** As the application's copyText: a promise of whether the clipboard took it. */
  copyText (text) {
    return this.#closed ? Promise.resolve(this.#app.fail(CLOSED)) : this.#app.copyText(text)
  }

  textWidth (text, size, family, weight) { return this.#app.textWidth(text, size, family, weight) }

  /**
   * The height the browser's text takes in `family`, at `size`, wrapped at `width` (its own wrapping, which need not be
   * the runtime's paragraph layout); 0 when it fails: it needs a page.
   */
  paragraphHeight (text, size, width, family = '') {
    if (this.#closed) return this.#app.fail(CLOSED), 0
    if (!isText(text) || !isText(family) || !isLength(size) || !isLength(width)) return this.#app.fail('a height is of a text, at a size, in a width and a family'), 0
    if (typeof document !== 'object') return this.#app.fail("a paragraph's height needs a page"), 0
    return paragraphHeight(text, size, width, family)
  }

  // --- input ------------------------------------------------------------------------------------------------------------
  // A shown window takes the page's input itself. These give a window input as the platform would: a headless window's
  // only input. Points are in the area's units; keys are KeyboardEvent.key's names, held modifiers { shift, ctrl, alt, meta }.

  #input (call) {
    if (this.#closed) return this.#app.fail(CLOSED)
    this.#surface.prepare()
    this.#settle()   // (what that frame brought, a resize's answer among them)
    if (this.#closed) return this.#app.fail(CLOSED)
    const used = !!call(this.#widget)
    this.#surface.redraw()
    this.#settle()
    return used
  }

  // a pointer's input: its numbers finite, its modifiers an object
  #pointer (numbers, held, call) {
    if (!numbers.every(Number.isFinite)) return this.#app.fail('a pointer is at finite numbers')
    if (!isObject(held)) return this.#app.fail('the modifiers held are an object')
    return this.#input(widget => {
      const { shift = false, ctrl = false, alt = false } = held
      widget.modifiers(!!shift, !!ctrl, !!alt)
      return call(widget)
    })
  }

  pointerMove (x, y, held = {}) { return this.#pointer([x, y], held, w => w.pointerMove(x, y)) }
  /** held.button: the button pressed, as a PointerEvent numbers it (0, the primary). */
  pointerDown (x, y, held = {}) {
    const button = held?.button ?? 0
    return this.#pointer([x, y, button], held, w => { w.button(button); return w.pointerDown(x, y) })
  }

  pointerUp (x, y, held = {}) { return this.#pointer([x, y], held, w => w.pointerUp(x, y)) }
  pointerLeave () { return this.#input(w => w.pointerMove(-1e6, -1e6)) }
  /** A secondary press. */
  contextMenu (x, y, held = {}) { return this.#pointer([x, y], held, w => w.contextMenu(x, y)) }
  wheel (x, y, notches, held = {}) { return this.#pointer([x, y, notches], held, w => w.wheel(x, y, notches)) }

  #keyed (key, held, call) {
    if (!isText(key) || !isObject(held)) return this.#app.fail('a key is its name, the modifiers held an object')
    return call()
  }

  keyUp (key, held = {}) { return this.#keyed(key, held, () => this.#input(w => w.keyUp(vkOf(key), { ...held, key }))) }
  /** A key down; a printable one's text is typed apart (type). */
  keyDown (key, held = {}) {
    return this.#keyed(key, held, () => this.#pastes(key, held) ? (this.paste(), true) : this.#input(w => w.key(vkOf(key), { ...held, key })))
  }

  /** Text typed, a UTF-16 unit at a time; control characters are their keys'. */
  type (text) {
    if (!isText(text)) return this.#app.fail('what is typed is a text')
    return this.#input(w => [...Array(text.length).keys()].map(i => text.charCodeAt(i))
      .filter(unit => unit >= 0x20 && unit !== 0x7f)
      .reduce((used, unit) => w.character(unit) || used, false))
  }

  /** The window lost the keyboard focus: an edit ends. */
  focusLost () { return this.#input(w => (w.focusOut(), true)) }

  #pastes (key, { ctrl, meta, alt }) { return (ctrl || meta) && !alt && key.toLowerCase() === 'v' && !this.#closed && this.#widget.editing() }

  /** The clipboard's text into the field being edited: a promise of whether it was taken. */
  paste () {
    return this.#app.readText().then(text => !!text && !this.#closed && this.#widget.editing() && this.#input(w => w.paste(text)))
  }

  // (a shown window's Ctrl+V: the application's clipboard, not the mounting's own reading of the page's)
  #pasteKey (event) {
    if (!this.#pastes(event.key, { ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey })) return
    event.preventDefault()
    event.stopPropagation()
    this.paste()
  }

  get editing () { return !this.#closed && this.#widget.editing() }
  /** The pointer's cursor, a CSS keyword ('' the host's own). */
  cursor () { return this.#closed ? '' : this.#widget.cursor() }
  /** What the root's last frame or calls could not do; '' when nothing. */
  error () { return this.#closed ? '' : this.#widget.error() }
}
