# ductus

Ductus is an open-source font production plugin for Adobe Illustrator. It combines Illustrator's vector drawing surface with [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) for C++20 geometry analysis and [`googlefonts/fontc`](https://github.com/googlefonts/fontc) for OpenType and variable font compilation.

The extension UI follows Adobe Illustrator's Spectrum styling and adapts automatically to all four interface brightness levels (Darkest, Medium Dark, Medium Light, Lightest). A local Model Context Protocol (MCP) server exposes both the active Illustrator document and the font engine over stdio.

- [Specification](docs/SPECIFICATION.md): 12-module feature scope and open-source dependency map.
- [Architecture](docs/architecture.md): CEP panel, ExtendScript and C++ SDK bridge, UFO v3, `glyphometry`, `fontc`, and MCP.
- [UI Kit](docs/ui-kit.md): four-theme Spectrum tokens and panel layout rules.
- [MCP Server](docs/mcp.md): tool reference and [stdio configuration](examples/mcp/stdio.json).
- [Development Guide](AGENTS.md): repository conventions and next implementation targets.

## layout

```text
cep/                     Adobe Illustrator CEP manifest (ILST 24.0+) and debug config
docs/                    Specification, architecture, UI kit, and MCP documentation
examples/mcp/            Local stdio MCP client configuration
packages/
  shared/                Shared TypeScript types (drawings, UFO, masters, kerning, FEA, IPC)
  font-engine/           UFO v3 writer, Illustrator-to-UPM math, outline QA, fontc runner
  host-jsx/              Adobe Illustrator ExtendScript host bridge
  panel/                 React + TypeScript + Illustrator Spectrum UI panel
  mcp-server/            Local stdio MCP server and Illustrator WebSocket bridge
  native-bridge/         C++20 CMake library bridging glyphometry and Illustrator SDK
```

## build

Requires Node.js 20+, npm 10+, and optionally CMake 3.20+ with a C++20 compiler for `native-bridge`.

```sh
npm install
npm run build
npm run typecheck
```

### preview the panel standalone

Run the panel in a browser without launching Illustrator. The top bar includes a brightness switcher for testing all four Illustrator themes:

```sh
npm run dev:panel
```

### run the MCP server

```sh
node packages/mcp-server/dist/index.js
```

Configure any stdio MCP client with [`examples/mcp/stdio.json`](examples/mcp/stdio.json).

### build the C++20 bridge

```sh
cmake -S packages/native-bridge -B packages/native-bridge/build -DCMAKE_BUILD_TYPE=Release
cmake --build packages/native-bridge/build --parallel 4
```

## core dependencies

| Role | Project | Usage |
| :--- | :--- | :--- |
| Geometry and analysis | [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) | C++20 / C11 `gm_anchor_t`, stem/counter inspection, variation join checks, `glyphometry-mcp` |
| Font compiler | [`googlefonts/fontc`](https://github.com/googlefonts/fontc) | Compiles UFO v3 and `.designspace` to OTF, TTF, variable fonts, and COLRv1 |
| Live shaping | `harfbuzzjs` (HarfBuzz WASM) | Real-time OpenType GSUB/GPOS shaping in the kerning preview |
| Hinting and QA | `ttfautohint`, `psautohint`, `fontbakery` | Automated hinting and release verification |
| Panel UI | Adobe Spectrum CSS + CEP | Four-theme Illustrator panels |

## license

MIT. See [LICENSE](LICENSE).
