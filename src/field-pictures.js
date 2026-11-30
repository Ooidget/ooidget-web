// The page's procedural fields (effects.md, Field), as createCore's `field` port takes them: a picture made the first
// time a field and a size are asked for - '' until it lands, then its PNG's address. One cache a page, whichever core
// asks: each that asked while it was being made is told when it lands.

/** The port over `render(field, w, h, density)`, which promises a picture's address, or nothing when it can make none. */
export function createFieldPictures (render) {
  const pictures = new Map()   // (each an address, or the set of those waiting for it)
  return function fieldPicture (f, w, h, density, landed) {
    const key = `${JSON.stringify(f)}|${w}x${h}`, have = pictures.get(key)
    if (typeof have === 'string') return have
    if (have) {
      have.add(landed)
      return ''
    }
    const waiting = new Set([landed])
    pictures.set(key, waiting)
    render(f, w, h, density).then(address => {
      if (!address) return   // (none to be had: the field stays undrawn, as the specification has it)
      pictures.set(key, address)
      for (const tell of waiting) tell()
    }).catch(err => console.warn('field:', err))
    return ''
  }
}

// the GPU's (fields.js, WebGPU): none without it
let fields = null
async function gpuPicture (f, w, h, density) {
  fields ??= import('./fields.js').then(m => m.createFields()).catch(err => { console.warn('fields:', err); return null })
  const img = await (await fields)?.render(f, w, h, { x0: 0.5 / density, y0: 0.5 / density, step: 1 / density, z0: 0 })
  if (!img || img.error) {
    if (img?.error) console.warn('field:', img.error)
    return null
  }
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  c.getContext('2d').putImageData(img, 0, 0)
  return c.toDataURL()
}

export const fieldPicture = createFieldPictures(gpuPicture)
