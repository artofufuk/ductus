# mcp server

`@ductus/mcp-server` offers a Ductus project and the panel in Illustrator to MCP clients, over standard input and output. The panel connects to it by itself, over a WebSocket on `127.0.0.1`.

## configuration

As in [`examples/mcp/stdio.json`](../examples/mcp/stdio.json):

```json
{
  "mcpServers": {
    "ductus": {
      "command": "node",
      "args": ["/absolute/path/to/ductus/packages/mcp-server/dist/index.js"]
    }
  }
}
```

These environment variables are optional:

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `DUCTUS_WS_PORT` | `47831` | Port for the panel. The panel uses the default. |
| `FONTC_BIN` | `fontc` | The program that `studio_compile_fontc` runs |
| `DUCTUS_NATIVE` | on | `0` turns the C++ kernels off |

## tools

The server keeps one project in memory, and the project and export tools work on it. An operation that fails is returned as a tool error with its reason.

With the panel connected:

- `illustrator_status`: connection, active document, artboards, layers and metric guides.
- `illustrator_pull_selection`: stores the selected paths in a glyph, in font units and PostScript direction.

On the project:

- `studio_open_ufo`: loads a UFO 3 directory as the project.
- `studio_get_project`: metadata, axes, masters, glyphs, kerning and features.
- `studio_audit_project`: geometry and master compatibility, for all glyphs or one.
- `studio_fix_outline`: corrects contour direction and adds missing extremes.
- `studio_set_metrics`: sidebearings of a glyph, or metrics keys across the project.
- `studio_build_composites`: accented glyphs from anchors.
- `studio_set_kerning`, `studio_set_kerning_class`: kerning pairs and classes.
- `studio_generate_features`: the project's feature code.
- `studio_interpolate`: a glyph, or a static project, at a place in the design space.

To disk:

- `studio_export_ufo`: UFO 3 and `.designspace` sources.
- `studio_compile_ttf`: a TTF with the built-in compiler, and its report.
- `studio_compile_all`: TTF, OTF, WOFF2, variable TTF and WOFF2, and UFO.
- `studio_compile_fontc`: the UFO sources compiled with an installed `fontc`.
