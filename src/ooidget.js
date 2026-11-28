// @ooidget/web: Ooidget components on the web - run by the core itself (ooidget-native, compiled to WebAssembly: core/), the
// same documents, state, expressions, layout, input, interactions and motion as natively, drawn as the browser's SVG. No eval:
// expressions and code modules run in the core (a page's Content-Security-Policy needs only 'wasm-unsafe-eval').
// Spec: https://ooidget.org/spec.
//
//   import { mountWidget } from '@ooidget/web'
//   const w = mountWidget(element, bundle, 'fl_transport', { state, scale: 2, onChange: s => ... })
//   w.state; w.setState({ playing: true }); w.destroy()
//
// bundle: what the editor's web export writes - { components: { name: component }, styles?, tokens?, fonts?, modules? }; a
// component's code module is its "module" (source), or the bundle's modules { name: source }.
// The module waits for the core before it exports: an importer is ready when its import is.
import { createCore } from './core/core.mjs'
import { mountWidgetOn } from './core/render-svg.mjs'
import * as iface from './core/interface.mjs'

// a procedural field's picture, made on the GPU (fields.js, WebGPU) the first time a field and a size are asked for: '' until it
// lands, then its PNG; without WebGPU none, as the specification has it
let fields = null
const fieldPictures = new Map()
function field (f, w, h, density, landed) {
  const key = `${JSON.stringify(f)}|${w}x${h}`, have = fieldPictures.get(key)
  if (have !== undefined) return have || ''
  fieldPictures.set(key, null)
  fields ??= import('./fields.js').then(m => m.createFields()).catch(err => { console.warn('fields:', err); return null })
  fields.then(F => F?.render(f, w, h, { x0: 0.5 / density, y0: 0.5 / density, step: 1 / density, z0: 0 })).then(img => {
    if (!img || img.error) { if (img?.error) console.warn('field:', img.error); return }
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(img, 0, 0)
    fieldPictures.set(key, c.toDataURL()); landed()
  }).catch(err => console.warn('field:', err))
  return ''
}

export const core = await createCore({ moduleUrl: new URL('./core/ooidget-core.js', import.meta.url).href, field })

/** A widget in an element: options { state, scale, fit, onChange, onCommand, onMenu, drawSlot, primitives, drawUse, fontBase,
 * assetBase, tokens, themes }; the handle { state, setState, set, call, forceState, slots, stats, profile, editCommand,
 * menuClosed, editing, takes, setTokens, setThemes, destroy }. */
export const mountWidget = mountWidgetOn(core)

/** W3C design tokens resolved to a flat map ({ values, types, errors }); a value's "{name}" references replaced; references in markup. */
export const resolveTokens = (file, sets) => core.resolveTokens(file, sets)
export const applyTokens = (value, tokens) => core.applyTokens(value, tokens)
export const tokenMarkup = (text, tokens) => core.tokenMarkup(text, tokens)

/** What component `name` of a bundle says of itself: { name, about, props, events, methods, tests }, or null. */
export const describe = iface.describe
/** The JSON Schema keywords a runtime checks, each error at its JSON Pointer. */
export const schemaErrors = iface.schemaErrors
/** Runs the tests component `name` carries, each in a widget of its own: { passed, failed: [{ name, error }] }. */
export const runTests = (bundle, name) => iface.runTests(core, bundle, name)
