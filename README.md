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
native runtimes, compiled to WebAssembly (`src/core/`, copied from it by `node tools/sync-core.mjs`). The page draws
what it says with the browser's own SVG and text, and procedural fields with WebGPU. Nothing is evaluated by the page:
a strict Content-Security-Policy needs only `script-src 'self' 'wasm-unsafe-eval'`.

## Tests

- `node tests/conformance.test.mjs`: the examples, the documentation's live examples, the site's demos and the
  specification's layout cases, each drawn by this runtime and by the JavaScript runtime it replaced (read from git),
  compared by state, slot boxes and pixels; `tests/conformance.known.json` lists what differs and why.
- `node --test tests/interface.test.mjs`: a component's interface - props, methods, its own tests.
