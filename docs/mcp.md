# local MCP server (`@ductus/mcp-server`)

The MCP server exposes a stdio endpoint that connects local clients to:
1. The live Adobe Illustrator CEP panel over localhost WebSocket (`ws://127.0.0.1:47831`).
2. The UFO v3 and `.designspace` font engine.
3. Optional local `glyphometry-mcp` and `fontc` binaries.

## configuration

See [`examples/mcp/stdio.json`](../examples/mcp/stdio.json):

```json
{
  "mcpServers": {
    "ductus": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/ductus/packages/mcp-server/dist/index.js"],
      "env": {
        "GLYPHOMETRY_MCP_BIN": "/ABSOLUTE/PATH/TO/glyphometry/build/glyphometry-mcp",
        "FONTC_BIN": "fontc",
        "DUCTUS_WS_PORT": "47831"
      }
    }
  }
}
```

## tools

### Illustrator bridge
- `illustrator_status`: check panel connection and return active document, artboard, layers, and metric guides.
- `illustrator_pull_selection`: extract selected vector paths as `glyphometry`-compatible `pathPoints`, normalize to UPM, and store into a glyph.

### font project and compilation
- `studio_get_project`: inspect project metadata, axes, masters, glyph inventory, kerning pairs, and OpenType features.
- `studio_audit_glyph`: run geometric QA (open contours, zero-length segments, missing extrema, negative advance) and master compatibility checks.
- `studio_set_kerning`: add, update, or delete horizontal kerning pairs or class pairs.
- `studio_set_opentype_features`: create or update Adobe `.fea` feature blocks (`liga`, `kern`, `smcp`, `locl`, `ss01`, `mark`).
- `studio_export_ufo`: write a UFO v3 directory and `.designspace` manifest.
- `studio_compile_font`: export UFO v3 + `.designspace` and compile an OTF/TTF/variable font via `fontc`.
