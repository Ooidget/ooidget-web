// layers.js's live shadows (the offline renderer's Shadows pass, WGSL) against the offline renderer's C++ reference on the same inputs - a set baked with
// tools/chess/web_layers.py --live; pieces placed, moved and lifted, what each receiver keeps read back after each.
//   node --test web/tools/layers-live.test.mjs   [LIVE_LAYERS=<folder under ooidget-all>; CHROME=<chrome.exe>]
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')   // (ooidget-all: the page, web/src and the bake)
const DIR = process.env.LIVE_LAYERS || 'website/examples/chess/layers'
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

test('live shadows: the GPU keeps what the offline renderer\'s C++ keeps, as pieces move', { skip: !fs.existsSync(path.join(ROOT, DIR, 'board.oosh')) && `no live bake in ${DIR}` }, async () => {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
  const server = http.createServer((q, r) => {
    const file = path.resolve(ROOT, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname))
    if (!file.startsWith(ROOT + path.sep)) { r.writeHead(403).end(); return }
    fs.readFile(file, (err, b) => { if (err) r.writeHead(404).end(); else { r.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream'); r.end(b) } })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'layers-live-'))
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--enable-unsafe-webgpu', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let socket
  try {
    const ws = await new Promise((resolve, reject) => { const t = setTimeout(() => reject(Error('Chrome did not start')), 15000); chrome.on('error', reject); chrome.stderr.on('data', (b) => { const m = b.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]) } }) })
    socket = new WebSocket(ws); await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
    let id = 0; const pending = new Map()
    socket.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result) } }
    const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params, sessionId })) })
    const url = `http://127.0.0.1:${server.address().port}/web/tools/layers-live.html?dir=/${DIR}`
    const { targetId } = await call('Target.createTarget', { url }); const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
    let result; const until = Date.now() + 120000
    while (Date.now() < until) {
      const r = await call('Runtime.evaluate', { expression: 'JSON.stringify(window.liveResult)', returnByValue: true }, sessionId)
      if (r.result?.value && r.result.value !== 'null') { result = JSON.parse(r.result.value); break }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    assert.ok(result, 'the page did not finish')
    console.log(JSON.stringify(result))
    assert.ok(result.passed, result.error || JSON.stringify(result.report))
  } finally {
    socket?.close(); server.close()
    await new Promise((resolve) => { chrome.once('exit', resolve); chrome.kill() })   // (its profile held until it has gone)
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})
