# native core

`packages/native-core` holds the C++20 kernels behind the compiler's and the font engine's hot paths, and ships them as a WebAssembly module that runs unchanged in the Illustrator CEP panel, in Node (MCP server, tests) and in browsers.

## what runs natively

| kernel | used by | TypeScript reference |
| --- | --- | --- |
| cubic to quadratic conversion, TrueType point rings, simple-glyph `glyf` records | `compileTTF` | `compiler/src/glyphs/quadratic.ts`, `outline.ts` and `simple.ts` |
| Type 2 charstrings (CFF outlines) with exact bounds | `compileOTF` | `compiler/src/glyphs/charstring.ts` |
| signed area and contour nesting depth | `contourNestingDepths`, `correctDirection`, `auditGlyph` | `font-engine/src/outline/nesting.ts` |
| self-intersection search | `findSelfIntersections`, `auditGlyph` | `font-engine/src/intersections.ts` |
| IUP optimization of `gvar` deltas (fontTools `iup_delta_optimize`) | `compileVariableTTF` | `compiler/src/variable/iup.ts` |

On an 800-glyph test project `compileTTF` takes 14 ms instead of 54 ms and nesting depths 9 ms instead of 18 ms. A 614-glyph variable font with six masters takes about 120 ms instead of 225 ms with the IUP kernel. Distances in the IUP kernel are `sqrt(dx * dx + dy * dy)` on both paths rather than `Math.hypot`, whose last bit is not specified.

## contract

- **Same results.** Each kernel follows its TypeScript reference operation by operation in IEEE-754 binary64: no fused multiply-add (`-ffp-contract=off`), no fast-math, `Math.round` semantics for rounding. Differential tests compare both paths on thousands of random and hostile inputs, byte for byte. Change a kernel and its reference together.
- **No trust in input.** NaN, infinite or out-of-range (|v| > 1e7) coordinates make a contour invalid; it is skipped and reported. int16 overflow and the TrueType limits (65535 points, 32767 contours per glyph) are detected and reported instead of producing a corrupt glyph.
- **No allocation, no library.** The C ABI in `cpp/include/ductus/core.h` takes every buffer and its capacity from the caller and checks every write. The sources use only compiler builtins, so they build freestanding for wasm32 and with any C++20 compiler natively.
- **One description of an outline.** `outline.hpp` checks and walks a contour for every kernel, and `flatten.hpp` turns curves into chords for the two that measure polygons, so no kernel has rules of its own for what a segment is.
- **Safe fallback.** The loader returns `null` when WebAssembly is unavailable, when the module is still loading, after any trap, or when disabled (`DUCTUS_NATIVE=0`, `setNativeCoreEnabled(false)`); callers then run the TypeScript reference.

## loading

The module (about 27 KB) is embedded as base64 in `src/wasm-binary.generated.ts`, so bundlers and the CEP panel need no extra files. Node compiles it synchronously on first use. Chromium refuses synchronous compilation of modules over 4 KB on the main thread, so in the panel `preloadNativeCore()` (called when the compiler and font engine are imported) starts an asynchronous load and the TypeScript path serves the few calls made before it finishes.

## building and testing

```sh
# native unit, randomized and canary tests (add -DDUCTUS_CORE_SANITIZE=ON for ASan + UBSan)
cmake -S packages/native-core/cpp -B packages/native-core/cpp/build -DCMAKE_BUILD_TYPE=Debug
cmake --build packages/native-core/cpp/build
ctest --test-dir packages/native-core/cpp/build --output-on-failure

# rebuild the embedded wasm module after changing cpp/ (clang with the wasm32 target and wasm-ld, LLVM 17+)
npm run build:wasm --workspace=@ductus/native-core
# macOS: brew install llvm lld, then CLANG="$(brew --prefix llvm)/bin/clang++" npm run build:wasm --workspace=@ductus/native-core

# fail if cpp/ changed since the embedded module was generated
npm run check:wasm --workspace=@ductus/native-core
```

The sources compile without warnings under the flags in `CMakeLists.txt`, are formatted with the `.clang-format` in the root and pass `clang-tidy` with the checks in `cpp/.clang-tidy`.

The TypeScript tests (`npm test`) cover the loader, the asynchronous path used by the panel, and the agreement between native and TypeScript results.

## cross-checks

Compiled fonts are validated three ways in the test suite:

- fontTools reads TTF, OTF and WOFF2 output, the built-in GSUB compiler is compared with fontTools feaLib on random feature files, and random hand-written feature code (contextual rules, named lookups, lookup flags, pair positioning) shapes the same text with HarfBuzz in the built-in font and in feaLib's; variable fonts carry the same gvar deltas varLib writes for the same masters, and instances at random locations match fontTools' and HarfBuzz's (tests skip when python3 with fontTools is not installed);
- [glyphometry](https://github.com/artofufuk/glyphometry) reopens TTF and OTF output with exact rational arithmetic and checks contour direction and exact bounds, and its `glyphometry-layout-info` reads back every ligature and a sample of kerning pairs from GSUB and GPOS tables larger than 64 KB, and its `glyphometry instance` interpolates variable fonts exactly, whose rounded control boxes and advances must match fontTools' instancer (`GLYPHOMETRY_BUILD_DIR=/path/to/glyphometry/build npm test --workspace=@ductus/compiler`);
- an independent glyf and charstring decoder in the C++ tests.
