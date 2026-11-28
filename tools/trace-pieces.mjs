// Runs trace-pieces.html in headless Chrome on the high-performance GPU; prints its timings, writes its pictures to the rt folder
//   node web/tools/trace-pieces.mjs <rt folder under ooidget-all> [extra query]
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import os from 'node:os'
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), RT = process.argv[2], EXTRA = process.argv[3] || ''
const DIR = 'website/examples/chess/layers', CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = http.createServer((q, r) => { const f = path.resolve(ROOT, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname)); fs.readFile(f, (e, b) => { if (e) r.writeHead(404).end(); else { r.setHeader('Content-Type', mime[path.extname(f)] || 'application/octet-stream'); r.end(b) } }) })
await new Promise((res) => server.listen(0, '127.0.0.1', res))
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-pieces-'))
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--enable-unsafe-webgpu', '--force_high_performance_gpu', '--window-size=1600,900', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
let socket
try {
  const ws = await new Promise((res, rej) => { const t = setTimeout(() => rej(Error('no Chrome')), 15000); chrome.stderr.on('data', (b) => { const m = b.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); res(m[1]) } }) })
  socket = new WebSocket(ws); await new Promise((res, rej) => { socket.onopen = res; socket.onerror = rej })
  let id = 0; const pending = new Map(); socket.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(Error(m.error.message)) : p.res(m.result) } }
  const call = (method, params = {}, sessionId) => new Promise((res, rej) => { const n = ++id; pending.set(n, { res, rej }); socket.send(JSON.stringify({ id: n, method, params, sessionId })) })
  const url = `http://127.0.0.1:${server.address().port}/web/tools/trace-pieces.html?rt=/${RT}&dir=/${DIR}${EXTRA}`
  const { targetId } = await call('Target.createTarget', { url }); const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
  let out; const until = Date.now() + 240000
  while (Date.now() < until) { const r = await call('Runtime.evaluate', { expression: 'JSON.stringify(window.rtResult)', returnByValue: true }, sessionId); if (r.result?.value && r.result.value !== 'null') { out = JSON.parse(r.result.value); break } await new Promise((res) => setTimeout(res, 500)) }
  if (!out) throw Error('the page did not finish')
  for (const k of ['moving', 'at250', 'at1000', 'settled']) if (out[k]) { fs.writeFileSync(path.join(ROOT, RT, k + '.png'), Buffer.from(out[k], 'base64')); delete out[k] }
  console.log(JSON.stringify(out, null, 1)); if (!out.passed) process.exitCode = 1
} finally { socket?.close(); server.close(); await new Promise((res) => { chrome.once('exit', res); chrome.kill() }); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) }
