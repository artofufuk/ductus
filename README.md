# ductus

open-source font production plugin for adobe illustrator.

ductus turns illustrator's native vector canvas into a typeface workspace backed by a pure typescript truetype compiler (`@ductus/compiler`), ufo v3 / designspace serialization (`@ductus/font-engine`), [`artofufuk/glyphometry`](https://github.com/artofufuk/glyphometry) for c++20 geometry analysis, and [`googlefonts/fontc`](https://github.com/googlefonts/fontc) / `fonttools` for multi-format builds.

- [specification](docs/specification.md)
- [architecture](docs/architecture.md)
- [engine api](docs/engine-api.md)
- [ui kit](docs/ui-kit.md)
- [mcp server](docs/mcp.md)
- [contributing](CONTRIBUTING.md)

## capabilities

- **artboard-first glyph editing:** clicking a glyph opens or creates a named artboard starting from the top-left of the illustrator canvas with locked metric guides (`Ductus_Metrics`) and a centered reference outline (`Ductus_Ghost`).
- **live sync:** vector paths drawn on unlocked layers sync automatically to the panel glyph sheet.
- **unicode coverage:** browse `Entire Font`, `Drawn in Font`, or 20 script blocks (latin, turkish, greek, cyrillic, armenian, hebrew, arabic, devanagari, thai, georgian, hangul, kana, cjk, symbols, ligatures), or add any character / `U+XXXX` codepoint.
- **live type without export:** compiles an in-memory `.ttf` via `@ductus/compiler` into adobe's watched fonts folder so illustrator's type tool reflects edits immediately.
- **dedicated kerning window:** auto-generates kerning pairs from drawn glyphs and renders them live in a separate `Ductus_Kerning` illustrator tab with advance lines and active pair spacing guides.
- **production outputs:** exports `.ttf`, `.otf`, `.woff2`, `.ufo`, and `.designspace`, alongside opentype feature editing and preflight checks.

## repository layout

```text
cep/                     illustrator cep manifest (ilst 24.0+) and debug config
docs/                    specification, architecture, engine api, ui kit, mcp docs
examples/mcp/            stdio mcp client configuration
scripts/                 macos cep install script
packages/
  shared/                canonical typescript schemas (drawings, ufo, kerning, fea, ipc)
  compiler/              pure typescript truetype (.ttf) binary compiler
  font-engine/           ufo v3 / designspace io, outline geometry, qa, multi-format exporter
  host-jsx/              illustrator extendscript host bridge
  panel/                 react + typescript + illustrator spectrum cep panel
  mcp-server/            local stdio mcp server and websocket bridge
  native-bridge/         c++20 cmake library bridging glyphometry and illustrator sdk
```

## build and install

requires node.js 20+, npm 10+, and optionally cmake 3.20+ with a c++20 compiler for `native-bridge`.

```sh
npm install
npm run build
npm run typecheck
npm test
```

### install into adobe illustrator (macos)

```sh
./scripts/install-cep.sh
```

restart adobe illustrator and open `Window > Extensions > Ductus`.

### standalone panel preview

```sh
npm run dev:panel
```

### mcp server

```sh
node packages/mcp-server/dist/index.js
```

see [`examples/mcp/stdio.json`](examples/mcp/stdio.json) for client configuration.

### c++20 bridge

```sh
cmake -S packages/native-bridge -B packages/native-bridge/build -DCMAKE_BUILD_TYPE=Release
cmake --build packages/native-bridge/build --parallel 4
```

## license

mit. see [LICENSE](LICENSE).
