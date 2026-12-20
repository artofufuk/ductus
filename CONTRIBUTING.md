# contributing

Technical conventions for working on `ductus`.

## architecture rules

1. **Illustrator Spectrum styling:** All components in `packages/panel` should use the CSS variables and controls defined in `packages/panel/src/styles/illustrator-spectrum.css` and adapt to Illustrator's interface brightness.
2. **Lossless `glyphometry` interchange:** Path payloads across `packages/host-jsx`, `packages/native-bridge`, and `packages/mcp-server` must remain compatible with `artofufuk/glyphometry`'s `drawing` schema (`origin`, `unitsPerPoint`, `yDown`, `paths[].pathPoints[]`) and C11 `gm_anchor_t`.
3. **Shared schema ownership:** Define domain types in `packages/shared/src/types.ts` before consuming them in `compiler`, `font-engine`, `panel`, or `mcp-server`.
4. **Standard source storage:** Persisted font projects must serialize cleanly to UFO v3 (`.ufo`) and `.designspace` so they remain compatible with `fontc`, `fontTools`, and standard font pipelines.
5. **MCP parity:** Editing and inspection operations added to `font-engine` or `host-jsx` should be exposed through `packages/mcp-server/src/index.ts`.

## verification

```sh
npm run typecheck
npm run build
npm test
cmake -S packages/native-bridge -B packages/native-bridge/build -DCMAKE_BUILD_TYPE=Release
cmake --build packages/native-bridge/build --parallel 4
```
