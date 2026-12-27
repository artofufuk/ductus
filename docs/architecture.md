# architecture

Illustrator is the drawing surface. The panel reads its paths into a project, and the same TypeScript packages turn the project into fonts and sources, in the panel as in Node.

```text
Illustrator document
      |  ExtendScript: packages/host-jsx
      |
panel (packages/panel) ------ WebSocket, 127.0.0.1:47831 ------ MCP server (packages/mcp-server)
      |                                                              |
      +------------------------------+-------------------------------+
                                     |
                     font-engine: geometry, spacing, features, UFO
                                     |
                     compiler: TTF, OTF, WOFF2, variable fonts
                                     |
                     native-core: C++ kernels as WebAssembly
```

fontc and fontTools are not part of this. An export can allow them for masters or feature code that the built-in compiler cannot handle.

## modules

Each package uses only the ones above it in this list, through their entry points; `npm run check:boundaries` checks it.

| Package | Module | Holds |
| --- | --- | --- |
| `native-core` | `cpp/src` | The C++ kernels; `outline.hpp` describes a contour for all of them |
| | `loader`, `memory`, `exports` | Loading the WebAssembly module, its buffers and its typed interface |
| | `glyphs`, `geometry` | The kernels as TypeScript functions |
| `compiler` | `compile`, `variable/` | Entry points: static and variable TTF and OTF |
| | `static-font` | The pipeline that both formats and every master go through: subset, glyph order, features, tables, validation |
| | `glyphs/` | Glyph order, outlines, components, `glyf` records and CFF charstrings |
| | `tables/` | The tables besides outlines and layout: `cmap`, `name`, `OS/2`, `post`, `CFF `, metrics |
| | `fea/` | Feature code: lexer and statements, then one module for each kind of rule |
| | `otl/` | OpenType layout encoders (coverage, pairs, attachment, chaining, `GDEF`) used by both `fea/` and `positioning/` |
| | `positioning/` | Kerning and marks from project data |
| | `subset`, `limits`, `validate/`, `woff2/` | Closure and pruning, values that do not fit a table, the structural validator, the WOFF2 encoder |
| `font-engine` | `outline/`, `intersections`, `components`, `diacritics`, `glyph-names`, `convert` | Contour geometry, composites, Illustrator drawings |
| | `metrics/`, `kerning`, `features/`, `interpolation/` | Spacing, kerning classes, generated feature code, design space |
| | `ufo/`, `node/` | UFO and designspace as text, and on disk with the exporters |
| | `audit` | Preflight checks |
| `mcp-server` | `bridge`, `project`, `tools/` | The WebSocket to the panel, the active project, the tools |
| `panel` | `lib/cep`, `lib/bridge` | Calls into Illustrator, and the WebSocket to the MCP server |
| | `state/`, `views/`, `components/`, `data/` | The project and its history, the parts of the panel, character ranges |
| `host-jsx` | `belongings`, `placement`, `reflow` | Which path belongs to which artboard, places for new ones, and artboards that move apart |
| | `guides`, `layers`, `drawing`, `colors`, `paths` | Metric guides and the frame of a glyph, layers of masters, outlines and what they are painted with |
| | `reading`, `metadata`, `documents` | Artboards that are read back, the font data in the document, and the document of the font |
| | `specimens` | Reference characters, the kerning document and the live sample |
| `native-bridge` | `include/ductus/bridge.hpp` | Illustrator's coordinates to font units in C++, for native plugins; nothing else uses it yet |

## coordinates

Illustrator measures in points from the artboard's origin; fonts measure in units (1000 or 2048 to the em) with y pointing up from the baseline.

The files of `packages/host-jsx/src`, which `npm run build` puts into one script, return the paths of an artboard as an `IllustratorDrawing`: the origin on the baseline, `unitsPerPoint`, and the points with their handles. `packages/font-engine/src/convert.ts` makes contours of them in PostScript direction, outer contours counter-clockwise and holes clockwise. For TrueType the compiler converts cubic curves to quadratic ones and reverses the direction; for CFF it keeps them. The [native core](native-core.md) does both when it is loaded.

## artboards

- An artboard is as large as what is drawn on it, at least from the descender to a little above the capitals. The note of its baseline guide says how high an em is and, where the artboard is wider than the glyph, where the glyph starts and how wide it is; two upright guides show it. Without such a note the artboard is the box of the glyph.
- A click in the glyph sheet goes to the artboard of that glyph, or makes one after the last: rows start at the top left of Illustrator's canvas of 16383 pt, go to its right edge and on from the left below, with the letters of a row on one baseline. Where the canvas lies is found out by trying, as no property tells. A letter that finds no place, because the canvas is full or has the 1000 artboards that Illustrator allows, stays in the font, and the panel names it.
- Metric guides are on the locked layer `Ductus_Metrics`, the faint reference character on `Ductus_Ghost`. Neither is read back as a drawing.
- The panel asks for a signature of the document (`getDocumentSignature`) every 1.2 seconds and reads the artboards again when it changes. In a large document it looks for 60 ms at a time.
- Kerning is drawn into a document of its own, `Ductus_Kerning`, which is never read as the font.
