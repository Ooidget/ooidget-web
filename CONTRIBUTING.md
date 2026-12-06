# Contributing

Thanks for helping. This repository is the browser runtime of the Ooidget stack; the layout of the whole stack is in
[ARCHITECTURE.md](https://github.com/Ooidget/ooidget-spec/blob/main/ARCHITECTURE.md).

## Set up

Check the siblings out in one folder, side by side:

```sh
git clone https://github.com/Ooidget/ooidget-web
git clone https://github.com/Ooidget/ooidget-core   # the conformance runner and the sync check
git clone https://github.com/Ooidget/ooidget-spec   # the conformance suite
cd ooidget-web && npm install
```

Other locations: `OOIDGET_CORE`, `OOIDGET_SPEC`.

## Build and test

There is nothing to build. `npm test` runs the node tests; `npm run format:check` checks the documentation,
examples and configuration with Prettier (`npm run format` fixes them). `CHROME=<program> node --test
tests/app-page.test.mjs` adds the page tests in headless Chrome (skipped without `CHROME`).

## Generated and prebuilt files

- `src/core/` is copied, never edited: rebuild the core's WebAssembly (`node wasm/build.mjs` in ooidget-core), then
  `node tools/sync-core.mjs`. `node tools/sync-core.mjs --check` says whether the copy is in step. Update
  `src/core/SOURCE.json` with the core commit and toolchain when you do.
- `src/composite.wasm`, `src/fields.wasm`, `src/trace-shaders.js`, `src/layers.js`, `src/trace.js` and `src/qoi.js` are
  prebuilt; their generator is not public. Fix a bug in them directly if you must, and say so in the pull request.

## Style

- JavaScript in `src/`, `tests/` and `tools/` keeps its existing compact style (no semicolons, single quotes,
  `function name (args)`); match the file you edit. Prettier is applied to everything else.
- Limits for new code: cyclomatic complexity 15 and 150 lines per function (lizard). Do not raise a limit; split.
- Add a test with every behaviour change or bug fix.
- Commit messages: a short imperative first line saying what the change does.
- Do not commit personal data or paths from your machine.

## Pull requests

Describe what changed and why, list the checks you ran, and update the documentation and `CHANGELOG.md` when the
behaviour a user sees changes. Report security problems privately: see [SECURITY.md](SECURITY.md).
