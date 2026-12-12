// The specification's conformance suite on the core this package runs (src/core), headless, and that core in step with the
// core's checkout. The cases are run through core.mjs as the core's own wasm tests run them (wasm/tests/scenes.mjs): those the
// page's API can ask and answer. The rest are the core's own to be held to, natively and as wasm.
//   node --test tests/conformance.test.mjs
// OOIDGET_CORE: the core's checkout (../ooidget-core); OOIDGET_SPEC: the spec's (../ooidget-spec).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createCore } from '../src/core/core.mjs'
import { CORE, outOfStep } from '../tools/sync-core.mjs'

const web = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const suite = path.join(path.resolve(process.env.OOIDGET_SPEC || path.join(web, '..', 'ooidget-spec')), 'conformance', 'tests')
const { runCase } = await import(pathToFileURL(path.join(CORE, 'wasm', 'tests', 'scenes.mjs')))
const api = await createCore({ moduleUrl: new URL('../src/core/ooidget-core.js', import.meta.url).href, measure: false })

// The page cannot inspect the open context menu or state inside a synchronous command callback.
const coreOnly = new Set(['arrange', 'expr', 'extensions', 'fit', 'frame', 'motion', 'paragraph', 'presence', 'value'])
const untold = c => coreOnly.has(c.kind) || (c.kind === 'scene' && c.steps.some(s => Object.hasOwn(s, 'menu') || Object.hasOwn(s, 'commandStates')))

test('src/core is in step with the core', () => assert.deepEqual(outOfStep(), []))

for (const file of fs.readdirSync(suite).sort()) {
  const { cases } = JSON.parse(fs.readFileSync(path.join(suite, file), 'utf8'))
  test(`conformance: ${file}`, t => {
    const failed = []
    let passed = 0
    for (const c of cases) {
      const error = runCase(api, c)
      if (error === '') passed++
      else if (error !== null) failed.push(`${c.name}: ${error}`)
      else if (!untold(c)) failed.push(`${c.name}: not run, kind ${c.kind}`)
    }
    t.diagnostic(`${passed} passed, ${failed.length} failed, ${cases.length - passed - failed.length} not supported, of ${cases.length}`)
    assert.deepEqual(failed, [])
  })
}
