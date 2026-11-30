// The interface, on the core this package runs (src/core), headless: what a component describes of itself, state set against
// its props, methods called by the host, and the tests it carries. The same component and expectations the JS runtime was held to.
//   node --test tests/interface.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCore } from '../src/core/core.mjs'
import { callMethod, describe, runTests, schemaErrors, setChecked } from '../src/core/interface.mjs'

const core = await createCore({ moduleUrl: new URL('../src/core/ooidget-core.js', import.meta.url).href, measure: false })

const volume = {
  about: 'A volume knob.',
  widget: {
    size: [48, 48],
    state: { volume: 0.5, muted: false },
    behaviour: "({ wheel(s, n) { return { volume: Math.min(1, s.volume + n / 50), '$cmd': 'changed', '$args': s.volume + n / 50 } }, mute(s) { return { muted: true } } })"
  },
  interface: {
    props: {
      volume: { type: 'number', minimum: 0, maximum: 1, description: 'Output level, linear.' },
      muted: { type: 'boolean' }
    },
    events: { changed: { description: 'The volume moved.', params: { type: 'number' } } },
    methods: {
      reset: { description: 'Back to the default level.', source: 's => ({ volume: 0.5, muted: false })' },
      nudge: { params: { type: 'object', properties: { by: { type: 'number' } }, required: ['by'] }, source: '(s, a) => ({ volume: s.volume + a.by })' },
      mute: { description: "Silences it; the behaviour's own mute handler." }
    }
  },
  tests: [
    { name: 'the wheel raises it', steps: [{ wheel: [24, 24, 1], expect: { volume: 0.52 }, commands: [{ method: 'changed' }] }] },
    { name: 'reset', state: { volume: 0.9 }, steps: [{ call: ['reset'], expect: { volume: 0.5 } }] },
    { name: 'a wrong expectation', steps: [{ call: ['mute'], expect: { muted: false } }] }
  ]
}
const bundle = { components: { volume } }
const widget = () => { const w = core.widget({ ...bundle, root: 'volume' }); w.frame(48, 48, { zoom: 1, now: 16 }); return w }

test('describes itself', () => {
  const i = describe(bundle, 'volume')
  assert.equal(i.about, 'A volume knob.')
  assert.equal(i.props.volume.default, 0.5)
  assert.deepEqual(Object.keys(i.methods), ['reset', 'nudge', 'mute'])
  assert.equal(i.tests, 3)
  assert.equal(describe(bundle, 'nothing'), null)
})

test('set checks props', () => {
  const w = widget()
  assert.equal(setChecked(w, volume, { volume: 0.7 }), null)
  assert.equal(w.state().volume, 0.7)
  assert.equal(setChecked(w, volume, { volume: 2, muted: 'yes' }).length, 2)
  assert.equal(w.state().volume, 0.7)
  assert.ok(setChecked(w, volume, { colour: 'red' }))
  w.destroy()
})

// (as the core's SchemaCheck.h: the two hosts refuse the same)
test('set checks props: a false schema, keywords of the wrong shape, names every object has, no props', () => {
  const odd = { interface: { props: { never: false, any: true, o: { required: 'k', enum: 'x', properties: { never: false } } } } }
  const taken = []
  const set = (component, patch) => setChecked({ patch: given => taken.push(given) }, component, patch)
  assert.equal(set(odd, { never: 1 })?.length, 1)
  assert.equal(set(odd, { o: { never: 1 } })?.length, 1)
  assert.equal(set(odd, { toString: 1 })?.length, 1)
  assert.equal(set(odd, { constructor: 1 })?.length, 1)
  assert.equal(set(odd, { any: 1, o: { k: 1, valueOf: 2 } }), null)
  assert.equal(set({ interface: { props: null } }, { anything: 1 }), null)
  assert.equal(schemaErrors({ type: 'object', required: ['toString'] }, {}).length, 1)
  assert.equal(taken.length, 2)
})

test('host calls methods', () => {
  const w = widget()
  setChecked(w, volume, { volume: 0.9, muted: true })
  callMethod(w, volume, 'reset')
  assert.deepEqual(w.state(), { volume: 0.5, muted: false })
  callMethod(w, volume, 'nudge', { by: 0.25 })
  assert.equal(w.state().volume, 0.75)
  assert.throws(() => callMethod(w, volume, 'nudge', {}))
  callMethod(w, volume, 'mute')
  assert.equal(w.state().muted, true)
  assert.throws(() => callMethod(w, volume, 'explode'))
  w.destroy()
})

test('runs its own tests', () => {
  const r = runTests(core, bundle, 'volume')
  assert.equal(r.passed, 2, JSON.stringify(r))
  assert.deepEqual(r.failed.map(f => f.name), ['a wrong expectation'])
})

test('interaction (behaviour, the name it had, read too)', () => {
  const { behaviour, ...rest } = volume.widget
  const turn = { about: 'turned by the wheel', interaction: '(o) => ({ wheel(s, n) { return { volume: s.volume + n * o.by } } })' }
  const b = { components: { own: { ...volume, widget: { ...rest, interaction: behaviour } }, used: { ...volume, widget: { ...rest, interaction: { use: 'turn', by: 0.1 } } }, turn } }
  assert.equal(runTests(core, b, 'own').passed, 2)
  const r = runTests(core, { components: { used: { ...b.components.used, tests: [{ name: 'shared', steps: [{ wheel: [24, 24, 2], expect: { volume: 0.7 } }] }] }, turn } }, 'used')
  assert.equal(r.passed, 1, JSON.stringify(r))
})

test('schema subset', () => {
  const s = { type: 'array', items: { enum: ['a', 'b'] }, maxItems: 2 }
  assert.equal(schemaErrors(s, ['a', 'b']).length, 0)
  assert.equal(schemaErrors(s, ['a', 'c', 'b']).length, 2)
  assert.equal(schemaErrors({ type: 'integer' }, 2.5).length, 1)
  assert.equal(schemaErrors({ type: ['string', 'null'] }, null).length, 0)
})
