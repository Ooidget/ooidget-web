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

## An application

`@ooidget/web/app` is the web's [application host](https://ooidget.org/spec/app-host): an application written to that
interface shows its screens in a page. A window shows one root component of a bundle, in an element of the page, or
headless, with no DOM at all (node, tests).

```js
import { createApplication } from "@ooidget/web/app";
const app = await createApplication(); // { core, uiFont, clipboard, matchMedia }, all optional
const window = app.open({ element: document.getElementById("main"), title: "Notes", width: 640, height: 480, bundle, root: "notes" });
if (!window) throw new Error(app.lastError);
window.onCommand((method, params, from) => method === "open" && window.setRoot("note", { id: params.id }));
window.onChange((patch) => console.log("typed", patch));
window.setState({ title: "Today" });
```

- **No operation throws**: one that fails does nothing, answers `false` (or `null`) and says why in `app.lastError`.
- One application a core: `createApplication` answers `null` for a core that has one, until it is freed.
- The application: `open`, `openHeadless`, `run`, `quit`, `post`, `free`; `after`, `every`, `cancel`; `copyText`,
  `readText`; `addFont(family, bytesOrAddress)`, `textWidth`; `environment`, `overrideEnvironment`, `onEnvironment`.
- A window: `setTitle`, `size`, `minimumSize`, `resize`, `draw`, `close`; `root`, `setRoot`, `setThemes`; `state`,
  `setState` (checked against the root's props), `call`; `selection`, `select`; `onCommand`, `onChange`, `onResize`,
  `onRoot`, `onClose`. Headless windows take input through `pointerDown`, `keyDown`, `type` and the rest
  ([`src/app.d.ts`](src/app.d.ts)).
- A shown window's element starts `width` by `height` and is no smaller than its root's `minSize`; size it with
  `resize` or by the page's own rules. `window.close` closes it; a page cannot minimise or maximise it, so those
  commands do nothing.
- A change of themes commits an edit under way. Timer delays are 0 to 2147483647 ms.
- Call `app.free()` when done with the application: it closes the windows, runs the posted work no loop ran, opens
  nothing more and gives the core its clipboard back.
- Not there yet: file dialogs and drop, module calls, an image root, snapshots, input method composition, paragraph
  height, and a way to give a field's menu choice back (`input.menu` reaches the application). Copying where there is
  no page clipboard (node) needs the `clipboard` option.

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
- `node --test tests/app.test.mjs tests/app-cases.test.mjs`: the application host, headless; the second runs the
  specification's shared cases (`../ooidget-spec/conformance/app`) through `tests/app-drive.mjs`.
- `CHROME=<program> node --test tests/app-page.test.mjs`: a shown window in headless Chrome, with the page-test
  helpers of `../ooidget-core`; skipped without `CHROME`.
