# mcp server

`@ductus/mcp-server` offers a Ductus project and the panel in Illustrator to MCP clients, over standard input and output. The panel connects to it by itself, over a WebSocket on `127.0.0.1`.

One panel is connected at a time, the one that came first. A second Illustrator gets in when the panel of the first is closed or no longer answers. The panel gives the token of the server as a WebSocket protocol, `ductus.token.…`, next to `ductus`, with which the server answers. Panel and server come from the same version.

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
| `DUCTUS_WS_PORT` | automatic (`0`) | Port for the panel. When unset, the server picks a free port and writes a discovery file under `Ductus/Bridge` with a per-server token that the panel reads automatically. The panel of Ductus 0.3.1 and earlier cannot do that and does not connect., and the server says so when it is called. |
| `DUCTUS_WS_TOKEN` | random | Optional shared token overriding the generated per-server token. There is always one; an empty value counts as none given. |
| `FONTC_BIN` | `fontc` | The program that `studio_compile_fontc` runs |
| `DUCTUS_NATIVE` | on | `0` turns the C++ kernels off |

## designing a font

A client can make a font from nothing and hand it to Illustrator:

1. `studio_new_font` with a name and vertical metrics.
2. `studio_set_glyphs` with an outline for each letter, as SVG path data in font units with y upwards. The answer has bounds, sidebearings, stem widths and problems.
3. `studio_preview` with some text. It returns a picture: numbers do not show whether a letter looks right.
4. Anchors on letters and marks, then `studio_build_composites` for accented letters.
5. `studio_set_kerning_class` and `studio_set_kerning`, or `studio_auto_space` and `studio_auto_kern`.
6. For a variable font `studio_set_design_space`, and every glyph again for each further master.
7. `studio_audit_project`, then `studio_compile_all`.
8. `illustrator_send_font` draws the glyphs on artboards, to be worked on by hand. `illustrator_read_font` brings them back.

[`examples/muhur/muhur.mjs`](../examples/muhur/muhur.mjs) does all of it. It is Mühür, a typeface of 131 glyphs with a weight axis that a client designed in this way.

## tools

The server keeps one project in memory, and the project and export tools work on it. An operation that fails is returned as a tool error with its reason, and changes nothing. The server ends with its client.

With the panel connected; a call waits up to twelve seconds for it:

- `illustrator_status`: connection, active document, artboards, layers and metric guides.
- `illustrator_pull_selection`: stores the selected paths in a glyph, in font units and PostScript direction. Accepts optional `advanceWidth` (keeps the existing glyph's width when omitted, or defaults to 600 for a new glyph) and `masterId` (targets a non-default master layer).
- `illustrator_send_font`: the project to the panel, and its glyphs onto artboards of the open document.
- `illustrator_read_font`: the panel's project, with what is drawn on the artboards.

To design:

- `studio_new_font`, `studio_set_font_info`: names, credits and vertical metrics.
- `studio_set_design_space`: axes, masters and named instances.
- `studio_set_glyphs`, `studio_get_glyphs`, `studio_delete_glyphs`: outlines, widths, code points, anchors, components and metrics keys, in any master.
- `studio_set_feature`: an OpenType feature on or off, or its code by hand.
- `studio_auto_space`, `studio_auto_kern`: sidebearings and kerning from the shapes.
- `studio_preview`: text in the font as a PNG, in any master or place in the design space.

On the project:

- `studio_open_font`: opens `.otf`, `.ttf`, `.woff`, `.woff2`, `.glyphs`, `.glyphspackage`, `.ufo` or `.designspace` as the project, with a list of what could not be read.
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
- `studio_compile_all`: TTF, OTF, WOFF2, variable TTF, OTF and WOFF2, UFO, and `.glyphs`.
- `studio_compile_fontc`: the UFO sources compiled with an installed `fontc`.
