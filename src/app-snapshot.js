// The application host's snapshots (app-host.md, Snapshots) in a page: a root drawn offscreen, as a window would show it,
// into a PNG's bytes. The core draws it and the page's own renderer makes the SVG, which the browser then draws as a
// picture - one that may load nothing, so its faces and images travel inside it.
import { SvgRenderer, faceFile, mountedFaces, namedFaces } from './core/render-svg.mjs'
import { hasComponent, isLength, isObject, isText, jsonObject } from './app-values.js'

const KEYS = { Tab: 0x09, Enter: 0x0D, Escape: 0x1B, End: 0x23, Home: 0x24, Left: 0x25, Up: 0x26, Right: 0x27, Down: 0x28, F2: 0x71, Menu: 0x5D }
// (KeyboardEvent's names, where they differ)
const DOM_KEYS = { Left: 'ArrowLeft', Up: 'ArrowUp', Right: 'ArrowRight', Down: 'ArrowDown', Menu: 'ContextMenu' }
// (how long the page may take to cut a filmstrip's frame out of its picture)
const CUT_MS = 2000

// --- the steps -------------------------------------------------------------------------------------------------------------

function keyStep (step) {
  let name = step
  const held = { shift: false, ctrl: false }
  for (let found = /^(Shift|Ctrl)\+/.exec(name); found; found = /^(Shift|Ctrl)\+/.exec(name)) {
    held[found[1].toLowerCase()] = true
    name = name.slice(found[0].length)
  }
  if (!Object.hasOwn(KEYS, name)) throw new Error(`a snapshot's key '${step}' is none of ${Object.keys(KEYS).join(', ')} (with Shift+ or Ctrl+)`)
  const key = { ...held, key: DOM_KEYS[name] ?? name }
  return widget => {
    widget.key(KEYS[name], key)
    widget.keyUp(KEYS[name], key)
  }
}

const POINTER = {
  move: () => {},
  menu: (widget, x, y) => widget.contextMenu(x, y),
  click: (widget, x, y) => {
    widget.button(0)
    widget.pointerDown(x, y)
    widget.pointerUp(x, y)
  }
}

function pointerStep (kind, at, step) {
  if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite)) throw new Error(`a snapshot's point is [x, y]: ${JSON.stringify(step)}`)
  return widget => {
    widget.pointerMove(...at)
    POINTER[kind](widget, ...at)
  }
}

// a step as what it does to the widget; thrown when it is none, so that nothing is drawn of a snapshot that cannot be
function stepOf (step) {
  if (isText(step)) return keyStep(step)
  if (!isObject(step)) throw new Error(`a snapshot's step is a key name or an object: ${JSON.stringify(step)}`)
  const kind = Object.keys(POINTER).find(name => Object.hasOwn(step, name))
  if (kind) return pointerStep(kind, step[kind], step)
  if (isText(step.type)) {
    return widget => { for (let i = 0; i < step.type.length; i++) widget.character(step.type.charCodeAt(i)) }
  }
  if (Object.hasOwn(step, 'select') && (step.select === null || isObject(step.select))) {
    return widget => { if (!widget.select(step.select)) throw new Error(widget.error()) }
  }
  throw new Error(`a snapshot's step is a key name, menu, move, click, type or select: ${JSON.stringify(step)}`)
}

// the area and the picture's pixels, checked
function sizeOf (width, height, scale) {
  if (![width, height, scale].every(isLength)) throw new Error("a snapshot's size and scale are positive")
  const pixels = [Math.floor(width * scale), Math.floor(height * scale)]
  if (!pixels.every(n => n > 0)) throw new Error('a snapshot is at least a pixel each way')
  return { width, height, scale, pixels }
}

/** What a snapshot is asked for, checked: thrown when it cannot be drawn. */
export function snapshotRequest ({ bundle, root, state = null, themes = [], width, height, scale = 1, steps = [] } = {}) {
  const document = isText(bundle) ? JSON.parse(bundle) : bundle
  if (!hasComponent(document, root)) throw new Error(`the bundle has no component ${isText(root) ? root : 'of that name'}`)
  const size = sizeOf(width, height, scale)
  const given = state === null ? {} : jsonObject(state)
  if (!given) throw new Error("a root's state is a JSON object")
  if (!Array.isArray(themes) || !themes.every(isText)) throw new Error('themes are a list of names')
  if (!Array.isArray(steps)) throw new Error("a snapshot's steps are a list")
  return { bundle: { ...document, root }, state: given, themes, ...size, steps: steps.map(stepOf) }
}

// --- the picture -------------------------------------------------------------------------------------------------------------

function dataAddress (bytes, type) {
  const view = new Uint8Array(bytes), CHUNK = 0x8000
  let text = ''
  for (let at = 0; at < view.length; at += CHUNK) text += String.fromCharCode(...view.subarray(at, at + CHUNK))
  return `data:${type};base64,${btoa(text)}`
}

const faceRule = ({ family, bytes, descriptors: { weight = '400', style = 'normal', stretch = 'normal' } = {} }) =>
  `@font-face { font-family: ${JSON.stringify(family)}; src: url(${dataAddress(bytes, 'font/ttf')}); font-weight: ${weight}; font-style: ${style}; font-stretch: ${stretch}; }`

// the faces the bundle names, read and ready to draw with; one that cannot be read is the fallback's
async function readFaces (core, bundle, assetBase) {
  const faces = await Promise.all(namedFaces(core, bundle, assetBase).map(async ({ family, address, descriptors }) => {
    try {
      const bytes = await faceFile(address)
      return { family, bytes, descriptors, face: await new FontFace(family, bytes, descriptors).load() }
    } catch (error) {
      console.warn(`ooidget: the face ${family}:`, error)
      return null
    }
  }))
  return faces.filter(Boolean)
}

// `draw`, at once, with `faces` in the page for just that long: the core's measuring finds them, and no window is drawn
// meanwhile. None is given to the core, which would keep it, the first of its family, for every widget after
function withFaces (core, faces, draw) {
  for (const { face } of faces) document.fonts.add(face)
  core.ports.clear?.()
  try {
    draw()
  } finally {
    for (const { face } of faces) document.fonts.delete(face)
    core.ports.clear?.()
  }
}

// the page cuts a filmstrip's frame out of its picture a little after it is written (render-svg.mjs)
async function framesCut (holder) {
  const waiting = () => [...holder.querySelectorAll('image[data-frames]')].some(image => image.getAttribute('href') === image.getAttribute('data-src'))
  for (const until = performance.now() + CUT_MS; waiting() && performance.now() < until;) await new Promise(resolve => setTimeout(resolve, 10))
}

// each image's address replaced by what is there; one that cannot be had draws nothing (host.md, Assets)
async function inlineImages (svg) {
  await Promise.all([...svg.querySelectorAll('image')].map(async image => {
    const address = image.getAttribute('href')
    if (!address || address.startsWith('data:') || address.startsWith('#')) return
    try {
      const response = await fetch(new URL(address, document.baseURI))
      if (!response.ok) throw new Error(String(response.status))
      image.setAttribute('href', dataAddress(await response.arrayBuffer(), response.headers.get('content-type') || 'image/png'))
    } catch {
      image.remove()
    }
  }))
}

// the SVG drawn by the browser as a picture of width x height pixels: the PNG's bytes
async function rasterise (svg, faces, [width, height]) {
  const picture = svg.cloneNode(true)
  picture.setAttribute('width', width)
  picture.setAttribute('height', height)
  await inlineImages(picture)
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = faces.map(faceRule).join('\n')
  picture.prepend(style)
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(picture))}`
  await image.decode()
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  canvas.getContext('2d').drawImage(image, 0, 0, width, height)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error(`no picture of ${width} x ${height} pixels could be made`)
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * The PNG of a request (snapshotRequest's). `host`: the core; `faces`, the application's ({ family, bytes });
 * `assetBase`; `prepare(widget)`, the environment a window would have; `quietly(work)`, which runs the calls into the
 * core so that nothing they copy reaches a clipboard.
 */
export async function drawSnapshot ({ core, faces, assetBase, prepare, quietly }, request) {
  const { bundle, state, themes, width, height, scale, pixels, steps } = request
  const named = await readFaces(core, bundle, assetBase)
  let carried = []
  // (in the page, out of sight: what the renderer finishes later it finds there)
  const holder = document.createElement('div')
  holder.setAttribute('aria-hidden', 'true')
  Object.assign(holder.style, { position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden' })
  const widget = core.widget(bundle, { fill: true })
  try {
    document.body.append(holder)
    const renderer = new SvgRenderer(holder)
    const frame = () => renderer.draw(widget.frame(width, height, { zoom: 0, device: scale }))
    // (a family the application or a window has already is theirs: a snapshot draws with it, and never replaces it)
    const theirs = [...faces, ...mountedFaces]
    const own = named.filter(({ family }) => !theirs.some(face => face.family === family))
    carried = [...theirs, ...own]
    quietly(() => withFaces(core, own, () => {
      widget.page({ assetBase })
      widget.drawsMenus(true)
      if (themes.length) widget.setThemes(themes)
      prepare(widget)
      if (Object.keys(state).length) widget.patch(state)
      // (the first frame lays out, the second draws what settled; each step goes to what is laid out, a frame after it)
      frame()
      frame()
      for (const step of steps) {
        step(widget)
        frame()
      }
    }))
    await framesCut(holder)
    return await rasterise(renderer.svg, carried, pixels)
  } finally {
    holder.remove()
    widget.destroy()
  }
}
