# Illustrator-Native Spectrum UI Kit

A core requirement of **Glyphometry Studio** is that its panels look and behave like an official Adobe Illustrator workspace feature — never like a generic web page dropped into a sidebar.

## 1. Four-Theme Automatic Synchronization

Illustrator exposes its current interface brightness via `CSInterface.getHostEnvironment().appSkinInfo.panelBackgroundColor.color` and fires `com.adobe.csxs.events.ThemeColorChanged` whenever the user changes **Preferences → User Interface → Brightness**.

Our token engine (`packages/panel/src/styles/illustrator-spectrum.css`) maps the panel background luminance to exact Illustrator theme tokens:

| Illustrator Theme | Panel Surface | Elevated / Well | Border | Primary Text | Accent (Spectrum Blue) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Darkest** | `#262626` | `#1e1e1e` | `#3a3a3a` | `#e3e3e3` | `#2680eb` |
| **Medium Dark** | `#383838` | `#2c2c2c` | `#4d4d4d` | `#e3e3e3` | `#2680eb` |
| **Medium Light** | `#b8b8b8` | `#a6a6a6` | `#949494` | `#1e1e1e` | `#1473e6` |
| **Lightest** | `#f0f0f0` | `#e2e2e2` | `#d0d0d0` | `#222222` | `#1473e6` |

## 2. Illustrator Compact Inspector Density

Unlike web apps, Illustrator panels use high information density:
- **Font scale:** `11px` UI labels, `10px` uppercase section headers, `11px` tabular-nums monospace for coordinates/UPM/kerning values.
- **Control height:** `22px` numeric scrubbers and inputs, `24px` action buttons, `28px` panel header / tab strip.
- **Borders & Radii:** Crisp `1px` hairlines, `3px` corner radius on controls, zero heavy drop shadows.
- **Scrubbable numeric inputs:** Every metric (LSB, RSB, Advance, Kerning, Axis weight) supports arrow-key stepping (`±1`, `Shift ±10`) just like Illustrator's Properties panel.

## 3. Dockable Panel Suite

The CEP manifest registers a cohesive workspace with six focused views accessible via Illustrator's compact icon rail:
1. **Glyphs** — Unicode grid, status indicators, master selector, instant pull/push from active artboard.
2. **Inspector** — Live Bézier outline canvas, node/handle overlay, winding direction arrows, extrema & stem QA.
3. **Kerning** — Interactive text proofing line, live spacing/kerning pair table, class kerning groups (`@L_*` / `@R_*`).
4. **Masters** — Variable font axes (`wght`, `wdth`, `opsz`, `slnt`), live interpolation preview slider, contour compatibility check.
5. **OpenType** — Adobe `.fea` editor, auto-feature toggles (`liga`, `kern`, `smcp`, `ss01`, `mark`), live compilation log.
6. **Export** — Preflight checklist, format toggles (OTF, TTF, Variable TTF, WOFF2, UFO v3), hinting options (`ttfautohint` / `psautohint`).
