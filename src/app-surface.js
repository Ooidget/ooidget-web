// What a window of the application host is drawn on: an element of the page - run by the page's own mounting
// (core/render-svg.mjs: its input, frames, focus and clipboard) - or nothing at all (a headless window). Either is given the
// window's widget, through which every call into the core is seen.
import { mount } from './core/render-svg.mjs'

/** A headless window's: a frame only when asked for, or before an input given to what changed since the last. */
export class HeadlessSurface {
  #widget
  #size
  #stale = true

  constructor (widget, width, height) {
    this.#widget = widget
    this.#size = { width, height }
  }

  size () { return { ...this.#size } }
  resize (width, height) { this.#size = { width, height }; this.#stale = true }
  redraw () { this.#stale = true }
  draw () {
    this.#stale = false
    this.#widget.frame(this.#size.width, this.#size.height, { zoom: 0 })
  }

  prepare () { if (this.#stale) this.draw() }
  limit () {}
  title () {}
  hasFocus () { return false }
  focus () {}
  finishComposition () {}
  menuClosed () {}
  destroy () { this.#widget.destroy() }
}

/** The element of a shown window, in the element the page gave: its area, which the page may size by its own rules. */
export function windowElement (container, width, height) {
  const element = container.ownerDocument.createElement('div')
  element.setAttribute('role', 'group')
  Object.assign(element.style, { position: 'relative', overflow: 'hidden', width: `${width}px`, height: `${height}px` })
  container.append(element)
  return element
}

/** A shown window's root, mounted in its element. */
export class ShownSurface {
  #element
  #keys
  #view
  #gone = false
  #stale = false

  /** `heard(command)`: a command the mounting took from the widget. `keys(event)`: a key, before the mounting's. */
  constructor ({ element, core, widget, bundle, assetBase, heard, keys }) {
    this.#element = element
    this.#keys = keys
    element.addEventListener('keydown', keys, true)
    // (the mounting makes its widget from the core it is given: the window's, made already, whose environment is the
    //  host's alone to give; any other it makes - a menu's - the core's own)
    let made = { ...widget, env: () => {}, reducedMotion: () => {} }
    const lending = { ...core, widget: (...args) => { const w = made ?? core.widget(...args); made = null; return w } }
    // (what a mounting says as it is destroyed is of a root already left)
    this.#view = mount(element, lending, bundle, { fit: true, assetBase, onCommand: command => { if (!this.#gone) heard(command) } })
  }

  size () { return { width: this.#element.clientWidth, height: this.#element.clientHeight } }
  resize (width, height) { Object.assign(this.#element.style, { width: `${width}px`, height: `${height}px` }) }
  redraw () { this.#stale = true; this.#view.request() }
  draw () { this.#stale = false; this.#view.draw() }
  /** Laid out as things are now, for an input the window is given before the page's next frame. */
  prepare () { if (this.#stale) this.draw() }
  /** The area the page and the user may not make smaller. */
  limit (least) {
    Object.assign(this.#element.style, { minWidth: least ? `${least[0]}px` : '', minHeight: least ? `${least[1]}px` : '' })
  }

  title (text) { this.#element.setAttribute('aria-label', text) }
  hasFocus () { return this.#view.focused }
  focus () { this.#view.focus() }
  /** What an input method is composing typed into its field now, before something ends the edit. */
  finishComposition () { this.#view.finishComposition() }
  menuClosed () { this.#view.menuClosed() }
  destroy () {
    this.#gone = true
    this.#element.removeEventListener('keydown', this.#keys, true)
    this.#view.destroy()
  }
}
