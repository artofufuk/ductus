# system architecture

Ductus uses a four-layer hybrid architecture: Adobe Illustrator handles vector drawing while font geometry, UFO serialization, and OpenType compilation run in native C++20 and Rust tooling.

```text
+-----------------------------------------------------------------------+
|  1. UI Layer: Adobe Illustrator CEP Panel (packages/panel)            |
|     React 19 + TypeScript + Illustrator Spectrum CSS                  |
|     * 4-theme sync (Darkest / Medium Dark / Medium Light / Lightest)  |
|     * Glyphs Grid, Bezier Inspector, Metrics/Kerning, Variable, FEA   |
|     * Local WebSocket client <-> Unified MCP Server                   |
+----------------------------------+------------------------------------+
                                   | CSInterface.evalScript / IPC
+----------------------------------v------------------------------------+
|  2. Host Bridge Layer                                                 |
|     * Phase 1: packages/host-jsx (ExtendScript DOM: pathPoints,       |
|       guides, layers, artboards, swatches)                            |
|     * Phase 2: packages/native-bridge (C++20 Illustrator SDK +        |
|       glyphometry C11 gm_anchor_t for low-latency live sync)          |
+----------------------------------+------------------------------------+
                                   | UFO v3 + Glyphometry Drawing JSON
+----------------------------------v------------------------------------+
|  3. Font Engine & Compiler Layer (packages/font-engine)               |
|     * Illustrator pt <-> UPM (1000/2048) coordinate transform         |
|     * Winding order, extrema, self-intersection & master QA           |
|     * UFO v3 (.ufo / .glif) & .designspace reader/writer              |
|     * Subprocess runners: glyphometry-mcp, fontc, ttfautohint         |
+----------------------------------+------------------------------------+
                                   | stdio JSON-RPC / WebSocket
+----------------------------------v------------------------------------+
|  4. Local MCP Server (packages/mcp-server)                            |
|     * Exposes Illustrator live document tools (pull/push selection,   |
|       sync guides, inspect layers)                                    |
|     * Integrates with glyphometry-mcp geometry tools                  |
+-----------------------------------------------------------------------+
```

## design rationale

1. **Native Illustrator integration:** Public third-party UXP APIs are not available for Illustrator. CEP paired with Spectrum CSS tokens and host skin synchronization (`appSkinInfo`) provides native-matching panels across Illustrator 24.0+.
2. **Direct path compatibility with `glyphometry`:** `artofufuk/glyphometry` natively accepts Illustrator's `pathPoints` structure (`anchor`, `leftDirection`, `rightDirection`, `closed`, `origin`, `unitsPerPoint`, `yDown`) alongside C11 `gm_anchor_t` arrays.
3. **Standalone native compilation:** Bundling `glyphometry` (C++20) and `fontc` (Rust) compiles OTF, TTF, and variable fonts without requiring end users to manage a Python environment.
4. **Version-controlled sources:** Projects serialize to UFO v3 and `.designspace`, keeping per-glyph XML diffs readable in Git.
