# mcp server (`@ductus/mcp-server`)

the local mcp server exposes a stdio endpoint connecting clients to:

1. the live adobe illustrator cep panel over localhost websocket (`ws://127.0.0.1:47831`).
2. the `@ductus/font-engine` ufo v3 and `.designspace` pipeline.
3. optional local `glyphometry-mcp` and `fontc` binaries.

## configuration

see [`examples/mcp/stdio.json`](../examples/mcp/stdio.json):

```json
{
  "mcpServers": {
    "ductus": {
      "command": "node",
      "args": ["/absolute/path/to/ductus/packages/mcp-server/dist/index.js"],
      "env": {
        "GLYPHOMETRY_MCP_BIN": "/absolute/path/to/glyphometry/build/glyphometry-mcp",
        "FONTC_BIN": "fontc",
        "DUCTUS_WS_PORT": "47831"
      }
    }
  }
}
```

## exposed tools

- `ductus_status`: returns websocket connection status and active illustrator document info.
- `ductus_pull_selection`: reads selected illustrator paths as a normalized `IllustratorDrawing`.
- `ductus_pull_artboards`: extracts all glyph artboards from the active document.
- `ductus_sync_guides`: updates locked metric guides (`Ductus_Metrics`) on the active artboard.
- `ductus_export_ufo`: writes ufo v3 and `.designspace` sources to disk.
- `ductus_compile_font`: compiles ufo / designspace sources to `.ttf`, `.otf`, or `.woff2`.
