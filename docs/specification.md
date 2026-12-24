# specification

What Ductus does today, where it does it, and what is not built yet. The interfaces are in the [engine API](engine-api.md).

## in Illustrator

| Area | What works |
| :--- | :--- |
| Glyph sheet | The whole font, the drawn glyphs or one of 21 Unicode ranges, each glyph drawn with its sidebearings and baseline. Any character can be added by typing it, its glyph name or `U+XXXX`. |
| Artboards | A click on a glyph opens its artboard or makes one, with metric guides and a faint reference character. |
| Sync | Paths on visible, unlocked layers are read back every time the document changes, with the artboard's width as the advance width. |
| Live type | The font is compiled to Adobe's fonts folder after each sync, so the type tool can set it at once. |
| Kerning | Pairs of the drawn glyphs and kerning groups; the selected pair is shown in an Illustrator document of its own. |
| Font info | Names and vertical metrics, and the generated feature code to read. |
| Export and preflight | TTF, the `.designspace` file, opening a UFO, a proof in three sizes and the list of diagnostics. The UFO folders themselves are written by the MCP server and by `@ductus/font-engine/node`; the panel saves only the `.designspace` file. |

## in the engine and the MCP server

| Area | What works |
| :--- | :--- |
| Outlines | Lines, quadratic and cubic curves; contour direction, extremes, exact bounds, splitting and deleting nodes |
| Glyphs | Several code points per glyph, unencoded glyphs, AGL and `uniXXXX` names, glyphs kept out of the font |
| Spacing | Sidebearings, metrics keys (`=H`, `=O*0.95`, `=\|n`), kerning pairs and classes |
| Composites | Components with any affine transform, accented letters of Latin-1 and Latin Extended-A built from anchors |
| Design space | Axes, masters and instances, compatibility checks, interpolation as in the compiled font |
| Features | Generated `locl`, `liga`, `dlig`, `smcp`, `c2sc`, `ss01` to `ss20`, `frac`, `case`, `tnum`, `onum`, `sups`, `subs`, `ordn`, `zero`, `kern`, `mark` and `mkmk`, with hand-written feature code beside them |
| Fonts | TTF, OTF with CFF outlines, WOFF2, and variable TTF and WOFF2 (`fvar`, `gvar`, `HVAR`, `MVAR`, `STAT`), whole or as a subset, each checked by the built-in validator |
| Sources | UFO 3 and `.designspace`, read and written |
| Preflight | Open contours, direction, extremes, points off the grid, empty segments, self-intersections, missing component bases, masters that do not match |

## not built yet

- Several masters in the panel: it draws and exports the default master. The engine and the MCP server handle design spaces.
- Kerning that differs between masters, `avar`, and variable fonts with CFF2 outlines.
- Hinting of any kind, colour fonts (`COLR`, `SVG `) and vertical metrics.
- Overlap removal and other boolean operations.
- Hand-written feature code when a UFO is opened: `features.fea` is written, but not read back into the project.
- Contextual alternates and a few other statements of the feature language, listed in the [engine API](engine-api.md).

## what it builds on

| Project | Role |
| :--- | :--- |
| [glyphometry](https://github.com/artofufuk/glyphometry) | The drawing schema that paths travel in. Its tools read, measure and shape compiled fonts in the tests. |
| [Spectrum CSS](https://github.com/adobe/spectrum-css) | Adobe's design tokens and controls, in the panel |
| [React](https://react.dev) and [Vite](https://vite.dev) | The panel and its build |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | The protocol of the MCP server |
| [fontc](https://github.com/googlefonts/fontc) and [fontTools](https://github.com/fonttools/fonttools) | Only when an export allows outside compilers, for what the built-in one cannot do. The tests compare with fontTools and [HarfBuzz](https://github.com/harfbuzz/harfbuzz). |
