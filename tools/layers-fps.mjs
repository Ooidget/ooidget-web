// layers.js's frame times on a real GPU (headless Chrome: never throttled as a hidden page is) - the chess example's set, its
// pieces where a game starts, one dragged over the board; at rest and while it moves
//   node web/tools/layers-fps.mjs [<layers folder under ooidget-all>] [--size=1600x1000]   (CHROME=<chrome.exe>)
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DIR = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'website/examples/chess/layers'
const SIZE = (process.argv.find((a) => a.startsWith('--size=')) || '--size=1600x1000').slice(7)
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = http.createServer((q, r) => {
  const file = path.resolve(ROOT, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname))
  if (!file.startsWith(ROOT + path.sep)) { r.writeHead(403).end(); return }
  fs.readFile(file, (err, b) => { if (err) r.writeHead(404).end(); else { r.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream'); r.end(b) } })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'layers-fps-'))
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--enable-unsafe-webgpu', '--window-size=' + SIZE.replace('x', ','), '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
let socket
try {
  const ws = await new Promise((resolve, reject) => { const t = setTimeout(() => reject(Error('Chrome did not start')), 15000); chrome.on('error', reject); chrome.stderr.on('data', (b) => { const m = b.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]) } }) })
  socket = new WebSocket(ws); await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let id = 0; const pending = new Map()
  socket.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result) } }
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params, sessionId })) })
  const url = `http://127.0.0.1:${server.address().port}/web/tools/layers-fps.html?dir=/${DIR}${process.argv.includes('--no-live') ? '&live=0' : ''}${process.argv.includes('--detail') ? '&detail=/website/demo/chess/detail' : ''}`
  const { targetId } = await call('Target.createTarget', { url }); const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
  let result; const until = Date.now() + 120000
  while (Date.now() < until) {
    const r = await call('Runtime.evaluate', { expression: 'JSON.stringify(window.fpsResult)', returnByValue: true }, sessionId)
    if (r.result?.value && r.result.value !== 'null') { result = JSON.parse(r.result.value); break }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  console.log(JSON.stringify(result, null, 1))
  if (!result?.passed) process.exitCode = 1
} finally {
  socket?.close(); server.close()
  await new Promise((resolve) => { chrome.once('exit', resolve); chrome.kill() })
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
