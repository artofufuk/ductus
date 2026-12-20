# contributing

engineering conventions for `ductus`.

## guidelines

1. **native illustrator styling:** components in `packages/panel` use the css tokens and controls in `packages/panel/src/styles/illustrator-spectrum.css` and follow illustrator's host interface brightness.
2. **lossless geometry interchange:** path payloads across `packages/host-jsx`, `packages/native-bridge`, and `packages/mcp-server` stay compatible with `artofufuk/glyphometry`'s drawing schema (`origin`, `unitsPerPoint`, `yDown`, `paths[].pathPoints[]`) and c11 `gm_anchor_t`.
3. **shared schema ownership:** define domain types in `packages/shared/src/types.ts` before consuming them in `compiler`, `font-engine`, `panel`, or `mcp-server`.
4. **standard source storage:** saved projects serialize to ufo v3 (`.ufo`) and `.designspace` for compatibility with `fontc`, `fonttools`, and standard font pipelines.
5. **pure browser-safe core:** `@ductus/font-engine` and `@ductus/compiler` main entry points must not import node built-ins; filesystem helpers live under `@ductus/font-engine/node`.

## checks

```sh
npm run typecheck
npm run build
npm test
cmake -S packages/native-bridge -B packages/native-bridge/build -DCMAKE_BUILD_TYPE=Release
cmake --build packages/native-bridge/build --parallel 4
```
