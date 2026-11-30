// The application host's JSON values: what crosses between the application and a window is copied, and compared by what it
// says (the core keeps an object's members in its own order).
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export const jsonCopy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
export const isText = value => typeof value === 'string'
// a width or a height
export const isLength = value => Number.isFinite(value) && value > 0

// a component of the bundle's own: not a name every object answers to, such as "__proto__"
export const hasComponent = (bundle, name) => isText(name) && isObject(bundle?.components) && Object.hasOwn(bundle.components, name) && isObject(bundle.components[name])

// a JSON object's copy; null when the value is none, or cannot be written (a cycle, a BigInt)
export function jsonObject (value) {
  try {
    const copy = jsonCopy(value)
    return isObject(copy) ? copy : null
  } catch {
    return null
  }
}

export function sameJson (a, b) {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
}

// the root's members the application has not been told of: those that differ from what it last saw, one that is gone as
// null; a child's own state (a name beginning with '#') is not the application's
export function changedMembers (now, seen) {
  const patch = {}
  for (const key of new Set([...Object.keys(seen), ...Object.keys(now)])) {
    if (key.startsWith('#') || (Object.hasOwn(now, key) && Object.hasOwn(seen, key) && sameJson(now[key], seen[key]))) continue
    patch[key] = Object.hasOwn(now, key) ? now[key] : null
  }
  return patch
}
