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

### checks
- compiled fonts are cross-checked with fonttools (test-only) and, when `GLYPHOMETRY_BUILD_DIR` is set, with glyphometry's readers and its shaper (ligatures, kerning and stacked marks set as harfbuzz sets them).
- 122 tests across native-core, compiler and font-engine.
