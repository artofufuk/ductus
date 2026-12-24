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

## tools

the server keeps one active project in memory; the project and export tools work on it. an operation that fails is returned as a tool error with its reason.

with the illustrator panel connected:

- `illustrator_status`: connection, active document, artboards, layers and metric guides.
- `illustrator_pull_selection`: stores the selected paths into a glyph, in font units and postscript direction.

on the project:

- `studio_open_ufo`: loads a ufo v3 directory as the active project.
- `studio_get_project`: metadata, axes, masters, glyphs, kerning and features.
- `studio_audit_project`: geometry and master compatibility checks, for all glyphs or one.
- `studio_fix_outline`: corrects contour direction and adds missing extrema.
- `studio_set_metrics`: sidebearings of a glyph, or metrics keys across the project.
- `studio_build_composites`: accented and composite glyphs from anchors.
- `studio_set_kerning`, `studio_set_kerning_class`: kerning pairs and classes.
- `studio_generate_features`: the project's opentype feature code.
- `studio_interpolate`: a glyph, or a static project, at a location in the design space.

to disk:

- `studio_export_ufo`: ufo v3 and `.designspace` sources.
- `studio_compile_ttf`: one `.ttf` with the built-in compiler, and its report.
- `studio_compile_all`: ttf, otf, woff2, variable ttf and woff2, and ufo.
- `studio_compile_fontc`: ufo sources compiled with an installed `fontc`.
