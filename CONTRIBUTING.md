# contributing

engineering conventions for `ductus`.

## guidelines

1. **native illustrator styling:** components in `packages/panel` use the css tokens and controls in `packages/panel/src/styles/illustrator-spectrum.css` and follow illustrator's host interface brightness.
2. **lossless geometry interchange:** path payloads across `packages/host-jsx`, `packages/native-bridge`, and `packages/mcp-server` stay compatible with `artofufuk/glyphometry`'s drawing schema (`origin`, `unitsPerPoint`, `yDown`, `paths[].pathPoints[]`) and c11 `gm_anchor_t`.
3. **shared schema ownership:** define domain types in `packages/shared/src/types.ts` before consuming them in `compiler`, `font-engine`, `panel`, or `mcp-server`.
4. **standard source storage:** saved projects serialize to ufo v3 (`.ufo`) and `.designspace` for compatibility with `fontc`, `fonttools`, and standard font pipelines.
5. **pure browser-safe core:** `@ductus/font-engine`, `@ductus/compiler` and `@ductus/native-core` main entry points must not import node built-ins; filesystem helpers live under `@ductus/font-engine/node`.
6. **native and typescript stay identical:** every c++ kernel in `packages/native-core/cpp` has a typescript reference that produces the same bytes. change both together, keep the differential tests green, and regenerate the embedded module with `npm run build:wasm --workspace=@ductus/native-core`.
7. **layers point one way:** `shared`, `native-core`, `compiler`, `font-engine`, `mcp-server`: a package uses the ones before it, through their entry points, and modules do not import each other in circles. `npm run check:boundaries` checks this.
8. **no silent corruption:** invalid input (nan, infinity, out-of-range coordinates, opentype limits) is reported in the compile report or as a diagnostic, never written as a broken font.

## checks

`npm run check` runs the first five in one go.

```sh
npm run check:boundaries
npm run check:wasm --workspace=@ductus/native-core
npm run build
npm run typecheck   # packages read each other's built types
npm test
cmake -S packages/native-core/cpp -B packages/native-core/cpp/build -DDUCTUS_CORE_SANITIZE=ON
cmake --build packages/native-core/cpp/build && ctest --test-dir packages/native-core/cpp/build
cmake -S packages/native-bridge -B packages/native-bridge/build -DCMAKE_BUILD_TYPE=Release
cmake --build packages/native-bridge/build --parallel 4
```

tests that validate output with python fonttools or uharfbuzz are reported as skipped when these are not installed. set `GLYPHOMETRY_BUILD_DIR` to a glyphometry build (with `glyphometry-glyph-info`, `glyphometry-layout-info` and the `glyphometry` command) to also cross-check compiled fonts with glyphometry:

```sh
GLYPHOMETRY_BUILD_DIR=../glyphometry/build npm test --workspace=@ductus/compiler
```

after a change to `packages/native-core/cpp`, format it with `clang-format` and run `clang-tidy`; the settings are in `.clang-format` and `packages/native-core/cpp/.clang-tidy`, which also has the command.

a bug fix comes with a test that fails without it. a refactoring leaves every compiled font as it was, byte for byte.
