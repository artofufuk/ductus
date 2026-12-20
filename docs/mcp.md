# Unified MCP Server (`@glyphometry-studio/mcp-server`)

The MCP server exposes a single `stdio` endpoint for AI agents (Claude Opus, Antigravity, Cursor, Claude Desktop) that unifies:
1. **Live Illustrator Document Bridge** (via local WebSocket connected to the CEP panel + ExtendScript/C++ host).
2. **UFO v3 & Font Engine Operations** (direct project read/write, metrics, kerning classes, OpenType `.fea`, QA audits).
3. **`glyphometry-mcp` Backend Integration** (forwards geometry inspection, checked exports, variation join checks, and proof rendering to your local `glyphometry-mcp` binary when configured).

## Configuration

See [`examples/mcp/stdio.json`](../examples/mcp/stdio.json):

```json
{
  "mcpServers": {
    "glyphometry-studio": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/glyphometry-studio/packages/mcp-server/dist/index.js"],
      "env": {
        "GLYPHOMETRY_MCP_BIN": "/ABSOLUTE/PATH/TO/glyphometry/build/glyphometry-mcp",
        "FONTC_BIN": "fontc",
        "GLYPHOMETRY_STUDIO_WS_PORT": "47831"
      }
    }
  }
}
```

## Exposed MCP Tools

### Illustrator Live Document Tools
- `illustrator_status` — Check whether Adobe Illustrator panel is connected and return active document, artboard, and guide metrics.
- `illustrator_pull_selection` — Extract selected vector paths from Illustrator as `glyphometry`-compatible `pathPoints` normalized to UPM coordinates.
- `illustrator_push_glyph` — Write a glyph's contours from the font project back onto the active Illustrator artboard for manual refinement.
- `illustrator_sync_guides` — Read or create baseline, x-height, cap-height, ascender, and descender guides in Illustrator.

### Project, Metrics, Kerning & OpenType Tools
- `studio_open_project` / `studio_get_project` — Load or inspect the current UFO v3 / `.designspace` project.
- `studio_upsert_glyph` — Add or update a glyph (contours, advance width, sidebearings, anchors, components) with automatic winding & extrema audit.
- `studio_audit_glyph` — Run full geometric QA (winding order, missing extrema, open paths, self-intersection risk, bounding box, master compatibility).
- `studio_set_kerning` — Create or update pair or class-based kerning values.
- `studio_set_opentype_features` — Update or auto-generate Adobe `.fea` feature code (`liga`, `smcp`, `locl`, `mark`, `ss01`).
- `studio_export_ufo` — Write a clean, Git-friendly UFO v3 directory + `.designspace` manifest.
- `studio_compile_font` — Compile the project via `fontc` (OTF/TTF/Variable) or `glyphometry-mcp` with preflight report.
