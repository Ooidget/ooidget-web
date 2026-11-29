# @ooidget/web

The Ooidget web runtime: Ooidget components ([the specification](https://ooidget.org/spec)) drawn as SVG in the
browser, from plain JavaScript modules, with nothing to build. Licence: AGPL-3.0 or the Ooidget Commercial Licence
([LICENSE.md](LICENSE.md)).

```js
import { mountWidget } from "@ooidget/web";
const bundle = await (await fetch("./knob.json")).json();
const w = mountWidget(document.getElementById("knob"), bundle, "knob", { scale: 2, onChange: (s) => console.log(s) });
w.setState({ volume: 0.5 });
```

Options: `state`, `scale`, `fit`, `onChange(state)`, `onCommand({ method, params, from })`, `onMenu`, `tokens`, `themes`,
and the host hooks `drawSlot(name, box)`, `primitives`, `drawUse`, `fontBase`, `assetBase`. The handle: `state`,
`setState`, `set`, `call`, `forceState`, `slots`, `stats`, `profile`, `editCommand`, `menuClosed`, `editing`, `takes`,
`setTokens`, `setThemes`, `destroy`. Also exported: `resolveTokens`, `applyTokens`, `tokenMarkup`, `describe`,
`schemaErrors`, `runTests`, and `<oo-widget>` from `@ooidget/web/element`.

A component's code module travels in its bundle: its `module` (the source of its `name.js`), or the bundle's
`modules: { name: source }`.

## One runtime

Documents, state, expressions, layout, input, interactions and motion are the Ooidget core's - the same C++ as the
native runtimes, compiled to WebAssembly (`src/core/`, copied from its checkout and wasm build by `node
tools/sync-core.mjs`; `--check` says whether the copy is still in step with the checkout, from the record of what was
built, with no build needed). The page draws what it says with the browser's own SVG and text, and procedural fields
with WebGPU. Nothing is evaluated by the page: a strict Content-Security-Policy needs only `script-src 'self'
'wasm-unsafe-eval'`.

## Tests

- `node --test tests/conformance.test.mjs`: the specification's conformance suite (`../ooidget-spec/conformance`,
  `OOIDGET_SPEC`) on `src/core/`, run by the core's runner (`wasm/tests/scenes.mjs` in `../ooidget-core`,
  `OOIDGET_CORE`): the cases the page's API can ask and answer (scenes, draw lists, tokens, flex layouts); the rest
  are the core's own, run natively and as WebAssembly. It also fails when `src/core/` is out of step with the core.
- `node --test tests/interface.test.mjs`: a component's interface - props, methods, its own tests.
