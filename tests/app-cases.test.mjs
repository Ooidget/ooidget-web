// The specification's application host cases (ooidget-spec/conformance/app) on the web host, headless.
//   node --test tests/app-cases.test.mjs          OOIDGET_SPEC: the spec's checkout (../ooidget-spec)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { drive } from './app-drive.mjs'

const web = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const spec = path.resolve(process.env.OOIDGET_SPEC || path.join(web, '..', 'ooidget-spec'))
const { cases, runCase } = await import(pathToFileURL(path.join(spec, 'conformance', 'app', 'run.mjs')))

for (const c of cases) {
  test(`app host: ${c.name}`, async t => {
    const { failures, deviation } = await runCase('web', c, drive)
    if (deviation) t.diagnostic(`web deviates: ${deviation}`)
    assert.deepEqual(failures, [])
  })
}
