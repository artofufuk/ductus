# functional specification

Complete 12-module feature scope for **Ductus** inside Adobe Illustrator, mapped to each implementation layer and open-source dependency.

## 1. core modules

### module 1: vector drawing, Bezier and outline precision
| Feature | Layer | Dependency / Notes |
| :--- | :--- | :--- |
| Cubic Bezier (CFF/OTF) and quadratic B-spline (TrueType) | Illustrator Artboard + `glyphometry` | `gm_anchor_t` exact degree elevation and shared quadratic partition |
| Automatic extrema insertion and redundant node removal | `font-engine` + `glyphometry` | `unsubdivide` and exact subdivision checks across masters |
| Winding order / contour direction normalization | `font-engine` + `glyphometry` | Clockwise exteriors, counter-clockwise holes (`direction` op) |
| Self-intersection and open path detection | `font-engine` + `glyphometry` | Real-time QA diagnostics in Inspector and Preflight |
| Boolean operations (union, subtract, intersect, xor) | `glyphometry` (`boolean` op) | Non-destructive overlap removal on export |
| Parametric corners and ink traps | `native-bridge` / `font-engine` | Stored in UFO `lib` metadata |
| Coordinate grid and UPM normalization | `host-jsx` + `font-engine` | Converts Illustrator pt/px into 1000 or 2048 UPM |
| Stem width, counter area, and optical measurement | `glyphometry` (`inspect_glyph`) | Exact winding moments, stem thickness, gap clearance |

### module 2: glyph inventory, encoding and Unicode
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Unicode 16.0 coverage and script blocks | `panel` (Glyphs Grid) | Latin Basic/Extended, Turkish (`Gbreve/gbreve`, `Idotaccent/dotlessi`, `Scedilla/scedilla`), Cyrillic, Greek, Arabic, Symbols |
| Adobe Glyph List (AGL) and production naming | `font-engine` | Automatic `uniXXXX` / `uXXXXX` / friendly name mapping |
| Multiple Unicode values and unencoded glyphs | `shared` / UFO v3 | Alternates (`.ss01`, `.salt`, `.calt`, `.liga`) |
| Status flags and filters | `panel` | Draft, review, approved, issue |
| Glyph search and batch operations | `panel` + `mcp-server` | Rename, duplicate, copy metrics, batch transforms |

### module 3: vertical and horizontal metrics
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Vertical metrics (ascender, descender, cap height, x-height, baseline) | `host-jsx` (`AIGuideSuite`) | Synced bi-directionally with named Illustrator guide layers |
| OS/2 and hhea metrics (TypoAscender, WinAscent, LineGap, CaretSlope) | `shared` + UFO `fontinfo.plist` | Auto-calculated with manual override |
| Sidebearings (LSB, RSB, advance width) | `panel` + `font-engine` | Linked metrics expressions (`=H`, `=O*0.95`, `=|n`) |
| Optical auto-spacing | `glyphometry` (`space_text`) | Initial sidebearings from stem and counter balance |
| Italic angle and slanted sidebearings | `font-engine` | Slant-compensated bounding boxes for italic masters |

### module 4: class-based kerning and spacing
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Visual kerning and metrics proofing in Illustrator | `panel` (Canvas + HarfBuzz WASM) | Keyboard nudging (`+-1`, `+-10`), live shaping |
| Left and right kerning classes (`@MMK_L_*`, `@MMK_R_*`) | `shared` + UFO `groups.plist` | Class inheritance with pair exception overrides |
| Proofing strings | `panel` + `mcp-server` | Latin, Turkish, and punctuation spacing strings |
| RTL and contextual kerning | HarfBuzz WASM + GPOS | Bidirectional shaping preview |
| Optical clearance verification | `glyphometry` (`paired_clearance`) | Minimum horizontal clearance checks across sizes and axes |

### module 5: components, anchors and diacritics
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Reusable components (base + mark) | UFO v3 `<component>` + `glyphometry` | Editing a base glyph updates dependent composites |
| Named anchor points (`top`, `_top`, `bottom`, `_bottom`, `ogonek`) | `host-jsx` + `glyphometry` (`anchor`, `attach`) | Visual anchor markers on guide layer |
| Diacritic builder | `font-engine` + `mcp-server` | Automated composite generation from base and mark glyphs |
| `mark` and `mkmk` GPOS tables | `fontc` / `ufo2ft` | Compiled directly from named anchors |

### module 6: multiple masters and variable fonts
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Design axes (`wght`, `wdth`, `opsz`, `slnt`, `ital`, custom) | `.designspace` v5 + `panel` | Axis mapping (`avar`) and named instances (`fvar`, `STAT`) |
| Illustrator layer-to-master mapping | `host-jsx` | Structured layer/artboard groups per master |
| Contour compatibility verification | `glyphometry` (`check_masters`, `check_join`) | Detects contour count, node count, start point, and winding mismatches |
| Live interpolation preview | `panel` + `glyphometry` (`FixedFont`) | Real-time axis sliders inside the panel |
| Conditional feature variations (`rvrn` / `aalt`) | `.designspace` rules | Glyph swaps across axis thresholds |
| Variable font atlas and bounding sweeps | `glyphometry` (`atlas`) | Verifies glyph bounds across full variation intervals |

### module 7: OpenType layout and features (GSUB / GPOS)
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Adobe FEA code editor | `panel` (OpenType tab) | Validation against `fontc` / `feaLib` |
| Automatic feature generation | `font-engine` | Generates `liga`, `dlig`, `smcp`, `c2sc`, `frac`, `ordn`, `sups`, `subs`, `case`, `locl`, `ss01` to `ss20`, `zero`, `tnum`, `onum` |
| Live feature toggles in preview | `panel` + HarfBuzz WASM | Toggle OpenType tags in real time |
| Lookup inspector | `panel` + `fontTools` | Inspect GSUB/GPOS substitutions and positioning deltas |

### module 8: color fonts and gradients
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Multi-layer palette colors (`CPAL` / `COLRv0`) | `host-jsx` + `fontc` | Extracts Illustrator swatch fills into color palettes |
| Vector gradients and compositing (`COLRv1`) | `host-jsx` + `fontc` | Linear/radial gradients and blend modes |
| OpenType-SVG (`SVG ` table) | `font-engine` | Direct SVG glyph table export |

### module 9: hinting and rasterization QA
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| PostScript / CFF autohinting (BlueValues, StemSnap) | `psautohint` | Automated CFF hints on OTF export |
| TrueType autohinting | `ttfautohint` | Automated TT instruction generation |
| TrueType grid fitting and point minimization | `glyphometry` (`truetype-plan`) | Bounds curve displacement against original cubic outlines |
| Waterfall and pixel-grid proofing (9px to 144px) | `panel` + `glyphometry` (`proof_text`) | Reading and display size proofs |

### module 10: quality assurance, preflight and provenance
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| FontBakery compliance profiles | `fontbakery` | OpenType, Universal, Google Fonts, Adobe checks |
| Geometry and transfer error preflight | `glyphometry` (`preflight_export`, `audit_design`) | Bounds curve error and nonzero fill change before export |
| Signed ownership, optical programs, encrypted delivery | `glyphometry` (GMOW / TYQ / TTS) | Optional cryptographic signing and recipient-locked delivery |

### module 11: export, interchange and version control
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Production binary export | `compiler` + `native-core` (static and variable), `fontc` / `fontTools` (opt-in fallback), `glyphometry` (verification) | `.otf` (CFF), `.ttf` (static and variable: `fvar`, `gvar`, `HVAR`, `MVAR`, `STAT`, varying mark anchors), `.woff2`; CFF2 and `avar` not yet |
| Open source interchange | `font-engine` | UFO v3 (`.ufo` / `.ufoz`), `.designspace`, `.glyphs` via `glyphsLib` |
| Git-friendly project layout | UFO v3 + `project.json` | Per-glyph XML files for clean diffs |

### module 12: local MCP server and automation
| Feature | Layer | Notes |
| :--- | :--- | :--- |
| Local stdio MCP server | `packages/mcp-server` | Bridges local clients to Illustrator and `glyphometry-mcp` |
| Staged proposal, review, commit, and undo workflow | `glyphometry` studio | Revision-guarded edits with 16-step undo |
| Headless batch execution | `glyphometry` (`run_recipe`) | Automated CI/CD proofing and builds |

## 2. open-source dependency matrix

| Repository | Language | Role |
| :--- | :--- | :--- |
| [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) | C++20 / C11 | Geometry math, stem/counter analysis, variation join checks, `glyphometry-mcp` |
| [`googlefonts/fontc`](https://github.com/googlefonts/fontc) | Rust | Standalone binary compiler for UFO/Designspace to OTF, TTF, variable fonts, COLRv1 |
| [`googlefonts/fontations`](https://github.com/googlefonts/fontations) | Rust | OpenType read/write/shaping crates (`skrifa`, `read-fonts`, `write-fonts`) |
| [`harfbuzz/harfbuzzjs`](https://github.com/harfbuzz/harfbuzzjs) | C++ / WASM | Real-time OpenType shaping inside the Illustrator CEP panel |
| [`hyperbrew/bolt-cep`](https://github.com/hyperbrew/bolt-cep) | TypeScript | Reference workflow for Vite, React, TypeScript, CEP bundling, and ZXP packaging |
| [`adobe/spectrum-css`](https://github.com/adobe/spectrum-css) | CSS | Adobe Spectrum design tokens matching Illustrator panels |
| [`fonttools/fonttools`](https://github.com/fonttools/fonttools) | Python | `ufo2ft`, `feaLib`, `varLib`, `woff2`, and `glyphsLib` interoperability |
| [`adobe-type-tools/psautohint`](https://github.com/adobe-type-tools/psautohint) | C / Python | PostScript/CFF autohinter |
| [`freetype/ttfautohint`](https://github.com/freetype/ttfautohint) | C | TrueType autohinter |
| [`fonttools/fontbakery`](https://github.com/fonttools/fontbakery) | Python | Automated OpenType QA suite |
| [`linebender/kurbo`](https://github.com/linebender/kurbo) | Rust | 2D cubic/quadratic Bezier geometry and curve fitting |
