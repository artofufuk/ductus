# System Architecture

Glyphometry Studio uses a **hybrid four-layer architecture** so that Adobe Illustrator acts as the tactile vector drawing surface while heavy font engineering runs natively in C++20 and Rust.

```text
+-----------------------------------------------------------------------+
|  1. UI Layer — Adobe Illustrator CEP Panel (packages/panel)           |
|     React 19 + TypeScript + Illustrator-Native Spectrum CSS           |
|     • 4-theme sync (Darkest / Medium Dark / Medium Light / Lightest)  |
|     • Glyphs Grid, Bezier Inspector, Metrics/Kerning, Variable, FEA   |
|     • Local WebSocket client <-> Unified MCP Server                   |
+----------------------------------+------------------------------------+
                                   | CSInterface.evalScript / IPC
+----------------------------------v------------------------------------+
|  2. Host Bridge Layer                                                 |
|     • Phase 1: packages/host-jsx (ExtendScript DOM: pathPoints,       |
|       guides, layers, artboards, swatches)                            |
|     • Phase 2: packages/native-bridge (C++20 Illustrator SDK +        |
|       glyphometry C11 gm_anchor_t for zero-latency live sync)         |
+----------------------------------+------------------------------------+
                                   | UFO v3 + Glyphometry Drawing JSON
+----------------------------------v------------------------------------+
|  3. Font Engineering & Compilation Layer (packages/font-engine)       |
|     • Illustrator pt <-> UPM (1000/2048) coordinate transform         |
|     • Winding order, extrema, self-intersection & master QA           |
|     • UFO v3 (.ufo / .glif) & .designspace reader/writer              |
|     • Subprocess runners: glyphometry-mcp, fontc, ttfautohint         |
+----------------------------------+------------------------------------+
                                   | stdio JSON-RPC / WebSocket
+----------------------------------v------------------------------------+
|  4. Unified MCP Server (packages/mcp-server)                          |
|     • Exposes Illustrator live document tools (pull/push selection,   |
|       sync guides, inspect layers)                                    |
|     • Proxies & orchestrates glyphometry-mcp studio tools             |
|     • Enables Opus / Claude / Antigravity full-loop font design       |
+-----------------------------------------------------------------------+
```

## Why This Architecture?

1. **Native Illustrator Feel:** Adobe has not opened public third-party UXP APIs for Illustrator yet. CEP with Adobe Spectrum CSS tokens and host skin synchronization (`appSkinInfo`) is the proven path used by flagship Illustrator plugins.
2. **Zero-Copy Path Compatibility with `glyphometry`:** `artofufuk/glyphometry` already accepts Illustrator's exact `pathPoints` structure (`anchor`, `leftDirection`, `rightDirection`, `closed`, `origin`, `unitsPerPoint`, `yDown`) as well as C11 `gm_anchor_t` arrays.
3. **Zero-Dependency End-User Compilation:** Embedding `glyphometry` (C++20 binary) and `fontc` (Rust binary) lets designers export production OTF, TTF, and Variable Fonts without installing Python.
4. **Git-Native Source Storage:** Every project saves as standard **UFO v3 + `.designspace`** alongside `project.json`, making it interoperable with FontLab, Glyphs, RoboFont, and Fontra.
