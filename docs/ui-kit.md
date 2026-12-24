# ui kit

The panel looks like one of Illustrator's own, in each of its four brightness settings.

## theme

`packages/panel/src/lib/cep.ts` reads the panel color of the host from `appSkinInfo` at startup and again on every `com.adobe.csxs.events.ThemeColorChanged`. Its luminance picks one of the four themes in `packages/panel/src/styles/illustrator-spectrum.css`; the panel surface, wells and borders then take shades of the exact host color.

| Theme | Panel | Well | Control | Border | Text | Accent |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Darkest | `#323232` | `#292929` | `#242424` | `#202020` | `#e0e0e0` | `#4b9cf5` |
| Medium dark | `#535353` | `#474747` | `#3e3e3e` | `#383838` | `#e4e4e4` | `#4b9cf5` |
| Medium light | `#b8b8b8` | `#ababab` | `#c6c6c6` | `#949494` | `#1f1f1f` | `#1473e6` |
| Lightest | `#f0f0f0` | `#e4e4e4` | `#ffffff` | `#cfcfcf` | `#222222` | `#1473e6` |

## layout

- **Top bar:** the `Show:` menu with the character ranges, the code point under the pointer, and the panel menu.
- **Glyph sheet:** six columns of white cells with sidebearings, baseline and the drawn outline.
- **Footer:** the status line on the left; add a character, sync, live type, kerning and export TTF on the right.
- **Drawer:** kerning, font info and OpenType, or export and preflight. The panel widens from 360 to 620 px while one is open.

Controls have 2 px corners, scroll bars are 15 px wide with arrows, and text is 11 px for the most part, never in capitals only.
