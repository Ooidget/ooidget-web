// Complexity ratchet: functions in src/ over CCN 15 or 150 lines (lizard) may not grow, and no new one may appear.
//   node tools/lizard-ratchet.mjs           check against tools/lizard-baseline.json (exit 1 on a new or grown offender,
//                                           or on a baseline entry that is now within the limits: lower the baseline)
//   node tools/lizard-ratchet.mjs --write   rewrite the baseline from the current sources (after a split)
// src/core/ is a copy of ooidget-core's page modules (tools/sync-core.mjs): its entries go when the core splits them.
// Needs `lizard` (pip install lizard==1.26.1) on the path.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_CCN = 15
const MAX_LENGTH = 150
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const baselinePath = path.join(root, 'tools', 'lizard-baseline.json')

// every function of src/ as lizard reports it (CSV: nloc, ccn, tokens, params, length, "id", "file", "name", "long name", start, end)
function measure () {
  const csv = execFileSync('lizard', ['-l', 'javascript', '--csv', 'src'], { cwd: root, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'inherit'] })
  const rows = csv.split('\n').filter(Boolean).map(line => [...line.matchAll(/"([^"]*)"|([^,]+)/g)].map(m => m[1] ?? m[2]))
  const offenders = {}
  for (const [, ccn, , , length, , file, name] of rows) {
    if (Number(ccn) > MAX_CCN || Number(length) > MAX_LENGTH) offenders[`${file}::${name}`] = { ccn: Number(ccn), length: Number(length) }
  }
  return Object.fromEntries(Object.entries(offenders).sort(([a], [b]) => a.localeCompare(b)))
}

const now = measure()
if (process.argv.includes('--write')) {
  fs.writeFileSync(baselinePath, JSON.stringify({ maxCcn: MAX_CCN, maxLength: MAX_LENGTH, offenders: now }, null, 2) + '\n')
  console.log(`wrote ${Object.keys(now).length} offenders`)
  process.exit(0)
}
const { offenders: base } = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
const problems = []
for (const [key, m] of Object.entries(now)) {
  const b = base[key]
  if (!b) problems.push(`new offender ${key} (ccn ${m.ccn}, length ${m.length}): split it`)
  else if (m.ccn > b.ccn || m.length > b.length) problems.push(`${key} grew: ccn ${b.ccn} -> ${m.ccn}, length ${b.length} -> ${m.length}`)
}
for (const key of Object.keys(base)) if (!now[key]) problems.push(`${key} is within the limits now: run with --write to lower the baseline`)
for (const p of problems) console.error(p)
console.log(`${Object.keys(now).length} offenders, ${problems.length} problems`)
process.exit(problems.length ? 1 : 0)
