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

The panel is grey throughout. What is selected, active or wrong stands out by being lighter or darker, never by a hue: an error is white, a warning light grey. In the kerning stage the band between two letters is darker where they are moved together than where they are moved apart.

## icons

![every icon of the panel, enlarged on its grid](icons.svg)

The drawings are in `packages/panel/src/components/icon-paths.ts`, and `Icon` and `FieldIcon` in `packages/panel/src/components/Icons.tsx` put them on the screen. All follow one set of rules, so that they pass for Illustrator's own:

- **Grid:** one unit is one pixel. Icons of buttons have a 14 px box, those before a number field 18 px. Both have a middle pixel, so that what is symmetrical is so exactly.
- **Line:** 1 px, through the middle of a pixel, with flat ends. Solid boxes have corners of half a pixel. These are the measures of Illustrator's own icons. Nothing is scaled, and lines are sharp on every screen.
- **Color:** `currentColor` alone, so that an icon takes the color of its button, also when that is hovered, active or disabled.
- **Parts:** a small square is an anchor point, a dashed line a guide, a solid triangle a direction or distance.
- **Meaning:** what Illustrator has a symbol for gets that symbol, drawn anew: aligning, reflecting, path direction, kerning, tracking, scaling, shearing, variable fonts, ligatures, locking, deleting, exporting. Adobe's own artwork is not in this repository.

Fields for vertical metrics show the letter that the metric is about, with a solid line at the height that the field sets. Fields for spacing show the class of letter, `H`, `O` or `A`, between its sidebearings.

`npm run icons --workspace=@ductus/panel` draws the sheet above again; it opens in Illustrator with a named group for each icon. The icons that Illustrator shows for collapsed panels are in `cep/icons`, 23 px and `@2X`, and are the `outline` and `spacing` drawings.

## layout

- **Top bar:** the `Show:` menu with the character ranges, the code point under the pointer, and the panel menu.
- **Glyph sheet:** six columns of white cells with sidebearings, baseline and the drawn outline.
- **Footer:** the status line on the left; add a character, sync, live type, kerning and export TTF on the right.
- **Drawer:** kerning, font info and OpenType, or export and preflight. The panel widens from 360 to 620 px while one is open.

Below about 350 px the buttons of a footer stand in two rows of the same length (`ToolbarFooter`), so that none is cut off. Messages take the place of the code point in the top bar for four seconds.

Controls have 2 px corners, scroll bars are 15 px wide with arrows, and text is 11 px for the most part, never in capitals only.
