# architecture

ductus uses a layered architecture where adobe illustrator provides the vector drawing surface while font geometry, truetype compilation, ufo serialization, and multi-format builds run in modular typescript, python/rust, and c++20 packages.

```text
+-----------------------------------------------------------------------+
|  1. ui layer: illustrator cep panel (packages/panel)                  |
|     react 19 + typescript + illustrator spectrum css                  |
|     * 3-zone native panel (show bar, glyph sheet, icon footer)        |
|     * right-expanding drawers (kerning, font info / fea, export)      |
|     * live adobe fonts hot-install and localhost websocket client     |
+----------------------------------+------------------------------------+
                                   | csinterface.evalscript / ipc
+----------------------------------v------------------------------------+
|  2. host bridge layer                                                 |
|     * packages/host-jsx (extendscript dom: artboards, pathpoints,     |
|       metric guides, ghost outlines, separate Ductus_Kerning doc)     |
|     * packages/native-bridge (c++20 cmake library + glyphometry       |
|       c11 gm_anchor_t interchange)                                    |
+----------------------------------+------------------------------------+
                                   | ufo v3 + glyphometry drawing json
+----------------------------------v------------------------------------+
|  3. font engine and compiler layer                                    |
|     * packages/compiler: ttf, otf (cff), woff2 and variable ttf       |
|       compiler (fvar, gvar, hvar, mvar, stat), gsub and gpos from     |
|       fea, gpos from kerning and anchors                              |
|     * packages/font-engine: ufo v3 / designspace io, winding and      |
|       extrema math, kerning resolution, opentype fea, preflight qa    |
|     * packages/native-core: c++20 kernels (glyf, cff, winding,        |
|       self-intersections) as embedded wasm, typescript fallbacks      |
|     * fontc / fonttools only when an export opts in, for masters or   |
|       feature code the built-in compiler cannot handle                |
+----------------------------------+------------------------------------+
                                   | stdio mcp + ws://127.0.0.1:47831
+----------------------------------v------------------------------------+
|  4. automation layer: local mcp server (packages/mcp-server)          |
|     * exposes live illustrator document and font-engine operations    |
+-----------------------------------------------------------------------+
```

## modules

each package uses only the ones above it in this list, through their entry points (`npm run check:boundaries`).

| package | module | holds |
| --- | --- | --- |
| `native-core` | `cpp/src` | the c++ kernels; `outline.hpp` describes a contour for all of them |
| | `loader`, `memory`, `exports` | loading the wasm module, its buffers and its typed interface |
| | `glyphs`, `geometry` | the kernels as typescript functions |
| `compiler` | `compile`, `variable/` | entry points: static ttf and otf, variable ttf |
| | `static-font` | the pipeline that both formats and every master go through: subset, glyph order, features, tables, validation |
| | `glyphs/` | glyph order, outlines, components, `glyf` records and cff charstrings |
| | `tables/` | the tables besides outlines and layout: `cmap`, `name`, `os/2`, `post`, `cff`, metrics |
| | `fea/` | feature code: lexer and statements, then one module for each kind of rule |
| | `otl/` | opentype layout encoders (coverage, pairs, attachment, chaining, `gdef`) used by both `fea/` and `positioning/` |
| | `positioning/` | kerning and marks from project data |
| | `subset`, `limits`, `validate/`, `woff2/` | closure and pruning, values that do not fit a table, the structural validator, the woff2 encoder |
| `font-engine` | `outline/`, `intersections`, `components`, `convert` | contour geometry, composites, illustrator drawings |
| | `metrics/`, `kerning`, `features/`, `interpolation/` | spacing, kerning classes, generated feature code, design space |
| | `ufo/`, `node/` | ufo and designspace as text, and on disk with the exporters |
| | `audit` | preflight checks |
| `mcp-server` | `bridge`, `project`, `tools/` | the websocket to the panel, the active project, the tools |

## coordinate conversion

illustrator uses screen-oriented points with artboard-relative origins, while opentype uses y-up font units (typically `1000 upm` or `2048 upm`) with `y = 0` at the baseline.

`packages/host-jsx/src/index.jsx` exports every artboard path in the `IllustratorDrawing` schema (`origin`, `unitsPerPoint`, `yDown: false`, `paths[].pathPoints[]`). `packages/font-engine/src/convert.ts` maps points into normalized postscript contours (counter-clockwise exteriors, clockwise holes). `@ductus/compiler` converts cubic segments to quadratic b-splines and reverses winding on truetype output, or keeps cubic segments for cff output. the conversion and encoding run in the c++ native core when it is loaded; see [native core](native-core.md).

## artboard workflow

- clicking any slot in the glyph sheet creates or focuses a named artboard starting from the top-left of the active illustrator canvas.
- locked `Ductus_Metrics` guides mark ascender, cap height, x-height, baseline, descender, and sidebearings; a locked `Ductus_Ghost` reference outline sits centered on the baseline.
- `getDocumentSignature` polls artboard geometry hashes to keep the glyph sheet in sync with edits on unlocked layers.
- kerning renders into a separate `Ductus_Kerning` illustrator tab so proofing never clutters the font document.
