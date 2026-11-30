// The web application host in a shown window, in headless Chrome: what only a page has. Runs with the core checkout's
// page-test helpers, and is skipped without a Chrome to run (CHROME: its program).
//   CHROME=... node --test tests/app-page.test.mjs          OOIDGET_CORE: the core's checkout (../ooidget-core)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CORE } from '../tools/sync-core.mjs'

const web = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const skip = !process.env.CHROME && 'no Chrome: set CHROME to its program'

test('a shown window, under a strict policy: it takes a click and typed text, and its minimum follows its root and themes', { skip, timeout: 60000 }, async () => {
  const { serve, startChrome } = await import(pathToFileURL(path.join(CORE, 'wasm', 'tests', 'helpers.mjs')))
  const site = await serve({ '/web/': web }), chrome = await startChrome(['--disable-extensions'])
  try {
    await chrome.open(`${site.url}/web/tests/app-page.html`)
    const minimum = () => chrome.evaluate("(() => { const s = document.querySelector('#host > div').style; return [s.minWidth, s.minHeight] })()")
    assert.deepEqual(await minimum(), ['200px', '100px'])
    const [left, top] = await chrome.evaluate("(() => { const r = document.querySelector('#host svg').getBoundingClientRect(); return [r.left, r.top] })()")
    const mouse = type => chrome.send('Input.dispatchMouseEvent', { type, x: left + 200, y: top + 34, button: 'left', clickCount: 1 })
    await mouse('mousePressed')
    await mouse('mouseReleased')
    for (const text of ' Lovelace') await chrome.send('Input.dispatchKeyEvent', { type: 'keyDown', key: text, text })
    await chrome.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.equal(await chrome.evaluate('shown.editing'), true)
    if (process.env.OOIDGET_APP_SHOT) {
      const { result } = await chrome.send('Page.captureScreenshot', { format: 'png', clip: { x: left, y: top, width: 240, height: 70, scale: 4 } })
      fs.writeFileSync(process.env.OOIDGET_APP_SHOT, Buffer.from(result.data, 'base64'))
    }
    assert.equal(await chrome.evaluate("shown.setThemes(['Size/large'])"), true)
    assert.deepEqual(await minimum(), ['320px', '100px'])
    // (the change of themes committed the edit; the root left has told it)
    assert.deepEqual(await chrome.evaluate('told'), [['named', 'page'], [{ name: 'Ada Lovelace' }, 'page']])
    assert.equal(await chrome.evaluate("shown.setRoot('bare')"), true)
    assert.deepEqual(await minimum(), ['', ''])
    assert.deepEqual(await chrome.evaluate('violations'), [])
    assert.deepEqual(chrome.logs, [])
  } finally {
    await chrome.close()
    await site.close()
  }
})
