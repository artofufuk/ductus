# glyphometry-studio

**Glyphometry Studio** is an open-source, FontLab-grade font engineering plugin for **Adobe Illustrator**, built on top of [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) (C++20 geometry & MCP engine) and [`googlefonts/fontc`](https://github.com/googlefonts/fontc) (Rust OpenType/Variable Font compiler).

Its panels are designed with an **Adobe Illustrator–native Spectrum UI kit** that mirrors Illustrator's four interface themes (*Darkest, Medium Dark, Medium Light, Lightest*), compact inspector density, and dockable workspace workflow — so it feels like a first-party Illustrator feature.

A built-in **Model Context Protocol (MCP)** server connects AI coding and design agents (Opus, Claude, Antigravity) directly to the live Illustrator document and the `glyphometry-mcp` geometry studio.

- [Complete Feature Specification](docs/SPECIFICATION.md) — 12-module FontLab-parity roadmap and open-source ecosystem matrix.
- [System Architecture](docs/architecture.md) — CEP + Spectrum UI, ExtendScript/C++ SDK bridge, UFO v3, `glyphometry`, `fontc`, and MCP.
- [Illustrator Native UI Kit](docs/ui-kit.md) — Four-theme Spectrum token system and panel specifications.
- [MCP Server & Live Bridge](docs/mcp.md) — Agent workflows, tool catalogue, and [stdio configuration](examples/mcp/stdio.json).
- [Agent Development Guide](AGENTS.md) — Instructions for extending modules with Claude Opus or other agents.

## repository layout

```text
cep/                     Adobe Illustrator CEP manifest (ILST 24.0–31.0) & debug config
docs/                    Specification, architecture, UI kit and MCP documentation
examples/mcp/            Ready-to-use stdio MCP client configuration
packages/
  shared/                Canonical TypeScript schemas (Illustrator drawings, UFO, masters, kerning, FEA, IPC)
  font-engine/           UFO v3 writer, Illustrator-to-UPM math, winding/extrema QA, glyphometry & fontc runners
  host-jsx/              Adobe Illustrator ExtendScript bridge (pathPoints, guides, layers, artboards)
  panel/                 React + TypeScript + Adobe Illustrator Native Spectrum UI panel
  mcp-server/            Unified stdio MCP server (Illustrator Live Bridge + glyphometry-mcp backend)
  native-bridge/         C++20 CMake bridge linking glyphometry (gm_anchor_t) & Illustrator C++ SDK
```

## quick start

Requires **Node.js 20+**, **npm 10+**, and optionally **CMake 3.20+ / C++20** (for `native-bridge` and `glyphometry`) and **`fontc`** (for Rust-speed Variable Font / OTF / TTF compilation).

```sh
npm install
npm run build
```

### preview the panel in a browser (standalone dev mode)

You can inspect and develop the Illustrator-native Spectrum UI immediately without launching Illustrator — the built-in theme switcher lets you toggle all 4 Illustrator UI brightness levels live:

```sh
npm run dev --workspace=@glyphometry-studio/panel
```

### run the unified MCP server

```sh
npm run build --workspace=@glyphometry-studio/mcp-server
node packages/mcp-server/dist/index.js
```

Connect it to Claude Desktop, Opus, or Antigravity using [`examples/mcp/stdio.json`](examples/mcp/stdio.json).

### build the C++20 native bridge

```sh
cmake -S packages/native-bridge -B packages/native-bridge/build -DCMAKE_BUILD_TYPE=Release
cmake --build packages/native-bridge/build --parallel 4
```

## core open-source pillars

| Role | Project | Integration |
| :--- | :--- | :--- |
| **Geometry, Analysis & Checked Export** | [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) | C++20 / C11 `gm_anchor_t`, stem/counter inspection, variation join checks, `glyphometry-mcp` |
| **Production Compiler (OTF/TTF/VF/COLR)** | [`googlefonts/fontc`](https://github.com/googlefonts/fontc) | Subprocess binary compiling UFO v3 + `.designspace` to production binaries |
| **Live Shaping & Kerning Preview** | `harfbuzzjs` (HarfBuzz WASM) | Real-time OpenType GSUB/GPOS shaping inside the Metrics & Kerning Studio |
| **Hinting & QA** | `ttfautohint`, `psautohint`, `fontbakery` | Automated hinting and Google Fonts / OpenType QA checks |
| **Illustrator Extension UI** | Adobe Spectrum CSS + CEP | Native-matching 4-theme Illustrator panels with dockable architecture |

## license

MIT — see [LICENSE](LICENSE).
