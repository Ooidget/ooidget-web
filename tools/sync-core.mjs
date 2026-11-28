// The core this package runs, copied in: ooidget-core's page modules and its wasm build, into src/core/.
//   node tools/sync-core.mjs [--check]      (--check: say what differs, exit 1 if anything does; copy nothing)
// OOIDGET_CORE: the core's checkout (../ooidget-core); OOIDGET_WASM_BUILD: its wasm build (../build-core-wasm).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const web = path.dirname(path.dirname(fileURLToPath(import.meta.url))), dev = path.dirname(web)
const CORE = path.resolve(process.env.OOIDGET_CORE || path.join(dev, 'ooidget-core'))
const BUILD = path.resolve(process.env.OOIDGET_WASM_BUILD || path.join(dev, 'build-core-wasm'))
const into = path.join(web, 'src', 'core')
export const coreFiles = {
  'core.mjs': path.join(CORE, 'wasm', 'core.mjs'),
  'render-svg.mjs': path.join(CORE, 'wasm', 'render-svg.mjs'),
  'interface.mjs': path.join(CORE, 'wasm', 'interface.mjs'),
  'plugins.mjs': path.join(CORE, 'wasm', 'plugins.mjs'),
  'safe-markup.mjs': path.join(CORE, 'wasm', 'safe-markup.mjs'),
  'ooidget-core.js': path.join(BUILD, 'os-lto', 'ooidget-core.js'),
  'ooidget-core.wasm': path.join(BUILD, 'os-lto', 'ooidget-core.wasm')
}
// the files of src/core/ that differ from their sources, by name (text by its content: a checkout's line endings are not a difference)
const content = file => { const b = fs.readFileSync(file); return file.endsWith('.wasm') ? b : Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n')) }
export function stale () {
  return Object.entries(coreFiles).filter(([name, src]) => { const to = path.join(into, name); return !fs.existsSync(to) || !content(to).equals(content(src)) }).map(([name]) => name)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const off = stale()
  if (process.argv.includes('--check')) { console.log(off.length ? `src/core/ differs from the core: ${off.join(', ')}` : 'src/core/ is the core\'s'); process.exit(off.length ? 1 : 0) }
  fs.mkdirSync(into, { recursive: true })
  for (const name of off) fs.copyFileSync(coreFiles[name], path.join(into, name))
  console.log(off.length ? `copied ${off.join(', ')}` : 'nothing to copy')
}
