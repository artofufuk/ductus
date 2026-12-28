# ui kit

The panel looks like one of Illustrator's own, in each of its four brightness settings.

## theme

`packages/panel/src/lib/cep.ts` reads the panel color of the host from `appSkinInfo` at startup and again on every `com.adobe.csxs.events.ThemeColorChanged`. Its luminance picks one of the four themes in `packages/panel/src/styles/illustrator-spectrum.css`; the panel surface, wells and borders then take shades of the exact host color.

| Theme | Panel | Well | Control | Border | Text | Accent |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Darkest | `#323232` | `#292929` | `#242424` | `#202020` | `#e0e0e0` | `#8c8c8c` |
| Medium dark | `#535353` | `#474747` | `#3e3e3e` | `#383838` | `#e4e4e4` | `#8c8c8c` |
| Medium light | `#b8b8b8` | `#ababab` | `#c6c6c6` | `#949494` | `#1f1f1f` | `#6a6a6a` |
| Lightest | `#f0f0f0` | `#e4e4e4` | `#ffffff` | `#cfcfcf` | `#222222` | `#6a6a6a` |

The panel is grey but for warnings, which are yellow as in Illustrator's own panels: `--ai-warning` fills the triangle and `--ai-warning-text` is for codes and buttons. On the two light themes the triangle has a dark edge and the text is a dark yellow, so that both can be read. What is selected or active stands out by being lighter or darker, never by a hue, and an error is the lightest on dark panels and the darkest on light ones. In the kerning stage the band between two letters is darker where they are moved together than where they are moved apart.

## icons

![every icon of the panel, enlarged on its grid](icons.svg)

The drawings are in `packages/panel/src/components/icon-paths.ts`, and `Icon` and `FieldIcon` in `packages/panel/src/components/Icons.tsx` put them on the screen. All follow one set of rules, so that they pass for Illustrator's own:

- **Grid:** one unit is one pixel. Icons of buttons have a 13 px box, those before a number field 17 px. Both have a middle pixel, and every icon reaches as far to the left as to the right of it, and as far up as down. `packages/panel/test/icons.test.mjs` measures that, and that lines are in the middle of a pixel.
- **Line:** 1 px, through the middle of a pixel, with flat ends. Solid boxes have corners of half a pixel. These are the measures of Illustrator's own icons. Nothing is scaled, and lines are sharp on every screen.
- **Color:** `currentColor` alone, so that an icon takes the color of its button, also when that is hovered, active or disabled.
- **Parts:** a small square is an anchor point, a dashed line a guide, a solid triangle a direction or distance.
- **Meaning:** what Illustrator has a symbol for gets that symbol, drawn anew: aligning, reflecting, path direction, kerning, tracking, scaling, shearing, variable fonts, ligatures, locking, deleting, exporting. Adobe's own artwork is not in this repository.

Fields for vertical metrics show the letter that the metric is about, with a solid line at the height that the field sets. Fields for spacing show the class of letter, `H`, `O` or `A`, between its sidebearings.

`npm run icons --workspace=@ductus/panel` draws the sheet above again; it opens in Illustrator with a named group for each icon. The icons that Illustrator shows for collapsed panels are in `cep/icons`, 23 px and `@2X`, and are the `outline` and `spacing` drawings.

## layout

- **Top bar:** the `Show:` menu with the character ranges, the code point under the pointer, and the panel menu.
- **Glyph sheet:** columns of white cells with sidebearings, baseline and the drawn outline. A cell shows 1.1 em above the baseline and 0.46 em below it, and more for a letter that goes farther.
- **Footer:** icon buttons in the order of the work: which letters there are, their shapes, the room between them, trying them, the font as a whole, and at the right problems, sync and export.
- **Dialogs:** as Illustrator's Document Setup: the panel's surface, a thin frame around the options, square check boxes, and round buttons with the default one outlined twice as thick. Where to save is asked by the system's own dialog.
- **Drawer:** kerning, font info and OpenType, or export and preflight. The panel widens from 360 to 620 px while one is open.

A footer is always one row (`ToolbarFooter`). In a narrow panel the buttons move closer together, and then those with a `data-overflow` step back, the lowest number first; the menu in the corner of the panel has all of them. Messages take the place of the code point in the top bar for four seconds.

What is in one row stands on one line of text: rows are aligned by `baseline`, since the names and the numbers beside them have different typefaces. Menus (`lib/menu-place.ts`) are as wide as their longest entry and open where the panel has room.

Controls have 2 px corners, scroll bars are 15 px wide with arrows, and text is 11 px for the most part, never in capitals only.

## messages

What only informs goes to the status line. A window is for what stopped the work, what would be lost, and what the user has to decide, and it is Illustrator's own (`showAlert`, `askUser` in `lib/alert.ts`). Its title says what happened, in title case and without a full stop. The text says why and what to do, without error codes. A question says what happens with Yes and with No.

## brightness

Illustrator has four brightness settings, and the panel follows them. No style names a grey: `styles/themes.css` has a variable for each, called after its use and its value in the medium dark setting (`--ink-e4`, `--face-3e`, `--press-33`, `--line-66`), with a value for every setting. White sheets with black letters stay the same in all of them.
