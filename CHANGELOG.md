# changes

## 0.2.0 (unreleased)

### compiler

- TTF, OTF with CFF outlines, WOFF2 and variable TTF and WOFF2 come from the built-in compiler. fontc and fontTools run only when a caller allows them with `externalForUnsupportedFeatures: true`.
- Outline conversion, `glyf` and CFF encoding, geometry checks and the optimization of `gvar` deltas run in a C++20 core compiled to WebAssembly, with TypeScript versions that give the same bytes.
- Variable fonts have IUP-optimized `gvar` deltas, `HVAR`, `MVAR` and `STAT`, and marks that move with their bases.
- Feature code: single, multiple, alternate, ligature, contextual and reverse chaining substitution, `aalt`, named lookups; single, pair, contextual, cursive and mark positioning; mark filtering sets, attachment types and `GlyphClassDef`; glyph ranges and CIDs. Lookups past 64 KB are split.
- `subset: { codepoints, glyphs, keepFeatures }` compiles only what a text needs, with the components and every glyph that GSUB can reach.
- `validateFont(bytes)` checks the structure of a font without throwing on hostile input. Every compile runs it and reports in `report.validation`; `validate: false` leaves it out.

### panel

- All icons are drawn anew on one pixel grid, with Illustrator's symbols for what Illustrator does too; the rules are in the [UI kit](docs/ui-kit.md). Collapsed panels have an icon of their own.
- The panel is grey throughout, the kerning stage included.
- Kerning, features, names, metrics keys, anchors and composites are saved in the `.ai` file. They were gone when Illustrator was closed. Each document has a font of its own.
- Changes in the Outline panel, automatic repairs, undo and redo are written to the artboards. The next sync used to discard them.
- `Remove Overlap`, `Outline Stroke` and `Simplify` run Illustrator's own commands on the glyph.
- The Outline panel shows the stem widths of the glyph and those usual in the font.
- The proof sets letters that are not drawn yet in light grey, and has a text for spacing.
- An edit redraws and audits only the glyphs that it changed. The pointer moving over the glyph sheet, and the timer of the Spacing panel, no longer redraw the whole panel.
- A sync with Illustrator that finds nothing new neither replaces the project nor compiles the live font again, and reads each path and guide once instead of once for every artboard.
- The font compiler loads when it is first needed, and the unused Spectrum style sheets are gone.

### fixes

Sync with Illustrator:

- Metrics keys, further code points, notes and the layers of other masters were lost at every sync, and so were composites without an artboard.
- Moving a point or handle inside the bounds of a shape, resizing an artboard and renaming one went unnoticed until another edit.

Outlines:

- A part that overlaps another, such as the bar of an H drawn from three rectangles, was taken for a counter and left holes in the font.

Panel:

- In a panel of the standard width of 380 px the first three buttons were outside of it, and in narrower ones up to seven.
- Reference characters of most scripts were empty boxes, as Myriad Pro has none of them.
- `Live Type` set letters that the font lacks, and used another font when Illustrator had not loaded the new one yet.
- Messages about what went wrong were not shown anywhere.

Kerning:

- Dragging a pair is one step to undo. It was one for every movement of the pointer, which pushed all earlier steps out of the history.

Compiled fonts:

- Advances over 65535 wrapped around, and metrics, kerning and offsets out of range were changed without a word. All are put within their limits and reported.
- Components that a `glyf` record cannot refer to (a scale of 2 or more, an offset beyond int16, a cycle, a glyph that is not exported) are drawn as outlines. They were misplaced, missing or refused by rasterizers.
- Turned components get the bounding box of their points. It was up to 41 percent too large, and so were the side bearings and extremes that follow from it.
- Glyph names that PostScript does not allow, name records over 64 KB and code points used twice or outside Unicode are replaced or left out, with a warning. More than 65535 glyphs is an error.
- In a subset, marks of a `markClass` took the anchors of others when some of the class were left out.
- A curve tolerance that is not a positive number is replaced by the default in variable fonts too.
- Variable fonts had a wrong checksum for `head`.

Previews:

- `interpolateGlyph` and `instantiateProject` use the compiler's variation model. With masters between or beside the corners they were off by up to 165 units.

UFO and designspace:

- Masters whose names give the same file name no longer overwrite each other.
- The line gap survives a round trip.
- Quadratic contours keep the on-curve points that UFO files leave out, and contours of off-curve points alone are read.
- Character references, `>` in attributes and escaped file names are read. Damaged numbers and code points no longer throw or give `NaN`.
- fontc and fontTools, when allowed, get the project's default master, not its first.

Native code:

- `DUCTUS_CORE_SANITIZE` covers the kernels; it had only covered their test program.
- `ductus::AnchorNode` in the native bridge has the layout of glyphometry's `gm_anchor_t`. Its degree was one byte instead of four.

### project

- Node.js 22 is the oldest version supported; Node.js 20 no longer gets fixes.
- The MCP server uses zod 4, which closes [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), and the SDK's `registerTool`.
- The feature compiler, validator, font engine, UFO reader, MCP server and native bindings are split into modules with one task each, listed in [architecture](docs/architecture.md). The public interfaces are unchanged.
- All packages have one version. `npm run check` compares it, file names, links in the documentation, imports between packages, types, the embedded WebAssembly module and the tests.
- The specification lists what works and what is not built yet.

### tests

Compiled fonts are compared with fontTools and HarfBuzz and, with `GLYPHOMETRY_BUILD_DIR` set, with glyphometry's readers and its shaper. There are 162 tests in five packages, and native ones for the kernels and the bridge.
