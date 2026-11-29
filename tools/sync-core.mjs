// The core this package runs, copied in: ooidget-core's page modules and its wasm build, into src/core/.
//   node tools/sync-core.mjs [--check]      (--check: say how src/core/ is out of step with the core's checkout, exit 1 if it
//                                            is; no build needed, nothing copied)
// OOIDGET_CORE: the core's checkout (../ooidget-core); OOIDGET_WASM_BUILD: its wasm build (../build-core-wasm).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const web = path.dirname(path.dirname(fileURLToPath(import.meta.url))), dev = path.dirname(web)
export const CORE = path.resolve(process.env.OOIDGET_CORE || path.join(dev, 'ooidget-core'))
const BUILD = path.join(path.resolve(process.env.OOIDGET_WASM_BUILD || path.join(dev, 'build-core-wasm')), 'os-lto')
const into = path.join(web, 'src', 'core')
const { drift, hashOf } = await import(pathToFileURL(path.join(CORE, 'wasm', 'sources.mjs')))

const modules = ['core.mjs', 'render-svg.mjs', 'interface.mjs', 'plugins.mjs', 'safe-markup.mjs']
const built = ['ooidget-core.js', 'ooidget-core.wasm', 'ooidget-core.sources.json']   // (the build, and what it was made from)
const record = 'ooidget-core.sources.json'
const sources = new Map([...modules.map(name => [name, path.join(CORE, 'wasm', name)]), ...built.map(name => [name, path.join(BUILD, name)])])
const differs = (name, from) => !fs.existsSync(path.join(into, name)) || hashOf(path.join(into, name)) !== hashOf(from)

// how src/core/ is out of step with the core's checkout, a line each: a page module that differs, a build made from other
// sources, or a build's file that is not the one recorded
export function outOfStep () {
  return [
    ...modules.filter(name => differs(name, sources.get(name))).map(name => `${name} differs from the core's`),
    ...drift(path.join(into, record), CORE)
  ]
}

function copy () {
  const behind = drift(path.join(BUILD, record), CORE)
  if (behind.length) throw new Error(`the build at ${BUILD} is not of this checkout (node wasm/build.mjs, in the core):\n  ${behind.join('\n  ')}`)
  const off = [...sources].filter(([name, from]) => differs(name, from))
  fs.mkdirSync(into, { recursive: true })
  for (const [name, from] of off) fs.copyFileSync(from, path.join(into, name))
  console.log(off.length ? `copied ${off.map(([name]) => name).join(', ')}` : 'nothing to copy')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.some(a => a !== '--check')) throw new Error('usage: node tools/sync-core.mjs [--check]')
  if (!args.length) copy()
  else {
    const off = outOfStep()
    console.log(off.length ? `src/core/ is out of step with the core:\n  ${off.join('\n  ')}` : 'src/core/ is in step with the core')
    process.exitCode = off.length ? 1 : 0
  }
}
