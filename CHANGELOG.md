# changes

## 0.2.0 (unreleased)

### built-in compiler, no python needed
- export `.ttf`, `.otf` (cff), `.woff2` and variable `.ttf` / `.woff2` with the in-house compiler. fontc and fonttools run only when a caller opts in with `externalForUnsupportedFeatures: true`.
- hot paths (glyf and cff encoding, outline conversion, winding, self-intersection, iup optimization of gvar deltas) run in a c++20 core compiled to webassembly, with byte-identical typescript fallbacks.
- variable truetype: gvar with iup-optimized deltas, mvar for font-wide metrics, components whose transform differs between masters outlined, mark anchors that move between masters.
- woff2 with the glyf transform for smaller files.

### opentype features from feature code
- gsub: single, multiple, alternate, ligature, contextual and chained rules, named lookups, `aalt`, reverse chaining.
- gpos: single, pair (values for both glyphs), contextual, mark, mark-to-mark and cursive attachment; mark filtering sets, attachment types and `GlyphClassDef`.
- glyph ranges and cids; lookups past 64 kb are split into subtables and extensions; cmap format 4 stays valid for large character sets.

### new in this release
- **subsetting:** `subset: { codepoints, glyphs, keepFeatures }` on `compileTTF`, `compileOTF`, `compileVariableTTF` and the font engine exporters. keeps components and every glyph gsub can reach, prunes kerning, anchors and feature rules without leaving empty lookups or classes, and reports unknown names and unmapped code points.
- **validation:** `validateFont(bytes)` checks a compiled font's structure (directory, checksums, head, maxp, hhea/hmtx, loca/glyf, cff, cmap, name, os/2, post, gdef, gsub, gpos) without throwing on hostile input. every compile runs it and puts the result in `report.validation`; pass `validate: false` to skip.
- **fix:** variable fonts carried the default master's `head.checkSumAdjustment` into the table checksum, so their head checksum and checksum adjustment were wrong. found by the new validator.

### fixes
compiled fonts:
- advances over 65535 wrapped around, and metrics, kerning and offsets out of range were changed without a word; all are put within their limits and reported.
- components that a `glyf` record cannot refer to (a scale of 2 or more, an offset beyond int16, a cycle, a glyph that is not exported) are drawn as outlines; they were misplaced, missing or refused by rasterizers.
- turned components get the bounding box of their points; it was up to 41 percent too large, and so were the side bearings and extremes that follow from it.
- glyph names that postscript does not allow, name records over 64 kb, code points used twice or outside unicode are replaced or left out, with a warning. more than 65535 glyphs is an error.
- in a subset, marks of a `markClass` took the anchors of others when some of the class were left out.
- a curve tolerance that is not a positive number is replaced by the default in variable fonts too.

design space previews:
- `interpolateGlyph` and `instantiateProject` use the compiler's variation model; with masters between or beside the corners they were off by up to 165 units.

ufo and designspace:
- masters whose names give the same file name no longer overwrite each other.
- the line gap survives a round trip.
- quadratic contours keep the on-curve points that ufo files leave out, and contours of off-curve points alone are read.
- character references, `>` in attributes and escaped file names are read; damaged numbers and code points no longer throw or give `NaN`.
- fontc and fonttools, when allowed, get the project's default master, not its first.

### inside
- the feature compiler, validator, font engine, ufo reader, mcp server and native bindings are split into modules with one task each, listed in [architecture](docs/architecture.md). the public interfaces are unchanged.
- all formats go through one compile pipeline, feature code and project data share the layout encoders, and the c++ kernels share one description of an outline.
- stricter typescript and c++ warnings, a check of package boundaries and import cycles, and `npm run check` for all of it.

### checks
- compiled fonts are cross-checked with fonttools (test-only) and, when `GLYPHOMETRY_BUILD_DIR` is set, with glyphometry's readers and its shaper (ligatures, kerning and stacked marks set as harfbuzz sets them).
- 158 tests across native-core, compiler, font-engine and the mcp server.
