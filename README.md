# @ooidget/web

The Ooidget web runtime: Ooidget components ([the specification](https://ooidget.org/spec)) drawn as SVG in the
browser, from plain JavaScript modules, with nothing to build. Licence: MIT
([LICENSE](LICENSE); third-party: [THIRD-PARTY.md](THIRD-PARTY.md)).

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

While a field of a mounted widget is edited, the page's focus is not on the widget's SVG but on a hidden text input
the widget keeps beside it in the element, so that input methods and dead keys compose (the composition shows at the
caret, kept inside the element; what is committed is typed once). So during an edit `document.activeElement` is that
input (a shadow root's, in one), keys arrive there - a `keydown` listener on the SVG hears none; listen on the element -,
and a screen reader is given the input, named as the edited part, rather than the part in the drawing.

An image's name is the bundle's asset of that name (its `assets`), else `assetBase` followed by the name.

A component's code module travels in its bundle: its `module` (the source of its `name.js`), or the bundle's
`modules: { name: source }`.

## An application

`@ooidget/web/app` is the web's [application host](https://ooidget.org/spec/app-host): an application written to that
interface shows its screens in a page. A window shows one root component of a bundle, in an element of the page, or
headless, with no DOM at all (node, tests).

```js
import { createApplication } from "@ooidget/web/app";
const app = await createApplication(); // { core, uiFont, clipboard, matchMedia, assetBase }, all optional
const window = app.open({ element: document.getElementById("main"), title: "Notes", width: 640, height: 480, bundle, root: "notes" });
if (!window) throw new Error(app.lastError);
window.onCommand((method, params, from) => method === "open" && window.setRoot("note", { id: params.id }));
window.onChange((patch) => console.log("typed", patch));
window.setState({ title: "Today" });
```

- **No operation throws**: one that fails does nothing, answers `false` (or `null`) and says why in `app.lastError`.
- One application a core: `createApplication` answers `null` for a core that has one, until it is freed.
- The application: `open`, `openHeadless`, `run`, `quit`, `post`, `free`; `after`, `every`, `cancel`; `copyText`,
  `readText`; `openFiles`, `saveFile`; `addModules`, `call`; `snapshot`; `addFont(family, bytesOrAddress)`, `textWidth`;
  `environment`, `overrideEnvironment`, `onEnvironment`.
- A window: `setTitle`, `size`, `minimumSize`, `resize`, `draw`, `close`; `root`, `setRoot`, `setThemes`; `state`,
  `setState` (checked against the root's props), `call`; `selection`, `select`; `textWidth`, `paragraphHeight`;
  `onCommand`, `onChange`, `onResize`, `onRoot`, `onFileHover`, `onFileDrop`, `onClose`. Headless windows take input
  through `pointerDown`, `keyDown`, `type` and the rest ([`src/app.d.ts`](src/app.d.ts)).
- A shown window's element starts `width` by `height` and is no smaller than its root's `minSize`; size it with
  `resize` or by the page's own rules. `window.close` closes it; a page cannot minimise or maximise it, so those
  commands do nothing.
- An edit under way goes on through a change of themes, and through a face added (`addFont`). Timer delays are 0 to
  2147483647 ms.
- Call `app.free()` when done with the application: it closes the windows, runs the posted work no loop ran, opens
  nothing more and gives the core its clipboard back.
- Not there: minimise and maximise, an application's name, `env.resizing`, and a way to give a field's menu choice
  back (`input.menu` reaches the application). Copying where there is no page clipboard (node) needs the `clipboard`
  option.

### Files

A page has no paths. A chosen or dropped file is `{ name, folder: false, bytes() }`, one chosen to save to has
`write(bytes)` too, and a folder is `{ name, folder: true, files() }`: the files in it, its folders' too, each named by
its path within it (`"sub/a.txt"`).

```js
const [file] = (await app.openFiles({ filters: [{ label: "Text", extensions: ["txt", "md"] }] })) ?? [];
if (file) console.log(file.name, await file.bytes());
const [target] = (await app.saveFile({ suggestedName: "notes.txt" })) ?? [];
await target?.write(new TextEncoder().encode("..."));
window.onFileDrop((files) => console.log(files.map((f) => f.name)));
```

- Both answer a promise: of the files, of `[]` when cancelled, of `null` when there can be no dialog (the reason in
  `app.lastError`). Ask from a person's input (a command it sent is soon enough). A page's dialog takes no title, and
  belongs to the page whatever `window` is given.
- Where the browser has the File System Access API (Chromium), its pickers are used. Else a file input: its cancel is
  known only where the browser sends the input's `cancel` event (elsewhere the promise stays unanswered until another
  dialog is asked, or the application is freed, which answer `[]`); it shows one list of extensions, not the filters'
  labels; and an empty folder chosen answers `[]`, as a cancel does.
- Without a save picker, `saveFile` answers at once, cancelled or not: `write` downloads the bytes under the suggested
  name, wherever the browser puts downloads; whether it was saved, and where, cannot be told, and `bytes()` answers
  `null`.
- One folder is chosen at a time. A drop is taken only by a window with `onFileDrop`; files dropped on a window are
  never opened by the browser in place of the page.

### Modules, images and snapshots

- `app.addModules(bundle)` and `app.call(module, fn, argument)` run the bundle's code modules in the core's own QuickJS,
  apart from the components', as the native host does: JSON in and out, 512 MB and 30 s a call. `call` answers the
  result, or `undefined` when it cannot be done. It runs on the page's thread, which waits for it, and the memory a
  large call took stays the core's (WebAssembly memory does not shrink).
- An image's name is the bundle's asset of that name (its `assets`, `data:` addresses), else `assetBase` followed by
  the name (without one, the page's own address). There is no image root.
- `app.snapshot({ bundle, root, state, themes, width, height, scale, steps })` draws offscreen in the page and answers
  a PNG's bytes, or `null` (always without a page, in node). A face the bundle names is in the page only while the
  snapshot is laid out; a family the application or a window already has is drawn with theirs. Images the page cannot fetch (another origin without
  CORS) are left out, as is a procedural field whose picture is not made yet; slots and fonts the system lacks look as
  they do in a window.
- A bundle's assets and snapshots need `img-src data:` and `connect-src data:` where the page has a
  Content-Security-Policy.

### Text input

While a field is edited the page's focus is in a hidden input in the window, as for a mounted widget (above). A change
of root under way commits what is composed with the rest of the edit; a change of themes leaves it composing.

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
- `CHROME=<program> node --test tests/app-page.test.mjs`: shown windows in headless Chrome - input and composition,
  images, snapshots, file dialogs (the pickers stood in for; a file input and a download), drops -, with the page-test
  helpers of `../ooidget-core`; skipped without `CHROME`. `OOIDGET_APP_SHOTS=<folder>` keeps its pictures.
