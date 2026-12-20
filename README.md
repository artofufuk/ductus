# ductus

Ductus is an open-source font production plugin for Adobe Illustrator. It turns Illustrator's native vector canvas into a full typeface workspace backed by a pure TypeScript TrueType compiler, UFO v3 / Designspace serialization, [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) for C++20 geometry analysis, and [`googlefonts/fontc`](https://github.com/googlefonts/fontc) / `fontTools` for multi-format font builds.

The CEP panel follows Adobe Illustrator's native UI anatomy and Spectrum styling, adapting automatically to Illustrator's interface brightness. A local Model Context Protocol (MCP) server exposes both the active Illustrator document and the font engine over stdio.

- [Specification](docs/SPECIFICATION.md): feature scope and open-source dependency map.
- [Architecture](docs/architecture.md): CEP panel, ExtendScript and C++ bridge, UFO v3, `glyphometry`, `fontc`, and MCP.
- [UI Kit](docs/ui-kit.md): Spectrum theme tokens and Illustrator panel layout rules.
- [MCP Server](docs/mcp.md): tool reference and [stdio configuration](examples/mcp/stdio.json).
- [Contributing](CONTRIBUTING.md): repository conventions and build checks.

## features

- **Artboard-first glyph workflow:** clicking any character in the panel opens or creates a named artboard starting from the top-left of the Illustrator canvas with locked metric guides (`Ductus_Metrics`) and a centered reference outline (`Ductus_Ghost`).
- **Live auto-sync:** vector paths drawn on unlocked layers sync automatically back into the panel's glyph sheet.
- **Universal Unicode coverage:** browse `Entire Font`, `Drawn in Font`, or 20 script blocks (Latin, Turkish, Greek, Cyrillic, Armenian, Hebrew, Arabic, Devanagari, Thai, Georgian, Hangul, Kana, CJK, symbols, ligatures), or add any character / `U+XXXX` codepoint directly.
- **Live Type (`T`) without exporting:** compiles an in-memory `.ttf` via `@ductus/compiler` and writes it to Adobe's watched Fonts folder so Illustrator's Type Tool picks up edits immediately.
- **Dedicated kerning window:** pairs are generated automatically from drawn glyphs and previewed live in a separate `Ductus_Kerning` Illustrator tab with advance lines and active pair spacing guides.
- **Standard outputs:** exports `.ttf`, `.otf`, `.woff2`, `.ufo`, and `.designspace` sources, plus OpenType feature editing and preflight checks.

## layout

```text
cep/                     Adobe Illustrator CEP manifest (ILST 24.0+) and debug config
docs/                    Specification, architecture, UI kit, and MCP documentation
examples/mcp/            Local stdio MCP client configuration
scripts/                 CEP installation script for macOS
packages/
  shared/                Shared TypeScript schemas (drawings, UFO, masters, kerning, FEA, IPC)
  compiler/              Pure TypeScript TrueType (.ttf) binary compiler
  font-engine/           UFO v3 writer/reader, Illustrator-to-UPM math, outline QA, multi-format exporter
  host-jsx/              Adobe Illustrator ExtendScript host bridge
  panel/                 React + TypeScript + Illustrator Spectrum CEP panel
  mcp-server/            Local stdio MCP server and Illustrator WebSocket bridge
  native-bridge/         C++20 CMake library bridging glyphometry and Illustrator SDK
```

## build & install

Requires Node.js 20+, npm 10+, and optionally CMake 3.20+ with a C++20 compiler for `native-bridge`.

```sh
npm install
npm run build
npm run typecheck
npm test
```

### install into Adobe Illustrator (macOS)

```sh
./scripts/install-cep.sh
```

Then restart Adobe Illustrator and open `Window > Extensions > Ductus`.

### preview the panel in a browser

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
| Geometry and analysis | [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) | C++20 / C11 `gm_anchor_t`, stem/counter inspection, variation join checks |
| Font compilation | `@ductus/compiler`, [`googlefonts/fontc`](https://github.com/googlefonts/fontc), `fontTools` | Instant `.ttf` builds plus `.otf`, `.woff2`, and UFO v3 / `.designspace` |
| Panel UI | Adobe Spectrum CSS + CEP | Native Illustrator panel styling and host skin sync |

## license

MIT. See [LICENSE](LICENSE).
