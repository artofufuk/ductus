# Complete Font Editor Specification (FontLab 8 Parity Roadmap)

This document defines the complete, zero-omission functional specification for **Glyphometry Studio** inside Adobe Illustrator. Every capability found in professional desktop type editors (FontLab 8, Glyphs 3, RoboFont) is mapped to an implementation layer and an open-source dependency.

---

## 1. The 12 Core Modules

### Module 1 — Vector Drawing, Bézier & Outline Precision
| Feature | Implementation Layer | Notes / Open-Source Engine |
| :--- | :--- | :--- |
| Cubic Bézier (CFF/OTF) & Quadratic B-Spline (TrueType) | Illustrator Artboard + `glyphometry` | `gm_anchor_t` exact degree elevation & shared quadratic partition |
| Automatic Extrema Insertion & Redundant Node Removal | `font-engine` + `glyphometry` | `unsubdivide` & exact subdivision check across masters |
| Winding Order / Contour Direction Normalization | `font-engine` + `glyphometry` | Clockwise exteriors, counter-clockwise holes (`direction` op) |
| Self-Intersection & Open Path Detection | `font-engine` + `glyphometry` | Real-time QA badges in Inspector & Preflight |
| Boolean Operations (Union, Subtract, Intersect, XOR) | `glyphometry` (`boolean` op) | Non-destructive overlap removal at export (`removeOverlaps`) |
| Smart Corners, Ink Traps & Non-Destructive Filters | `native-bridge` / `font-engine` | Parametric corner metadata stored in UFO `lib` |
| Exact Coordinate Grid & UPM Normalization | `host-jsx` + `font-engine` | Converts Illustrator pt/px (y-down/y-up) into 1000 or 2048 UPM |
| Stem Width, Counter Area & Optical Measurement | `glyphometry` (`inspect_glyph`) | Exact winding moments, horizontal/vertical stem thickness, gap clearance |

### Module 2 — Glyph Inventory, Encoding & Unicode Management
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Full Unicode 16.0 Coverage & Script Blocks | `panel` (Glyphs Grid) | Latin Basic/Extended, Turkish (`Ğ/ğ`, `İ/ı`, `Ş/ş`), Cyrillic, Greek, Arabic, Symbols |
| Adobe Glyph List (AGL) & Production Naming | `font-engine` | Automatic `uniXXXX` / `uXXXXX` / friendly name mapping |
| Multiple Unicode Values & Unencoded Glyphs | `shared` / UFO v3 | Support for alternates (`.ss01`, `.salt`, `.calt`, `.liga`) |
| Color Labels, Status Flags & Smart Filters | `panel` | Draft, Review, Approved, Needs Kerning, Incompatible Master |
| Glyph Search & Batch Operations | `panel` + `mcp-server` | Rename, duplicate, copy metrics, transform batch |

### Module 3 — Vertical & Horizontal Metrics (Font Info & Guides)
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Vertical Metrics (Ascender, Descender, Cap Height, x-Height, Baseline) | `host-jsx` (`AIGuideSuite`) | Synced bi-directionally with named Illustrator guide layers |
| OS/2 & hhea Metrics (TypoAscender, WinAscent, LineGap, CaretSlope) | `shared` + UFO `fontinfo.plist` | Auto-calculated with manual override |
| Sidebearings (LSB, RSB, Advance Width) | `panel` + `font-engine` | Linked metrics formulas (`=H`, `=O*0.95`, `=|n` mirrored) |
| Optical Auto-Spacing | `glyphometry` (`space_text`) + TypeFacet | Automatic initial sidebearings from stem/counter balance |
| Italic Angle & Slanted Sidebearings | `font-engine` | Slant-compensated bounding boxes for italic masters |

### Module 4 — Class-Based Kerning & Optical Spacing Studio
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Visual Kerning & Metrics Window inside Illustrator | `panel` (Canvas + HarfBuzz WASM) | Instant keyboard nudging (`±1`, `±10`), live shaping |
| Left & Right Kerning Classes (`@MMK_L_*`, `@MMK_R_*`) | `shared` + UFO `groups.plist` | Full class inheritance + pair exception lock/unlock |
| Automated Pair Generation & Kerning Strings | `panel` + `mcp-server` | Standard Latin/Turkish/punctuation proofing strings |
| RTL & Contextual Kerning Support | HarfBuzz WASM + GPOS | Bidirectional shaping preview |
| Optical Clearance & Collision Check | `glyphometry` (`paired_clearance`) | Verifies minimum horizontal clearance across sizes/axes |

### Module 5 — Components, Anchors & Diacritics (Composite Glyphs)
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Live Reusable Components (Base + Mark) | UFO v3 `<component>` + `glyphometry` | Edit base `A` or `acutecomb` once, all composites update |
| Named Anchor Points (`top`, `_top`, `bottom`, `_bottom`, `ogonek`) | `host-jsx` + `glyphometry` (`anchor`, `attach`) | Visual anchor pins on Illustrator guide layer |
| Automatic Diacritic Builder | `font-engine` + `mcp-server` | One-click generation of Latin Extended / Turkish / Vietnamese composites |
| Automatic `mark` and `mkmk` GPOS Generation | `fontc` / `ufo2ft` | Compiled automatically from named anchors |

### Module 6 — Multiple Masters & Variable Fonts (VF)
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Unlimited Design Axes (`wght`, `wdth`, `opsz`, `slnt`, `ital`, custom) | `.designspace` v5 + `panel` | Axis mapping (`avar`) & named instances (`fvar`, `STAT`) |
| Illustrator Layer-to-Master Workflow | `host-jsx` | Each master maps to a structured layer/artboard group |
| Contour Compatibility Checker ("Matchmaker") | `glyphometry` (`check_masters`, `check_join`) | Detects mismatched contour counts, node counts, start points, directions |
| Live Interpolation Slider & Instance Preview | `panel` + `glyphometry` (`FixedFont`) | Scrub weight/width axes live inside the Illustrator panel |
| Conditional Feature Variations (`rvrn` / `aalt`) | `.designspace` rules | Swap glyphs (e.g., dollar bar, double-story `a`) at axis thresholds |
| Variable Font Atlas & Bounding Sweeps | `glyphometry` (`atlas`) | Verifies glyph bounds across the full variation range |

### Module 7 — OpenType Layout & Feature Engineering (GSUB / GPOS)
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Adobe FEA Code Editor with Syntax & Error Diagnostics | `panel` (OpenType tab) | Live validation against `fontc` / `feaLib` |
| Automatic Feature Generator | `font-engine` | Auto-builds `liga`, `dlig`, `smcp`, `c2sc`, `frac`, `ordn`, `sups`, `subs`, `case`, `locl`, `ss01–ss20`, `zero`, `tnum`, `onum` |
| Live Feature Toggle Bar in Preview | `panel` + HarfBuzz WASM | Toggle any OpenType tag on/off in real time |
| Lookup Inspector & GSUB/GPOS Debugger | `panel` + `fontTools` | Inspect applied substitutions and positioning deltas |

### Module 8 — Color Fonts & Vector Gradients
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Multi-Layer Palette Colors (`CPAL` / `COLRv0`) | `host-jsx` + `fontc` | Extracts Illustrator swatch fills directly into color palettes |
| Vector Gradients & Compositing (`COLRv1`) | `host-jsx` + `fontc` | Linear/radial gradients and blend modes from Illustrator |
| OpenType-SVG (`SVG ` table) | `font-engine` | Direct SVG glyph export for full-color artwork |

### Module 9 — Hinting & Rasterization QA
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| PostScript / CFF Autohinting (Blue Values, StemSnap) | `psautohint` (Adobe) | Automatic CFF hint injection on OTF export |
| TrueType Autohinting | `ttfautohint` | Automated TT instruction generation with tunable stems/x-height |
| TrueType Grid Fitting & Point Minimization | `glyphometry` (`truetype-plan`) | Bounds curve displacement against original cubic outlines |
| Waterfall & Pixel-Grid Proofing (9px–144px) | `panel` + `glyphometry` (`proof_text`) | Compare hinting at reading and display sizes |

### Module 10 — Quality Assurance, Preflight & Cryptographic Provenance
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| FontBakery Compliance Checks | `fontbakery` (CLI runner) | OpenType, Universal, Google Fonts, Adobe profiles |
| Geometry & Transfer Error Preflight | `glyphometry` (`preflight_export`, `audit_design`) | Bounds curve error & nonzero fill change before release |
| Signed Ownership, Optical Programs & Encrypted Delivery | `glyphometry` (GMOW / TYQ / TTS) | Optional cryptographic signing & recipient-locked delivery |

### Module 11 — Export, Interoperability & Version Control
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Production Binary Export | `fontc` + `glyphometry` | `.otf` (CFF/CFF2), `.ttf` (Static & Variable), `.woff2` |
| Open Source Interchange | `font-engine` | UFO v3 (`.ufo` / `.ufoz`), `.designspace`, Glyphs (`.glyphs`) via `glyphsLib` |
| Git-Friendly Project Structure | UFO v3 + `project.json` | Clean XML diffs per glyph for collaborative version control |

### Module 12 — AI Agent & Automation Ecosystem (MCP + Scripting)
| Feature | Implementation Layer | Notes |
| :--- | :--- | :--- |
| Unified Local MCP Server (`stdio`) | `packages/mcp-server` | Bridges AI agents to both live Illustrator and `glyphometry-mcp` |
| Proposal / Review / Commit / Undo Workflow | `glyphometry` studio | Safe staged edits with revision guards and 16-step undo |
| Batch Recipe Execution | `glyphometry` (`run_recipe`) | Headless CI/CD proofing and compilation |

---

## 2. Recommended Open-Source Ecosystem Matrix

Beyond [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry), these repositories accelerate development to production quality:

| Repository | Language | Why Use It |
| :--- | :--- | :--- |
| [`googlefonts/fontc`](https://github.com/googlefonts/fontc) | Rust | Ultra-fast standalone binary compiler for UFO/Designspace -> OTF, TTF, Variable Fonts, COLRv1. No Python runtime required for end users. |
| [`googlefonts/fontations`](https://github.com/googlefonts/fontations) | Rust | Modern memory-safe OpenType read/write/shaping crates (`skrifa`, `read-fonts`, `write-fonts`). |
| [`harfbuzz/harfbuzzjs`](https://github.com/harfbuzz/harfbuzzjs) | C++ / WASM | Runs real HarfBuzz OpenType shaping directly inside the Illustrator CEP panel for live kerning and feature testing. |
| [`hyperbrew/bolt-cep`](https://github.com/hyperbrew/bolt-cep) | TypeScript | Reference architecture for Vite + React + TypeScript + CEP bundling, HMR, and ZXP signing for Adobe Illustrator. |
| [`adobe/spectrum-css`](https://github.com/adobe/spectrum-css) | CSS | Adobe's official Spectrum design tokens to match Illustrator's native UI panels. |
| [`fonttools/fonttools`](https://github.com/fonttools/fonttools) | Python | Industry standard for `ufo2ft`, `feaLib`, `varLib`, `woff2`, and `glyphsLib` interoperability. |
| [`adobe-type-tools/psautohint`](https://github.com/adobe-type-tools/psautohint) | C / Python | Official Adobe PostScript/CFF autohinter. |
| [`freetype/ttfautohint`](https://github.com/freetype/ttfautohint) | C | Standard TrueType autohinter for crisp screen rendering. |
| [`fonttools/fontbakery`](https://github.com/fonttools/fontbakery) | Python | Automated font QA suite (hundreds of OpenType, spacing, kerning, and naming checks). |
| [`googlefonts/fontra`](https://github.com/googlefonts/fontra) | JS / Python | Reference for modern browser-based variable font editing UX and `.fontra` data model. |
| [`linebender/kurbo`](https://github.com/linebender/kurbo) | Rust | Battle-tested 2D cubic/quadratic Bézier math, offsets, and curve fitting. |
