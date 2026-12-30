# specification

What Ductus does today, where it does it, and what is not built yet. The interfaces are in the [engine API](engine-api.md).

## in Illustrator

| Area | What works |
| :--- | :--- |
| Glyph sheet | The whole font, the drawn glyphs or one of 21 Unicode ranges, each glyph drawn with its sidebearings and baseline. Color labels, leaving out and deleting work on several letters at once. Any character can be added by typing it, its glyph name or `U+XXXX`, and accented/Turkish composites can be generated in one click (`Build Accents`). |
| Artboards | Script- and proportion-aware vertical-rectangle artboards, packed in compact rows with metric guides and a faint reference character in a font that has its script. Dynamic left/right auto-fit expands artboards as you draw and reflows neighbor artboards without overlap (toggleable via the lock icon). In a new document the usual letters have fixed places, and `Arrange Artboards` gives them to any other. A font with more than 1,000 glyphs is shown in parts. |
| Spacing panel | Detachable `Spacing` CEP panel (`LSB`, `RSB`, `W`) synced live with the active glyph, supporting Glyphs-style metrics keys (`=H`, `=O*0.95`, `=\|n`), one-click optical auto-spacing, and artboard width locking. |
| Sync & Live type | Paths on visible, unlocked layers are read back every time the document changes, with the width that its baseline guide gives. The font is compiled to Adobe's fonts folder after each sync, so the type tool can set it at once. |
| Kerning | The pair that is worked on with its picture and value, the list of pairs, and classes behind a button, for each master; classes made of letters that look alike, exceptions to them, optical automatic kerning; the kerning stage below the letters or as a panel, where pairs are dragged. |
| Masters | One column with the family, the master and its place, and heights, axes and styles below. Masters from Thin to Black, condensed, expanded and italic, drafted from the letters that are drawn, each on an Illustrator layer of its own; weight, width, italic angle, stem thickness and vertical metrics of each; axes with their ends; named styles with a preview. |
| Outline panel | Stem weight, scale, slant, rotation, alignment, direction and extremes for one letter or all, with their widths, anchors and accents, written to the artboard at once and undone with it. Overlap removal, `Outline Stroke` and `Simplify` are Illustrator's own commands. Stem widths of the glyph beside those usual in the font. |
| Saving | Kerning, groups, features, names, metrics keys, anchors, composites and other masters are kept in the metadata of the `.ai` file, and are back when it is opened. From 2000 glyphs on they are kept in parts of 256 glyphs, and an edit writes one of them. |
| Projects | The whole font as a `.ductus` [file](project-file.md), with earlier versions and copies for recovery. |
| Hinting stage | Zones, stems and corrections beside a preview of the TrueType instructions, in the stage below the letters and for the same letters as the kerning. |
| Notes | What the team says about a letter, with name and time, answers, and whether it is settled. Kept in the project file, and in no font. |
| Problems | One row for each kind of problem in a letter, in plain words, that leads to the letter. |
| Ductus Info | Overview, what is new in each release, a quick guide and the shortcuts, and a notice of new releases in the corner of the panel. |
| Font info & FEA | Names, vertical metrics, embedding permission and PANOSE, editable custom OpenType FEA, and live compiled FEA preview. |
| Automation | Through the [MCP server](mcp.md) a client can design a font from nothing, look at it, and draw it on artboards, where it can be edited by hand and read back. |
| Export and preflight | `TTF`, `OTF (CFF)`, `WOFF2`, `Variable TTF`, `Variable OTF`, `.designspace`, opening fonts and sources, character sets to keep a font small, a live proof with switches for OpenType features in which letters that are not drawn yet are light grey, and preflight diagnostics with one-click `Fix` / `Fix All` outline repair. |

## in the engine and the MCP server

| Area | What works |
| :--- | :--- |
| Outlines | Lines, quadratic and cubic curves; contour direction, extremes, exact bounds, splitting and deleting nodes |
| Glyphs | Several code points per glyph, unencoded glyphs, AGL and `uniXXXX` names, glyphs kept out of the font |
| Spacing | Sidebearings, metrics keys (`=H`, `=O*0.95`, `=\|n`), kerning pairs and classes, for every master |
| Composites | Components with any affine transform, accented letters of Latin-1 and Latin Extended-A built from anchors |
| Design space | Axes, masters and instances, compatibility checks, interpolation as in the compiled font, drafts in another weight, width or slant with the same points |
| Features | Generated `locl`, `liga`, `dlig`, `smcp`, `c2sc`, `ss01` to `ss20`, `frac`, `case`, `tnum`, `onum`, `sups`, `subs`, `ordn`, `zero`, `kern`, `mark` and `mkmk`, with hand-written feature code beside them |
| Fonts | TTF, OTF with CFF outlines, WOFF2, and variable TTF, OTF and WOFF2 (`fvar`, `avar`, `gvar` or `CFF2`, `HVAR`, `VVAR`, `MVAR`, `STAT`) with kerning and marks that vary, whole or as a subset, each checked by the built-in validator |
| Sources | UFO 3, `.designspace` and `.glyphs` (version 3), read and written; `.glyphspackage` and `.glyphs` versions 1 and 2, read |
| Color fonts | Fill colors, linear, radial and sweeping gradients and blend modes as `COLR` layers with a `CPAL` palette, static and variable |
| Hinting | Stem hints and alignment zones in CFF fonts, instructions for the height of letters in TrueType fonts, measured or set for each master, also in variable fonts, with corrections for single letters and sizes |
| Vertical text | Heights and origins of letters in every master, for text from top to bottom |
| Smart parts | Parts of letters with axes of their own, drawn as further glyphs |
| Finished fonts | OTF, TTF, WOFF, WOFF2 and variable fonts open with outlines, components, kerning, anchors, substitutions, names and masters |
| Preflight | Open contours, direction, extremes, points off the grid, empty segments, self-intersections, missing component bases, masters that do not match |

## not built yet

- Drawing two masters side by side: the artboards show one at a time, with others faint behind it.
- `SVG ` glyphs, layers of color glyphs that are cut out of each other, and corners of smart parts (two axes at their ends at once).
- A preview of PostScript hints in pixels: the one in the panel runs the TrueType instructions.
- Boolean operations outside Illustrator: the panel removes overlaps with Pathfinder, the engine and the MCP server cannot.
- The closed formats of FontLab, FontForge and FontCreator. What an opened file has beyond a project is listed when it is opened.
- Contextual alternates and a few other statements of the feature language, listed in the [engine API](engine-api.md).

## what it builds on

| Project | Role |
| :--- | :--- |
| [glyphometry](https://github.com/artofufuk/glyphometry) | The drawing schema that paths travel in. Its tools read, measure and shape compiled fonts in the tests. |
| [React](https://react.dev) and [Vite](https://vite.dev) | The panel and its build |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | The protocol of the MCP server |
| [fontc](https://github.com/googlefonts/fontc) and [fontTools](https://github.com/fonttools/fonttools) | Only when an export allows outside compilers, for what the built-in one cannot do. The tests compare with fontTools and [HarfBuzz](https://github.com/harfbuzz/harfbuzz). |
