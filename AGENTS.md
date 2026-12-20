# development guide

Technical conventions for working on `ductus`.

## architecture rules

1. **Spectrum UI tokens only:** All components in `packages/panel` must use CSS variables defined in `packages/panel/src/styles/illustrator-spectrum.css`. Keep controls compact and verify all four themes (`darkest`, `medium-dark`, `medium-light`, `lightest`).
2. **Lossless `glyphometry` interchange:** Path payloads across `packages/host-jsx`, `packages/native-bridge`, and `packages/mcp-server` must remain compatible with `artofufuk/glyphometry`'s `drawing` schema (`origin`, `unitsPerPoint`, `yDown`, `paths[].pathPoints[]`) and C11 `gm_anchor_t`.
3. **Shared schema ownership:** Define domain types in `packages/shared/src/types.ts` before consuming them in `font-engine`, `panel`, or `mcp-server`.
4. **Standard source storage:** Persisted font projects must serialize cleanly to UFO v3 (`.ufo`) and `.designspace` so they remain compatible with `fontc`, `fontTools`, and standard font editors.
5. **MCP parity:** New editing or inspection operations added to `font-engine` or `host-jsx` should be exposed through `packages/mcp-server/src/index.ts`.

## verification

```sh
npm run typecheck
npm run build
cmake -S packages/native-bridge -B packages/native-bridge/build -DCMAKE_BUILD_TYPE=Release
cmake --build packages/native-bridge/build --parallel 4
```

## next targets

1. **HarfBuzz WASM shaping (`packages/panel`):** Replace the canvas text fallback in the Kerning tab with `harfbuzzjs` for real GSUB/GPOS shaping, ligatures, and bidirectional text.
2. **`glyphometry-mcp` stdio proxy (`packages/mcp-server`):** Spawn `GLYPHOMETRY_MCP_BIN` as a persistent child process and forward `inspect_glyph`, `check_masters`, `space_text`, `preflight_export`, and `export_checked`.
3. **Illustrator C++ SDK integration (`packages/native-bridge`):** Wire `AIPathSuite` and `AINotifierSuite` listeners to stream live anchor edits to the CEP panel.
4. **Master compatibility inspector (`packages/font-engine`, `packages/panel`):** Add node-to-node correspondence overlays and automatic start-point and winding alignment across variable masters.
5. **Direct canvas manipulation (`packages/panel`):** Support interactive dragging of anchors, kerning pairs, and metric guides in the Inspector and Kerning views.
