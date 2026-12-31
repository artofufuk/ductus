# contributing

Questions go to [Discussions](https://github.com/artofufuk/ductus/discussions), bugs and wishes to [issues](https://github.com/artofufuk/ductus/issues/new/choose), and security problems to the [private form](SECURITY.md). Everybody who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

## guidelines

1. **Native look:** components in `packages/panel` use the tokens and controls in `packages/panel/src/styles/illustrator-spectrum.css` and follow Illustrator's brightness setting.
2. **One drawing schema:** paths travel between Illustrator, the panel and the engine as `IllustratorDrawing` (`origin`, `unitsPerPoint`, `yDown`, `paths[].pathPoints[]`), the schema of [glyphometry](https://github.com/artofufuk/glyphometry). Contour nodes follow its `gm_anchor_t`.
3. **Types in one place:** what more than one package uses is defined in `packages/shared/src/types.ts`.
4. **Open sources:** projects are saved as UFO 3 and `.designspace`, so that other font tools can read them.
5. **Runs in the panel:** `@ductus/font-engine`, `@ductus/compiler` and `@ductus/native-core` do not import Node built-ins from their main entry points. Files are read and written in `@ductus/font-engine/node`.
6. **Same bytes from C++ and TypeScript:** every kernel in `packages/native-core/cpp` has a TypeScript version that gives the same result. Change both together and rebuild the embedded module with `npm run build:wasm --workspace=@ductus/native-core`.
7. **Layers point one way:** `shared`, `native-core`, `compiler`, `font-engine`, `mcp-server`: a package uses the ones before it, through their entry points, and modules do not import each other in circles.
8. **No silent corruption:** input that a font cannot hold (NaN, infinite or too large values, too many glyphs) is reported, never written as a broken font.
9. **No new runtime dependencies:** the engine, compiler and native core have none.

## names

TypeScript modules are named in kebab case (`glyph-names.ts`), React components in Pascal case (`KerningView.tsx`), C++ and Python files in snake case (`core_tests.cpp`). A test is named after what it tests. All packages share the version in the root `package.json`.

## checks

`npm run check` runs all of these but the C++ ones, what it can at the same time, and shows only what fails. It runs by itself before `git push`: `npm install` has git use `scripts/hooks/pre-push` in this clone, unless it has hooks of its own. `git push --no-verify` goes without it.

```sh
npm run check:boundaries   # imports between packages and modules
npm run check:project      # versions, file names, links in the documentation
npm run check:reading      # what reads fonts checks everything that a damaged one may lack
npm run check:wasm --workspace=@ductus/native-core
npm run build
npm run typecheck          # packages read each other's built types
npm test
```

```sh
cmake -S packages/native-core/cpp -B packages/native-core/cpp/build -DDUCTUS_CORE_SANITIZE=ON
cmake --build packages/native-core/cpp/build && ctest --test-dir packages/native-core/cpp/build
cmake -S packages/native-bridge -B packages/native-bridge/build
cmake --build packages/native-bridge/build && ctest --test-dir packages/native-bridge/build
```

Tests that compare with fontTools or HarfBuzz need `python3` with `fonttools`, `brotli` and `uharfbuzz`, and are reported as skipped without them. fontTools 4.69 compares the most. With earlier ones, down to 4.58, what they do in another way is left out, and with those before that more tests are skipped. With `GLYPHOMETRY_BUILD_DIR` set to a glyphometry build (with `glyphometry-glyph-info`, `glyphometry-layout-info` and the `glyphometry` command) the compiler's fonts are checked with glyphometry too:

```sh
GLYPHOMETRY_BUILD_DIR=../glyphometry/build npm test --workspace=@ductus/compiler
```

After a change to C++ code run `clang-format` and `clang-tidy`; the settings are in `.clang-format` and `packages/native-core/cpp/.clang-tidy`, which also has the command.

A bug fix comes with a test that fails without it. A refactoring leaves every compiled font as it was, byte for byte.

## releases

A release on GitHub may have a picture for the notice in the panel: one file named `preview.gif`, `preview.png`, `preview.jpg` or `preview.webp` beside the installers, up to 12 MB. The first lines of its notes are the text of the notice. Drafts, prereleases and tags other than `v1.2.3` are not told.
