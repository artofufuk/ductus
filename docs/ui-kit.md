# ui kit

ductus follows adobe illustrator's native panel anatomy and spectrum styling across all interface brightness settings.

## host theme synchronization

on startup, `packages/panel/src/lib/cep.ts` reads `appSkinInfo.panelBackgroundColor.color` from `CSInterface` and listens to `com.adobe.csxs.events.ThemeColorChanged`. `packages/panel/src/styles/illustrator-spectrum.css` maps host luminance to illustrator's panel surface, well, border, and control tokens:

| illustrator theme | panel surface | well | control | border | text | accent |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| darkest | `#323232` | `#262626` | `#2b2b2b` | `#1e1e1e` | `#e3e3e3` | `#2680eb` |
| medium dark | `#535353` | `#464646` | `#454545` | `#3b3b3b` | `#ececec` | `#2680eb` |
| medium light | `#b8b8b8` | `#a8a8a8` | `#c4c4c4` | `#949494` | `#1c1c1c` | `#1473e6` |
| lightest | `#f0f0f0` | `#e3e3e3` | `#ffffff` | `#d0d0d0` | `#222222` | `#1473e6` |

## panel anatomy

- **top bar:** `Show:` script filter dropdown (`AiMenuSelect`), live hover `U+XXXX` unicode readout, and native flyout menu (`≡`).
- **glyph sheet:** 6-column blank-first white metric grid showing dashed sidebearing/baseline guides and drawn outlines.
- **footer toolbar:** compact status readout on the left and borderless action icons on the right (`+`, sync, live type `T`, kerning `AV`, quick export `.ttf`).
- **right drawers:** expand horizontally to `620px` for `Kerning` (auto-generated pairs list + groups), `Font Info & OpenType`, and `Export & Preflight`.
- **controls:** `2px` control radius, `15px` illustrator scrollbars with top/bottom arrows, `11px-12px` regular/medium typography without uppercase tracking.
