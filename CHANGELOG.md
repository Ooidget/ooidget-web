# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Rebuilt `src/core/ooidget-core.wasm` from ooidget-core `c2c41fc` with Emscripten 7.0.2-git. The web runner reports
  scenes requiring synchronous command callbacks as unsupported because the page receives queued commands.

### Added

- `npm test` script, `engines` (Node.js 20 or later), Prettier configuration, `.editorconfig`.
- `src/core/SOURCE.json`: the core commit and toolchain the WebAssembly was built from.
- Contributing guide, security policy, issue and pull request templates, continuous integration.
- `tools/lizard-ratchet.mjs`, `tools/lizard-baseline.json` and a CI step: functions over CCN 15 or 150 lines may not grow or appear.
- Licence texts for Apache-2.0, the LLVM exception and NCSA, declared in `REUSE.toml` for the WebAssembly modules.

### Removed

- The `./raster` export and `src/raster.js`, `src/raster-shaders.js`: they loaded a `raster.wasm` that was never shipped.
- The example for one further framework (a ref-based wrapper).

## [0.1.0]

First public version: `mountWidget`, the `<oo-widget>` element, the application host (`@ooidget/web/app`), and the
core as WebAssembly in `src/core/`.
