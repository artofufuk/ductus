# Illustrator Spectrum UI Kit

Ductus panels are styled to match native Adobe Illustrator workspace panels across all interface brightness settings.

## four-theme synchronization

Illustrator exposes its panel background color through `CSInterface.getHostEnvironment().appSkinInfo.panelBackgroundColor.color` and emits `com.adobe.csxs.events.ThemeColorChanged` when the user updates Preferences > User Interface > Brightness.

`packages/panel/src/styles/illustrator-spectrum.css` maps host luminance to exact Illustrator theme tokens:

| Illustrator Theme | Panel Surface | Well | Border | Primary Text | Accent |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Darkest | `#262626` | `#1d1d1d` | `#3a3a3a` | `#e3e3e3` | `#2680eb` |
| Medium Dark | `#383838` | `#2e2e2e` | `#4d4d4d` | `#e6e6e6` | `#2680eb` |
| Medium Light | `#b8b8b8` | `#a8a8a8` | `#949494` | `#1c1c1c` | `#1473e6` |
| Lightest | `#f0f0f0` | `#e3e3e3` | `#d0d0d0` | `#222222` | `#1473e6` |

## inspector density

- **Typography:** `11px` UI labels, `10px` uppercase section headers, `11px` tabular monospace for coordinates, UPM, and kerning values.
- **Control heights:** `22px` inputs, `24px` buttons, `28px` panel header bar.
- **Chrome:** `1px` borders, `3px` corner radius, flat surfaces without drop shadows.

## panel modules

1. **Glyphs:** Unicode grid, status flags, master indicator, selection pull from active artboard.
2. **Inspector:** Outline canvas, node and handle overlays, metric guides, sidebearing fields, geometry QA summary.
3. **Kerning:** Live text proofing line, pair and class kerning table (`@MMK_L_*`, `@MMK_R_*`).
4. **Masters:** Variable font axes (`wght`, `wdth`, `opsz`, `slnt`), live axis sliders, Illustrator layer mapping.
5. **OpenType:** Adobe `.fea` editor and feature tag toggles (`kern`, `liga`, `locl`, `mark`).
6. **Export:** Compiler selection (`fontc`, `glyphometry`), autohinting options (`ttfautohint`, `psautohint`), UFO v3 export, and MCP bridge status.
