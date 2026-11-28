// A widget turned for a long time holds no more than one frame's outlines: the core's heap stays flat however many values
// its path expressions have drawn. (The JS runtime's outlines shared between a node's layers once kept every one ever
// drawn - a knob turned continuously grew its heap and slowed with it; the core on wasm is held to the same bound.)
//
//   node tools/memo-bounded.test.mjs

import assert from 'node:assert/strict'
import { createCore } from '../src/core/core.mjs'

const core = await createCore({ moduleUrl: new URL('../src/core/ooidget-core.js', import.meta.url).href, measure: false })

// a dial whose arc and pointer are path expressions of its value, its rim an edge formula of it: every value a new outline
const dial = {
  widget: {
    size: [100, 100],
    state: { v: 0 },
    layers: [
      { shape: 'ellipse', box: [10, 10, 80, 80], edge: 'Math.sin(a * 12 + s.v * 6) * 1.5', edgeSamples: 64, effects: [{ type: 'fill', color: '#333333' }] },
      { shape: 'path', pathExpr: "'M50 50L' + (50 + 40 * Math.cos(s.v * 6)).toFixed(3) + ' ' + (50 + 40 * Math.sin(s.v * 6)).toFixed(3) + 'L52 52Z'", effects: [{ type: 'fill', color: '#ffffff' }, { type: 'dropShadow', blur: 2, distance: 1, color: '#000000', opacity: 0.5 }] },
      { shape: 'path', pathExpr: "'M10 50L' + (10 + 80 * s.v).toFixed(3) + ' 50L' + (10 + 80 * s.v).toFixed(3) + ' 54L10 54Z'", effects: [{ type: 'fill', color: '#2c7bff' }] }
    ]
  }
}

const w = core.widget({ components: { dial }, root: 'dial' })
let now = 16
const turn = (from, n) => { for (let i = from; i < from + n; i++) { w.patch({ v: (i % 400) / 400 + 1e-4 * Math.floor(i / 400) }); w.frame(100, 100, { zoom: 1, now: now += 16 }) } }

turn(0, 200)
const early = core.heap()
turn(200, 2000)
const late = core.heap()
assert.ok(Math.abs(w.state().v - (2199 % 400) / 400 - 5e-4) < 1e-9, 'the dial was turned')
w.destroy()
assert.ok(late <= early, `heap flat over 2000 values: ${early} bytes after 200, ${late} after 2200`)
console.log(`ok memo-bounded: heap ${early} bytes after 200 values, ${late} after 2200`)
