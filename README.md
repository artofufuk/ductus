# ductus

Ductus is a plugin for drawing typefaces in Adobe Illustrator. Each glyph has an artboard, the panel keeps the font in step with the drawing, and a compiler of its own turns it into TTF, OTF, WOFF2 and variable fonts. A local MCP server offers the same engine to other programs.

![Masters, OpenType features and ligatures in the Ductus panel](docs/media/panels.webp)

Every tool sits in a drawer beside the glyph grid, from masters, axes and styles to OpenType features, ligatures, spacing and diagnostics, and any drawer can be detached as its own panel. Underneath, the live preview strip sets text directly in the font being drawn so kerning pairs and sidebearings can be adjusted in place as you work.

![Live preview and real-time kerning in the Ductus panel](docs/media/preview-kerning.webp)

- [Specification](docs/specification.md): what works and what is not built yet
- [Architecture](docs/architecture.md)
- [Engine API](docs/engine-api.md)
- [Native core](docs/native-core.md)
- [Project files](docs/project-file.md)
- [MCP server](docs/mcp.md)
- [UI kit](docs/ui-kit.md)
- [Changes](CHANGELOG.md) and [contributing](CONTRIBUTING.md)
- [Questions and ideas](https://github.com/artofufuk/ductus/discussions), [code of conduct](CODE_OF_CONDUCT.md) and [security](SECURITY.md)

## what it does

- **Glyphs on artboards:** a click on a glyph opens or makes its artboard, with metric guides and a faint reference character. What is drawn on unlocked layers appears in the panel by itself. Artboards that were made by hand come in with `Sync` when they are named after their characters, for example `永` or `uni6C38`.
- **Projects as files:** `Save Project` keeps the whole font, with its notes, in one `.ductus` file that opens on another computer. Earlier versions and a copy for recovery are kept.
- **Live type:** after every change the font is compiled into Adobe's fonts folder, so Illustrator's type tool sets it without an export.
- **Kerning:** pairs of the drawn glyphs and kerning groups, with the selected pair shown in a document of its own.
- **Fonts without other tools:** glyphs, kerning, marks and OpenType features compile in `@ductus/compiler`, with no Python and no dependencies. Exports can be cut down to the characters a page needs, and every font passes a built-in validator.
- **Variable fonts:** from any number of axes and masters, through the engine and the MCP server.
- **Fast paths in C++:** outline conversion, table encoding and geometry checks run as WebAssembly, with TypeScript versions that give the same bytes.
- **Open to other programs:** through a local [MCP server](docs/mcp.md) a client can design a font, see it and draw it on artboards. [Mühür](examples/muhur/muhur.mjs) was made in this way.
- **Open sources:** projects read and write as UFO 3, `.designspace` and `.glyphs`. Finished fonts open too: OTF, TTF, WOFF and WOFF2, variable ones with their masters.
- **Languages:** a list of 292 languages from the Unicode CLDR says which ones a font supports and what is missing for the others.
- **Web test:** a page with the font in it, for a browser: all sizes, texts, features and axes.
- **Preflight:** open contours, direction, extremes, points off the grid, self-intersections and masters that do not match.

## repository

```text
cep/                manifest and debug settings of the Illustrator extension
docs/               specification, architecture, API and the MCP server
examples/          configuration for an MCP client, and a typeface made by one
packages/
  shared/           types that all packages use
  native-core/      C++ kernels for outlines and tables, embedded as WebAssembly
  compiler/         TTF, OTF, WOFF2 and variable font compiler
  font-engine/      geometry, spacing, interpolation, UFO and export
  mcp-server/       MCP server and the socket to the panel
  host-jsx/         ExtendScript that runs inside Illustrator
  panel/            React panel
  native-bridge/    C++ library that converts Illustrator's coordinates
scripts/            installer for the extension, and repository checks
```

## install

For Adobe Illustrator 2021 to 2027, from the [latest release](https://github.com/artofufuk/ductus/releases/latest):

- macOS: `Ductus-macOS.pkg`
- Windows: `Ductus-Windows.exe`. When the latest release does not have it yet, take the one of [the release before](https://github.com/artofufuk/ductus/releases).

Restart Illustrator after installing and open `Window > Extensions > Ductus`. The installers have no developer certificate. When macOS does not open the package, choose Open Anyway in System Settings under Privacy & Security; when Windows SmartScreen stops the installer, click More info and Run anyway.

To update, run a newer installer over the existing one; `Check for Updates…` in the panel's corner menu opens the latest installer when one is out.

One installer serves all versions. The panel runs in the browser that Illustrator brings along (CEP), and is built for the oldest of them:

| Illustrator | CEP | Browser |
| --- | --- | --- |
| 2021 (25.0 to 25.2) | 10 | Chromium 74 |
| 2021 (25.3 and later), 2022, 2023, 2024, 2025 (to 29.5.0) | 11 | Chromium 88 |
| 2025 (29.5.1 and later), 2026, 2027 | 12 or later | Chromium 99 or later |

Adobe turns such panels off by default in December 2028 and removes them a year later.

## build

Requires Node.js 22 or later. The C++ packages need CMake 3.20 and a C++20 compiler, but only to test them or to change the kernels.

```sh
npm install
npm run build
npm run check   # boundaries, names, versions, embedded wasm, build, types and tests
```

### install into Illustrator (macOS)

```sh
./scripts/install-cep.sh
```

Restart Illustrator (2021 or later) and open `Window > Extensions > Ductus`. With `--debug` the panels can be inspected in a browser, at the ports in `cep/.debug`.

### installers

```sh
npm run build
node scripts/stage-cep.mjs build/cep/com.artofufuk.ductus
./scripts/build-pkg.sh build/cep/com.artofufuk.ductus build/release/Ductus-macOS.pkg   # on a Mac
```

[`scripts/installer.iss`](scripts/installer.iss) makes the one for Windows with Inno Setup 6. The [release workflow](.github/workflows/release.yml) builds both when a tag such as `v0.3.0` is pushed, and publishes them; started by hand it only builds them. Without it, make the installers with the commands above, and add them to [a new release](https://github.com/artofufuk/ductus/releases/new) by hand, with the text that `node scripts/release-notes.mjs build/release/Ductus-macOS.pkg build/release/Ductus-Windows.exe` prints. It has the SHA-256 of both files in it, so they have to be there.

### panel in a browser

```sh
npm run dev:panel
```

### MCP server

```sh
node packages/mcp-server/dist/index.js
```

[`examples/mcp/stdio.json`](examples/mcp/stdio.json) shows how to set up a client.

### C++

```sh
cmake -S packages/native-core/cpp -B packages/native-core/cpp/build -DDUCTUS_CORE_SANITIZE=ON
cmake --build packages/native-core/cpp/build
ctest --test-dir packages/native-core/cpp/build --output-on-failure
npm run build:wasm --workspace=@ductus/native-core   # after a change to cpp/, with clang and wasm-ld

cmake -S packages/native-bridge -B packages/native-bridge/build
cmake --build packages/native-bridge/build
ctest --test-dir packages/native-bridge/build --output-on-failure
```

## license

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
