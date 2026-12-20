# AGENTS.md — Development Guide for AI Agents (Opus / Antigravity)

Welcome! This repository (`glyphometry-studio`) is structured specifically so AI coding agents can incrementally build it to full FontLab 8 parity without architectural drift.

## Golden Rules

1. **Preserve the Illustrator-Native UI:** All UI components in `packages/panel` MUST use the CSS variables in `packages/panel/src/styles/illustrator-spectrum.css`. Never introduce arbitrary web colors, oversized paddings, or non-Spectrum shadows. Test all 4 themes (`darkest`, `medium-dark`, `medium-light`, `lightest`).
2. **Keep `glyphometry` Compatibility Lossless:** Any path structure exchanged with `packages/host-jsx`, `packages/native-bridge`, or `packages/mcp-server` must stay compatible with `artofufuk/glyphometry`'s `drawing` schema (`origin`, `unitsPerPoint`, `yDown`, `paths[].pathPoints[]`) and C11 `gm_anchor_t`.
3. **Single Source of Truth in `packages/shared`:** Add new domain models (kerning classes, axes, components, FEA AST, QA diagnostics) to `packages/shared/src/types.ts` first, then consume them from `font-engine`, `panel`, and `mcp-server`.
4. **UFO v3 + Designspace First:** Every persisted font state must be serializable to standard UFO v3 (`.ufo`) and `.designspace` so it remains interoperable with `fontc`, `fontTools`, FontLab, and Glyphs.
5. **Always Expose New Capabilities over MCP:** Whenever you add a font-editing capability to `font-engine` or `host-jsx`, register a corresponding tool in `packages/mcp-server/src/index.ts`.

## Verification Commands

```sh
npm run typecheck
npm run build
```

## Recommended Next Milestones for Opus

1. **HarfBuzz WASM Integration (`packages/panel`)** — Replace the canvas preview fallback in `KerningView.tsx` with `harfbuzzjs` for true GSUB/GPOS shaping, ligatures, and bidirectional text.
2. **Full `glyphometry-mcp` Stdio Proxy (`packages/mcp-server`)** — Spawn `GLYPHOMETRY_MCP_BIN` as a persistent child process and forward `inspect_glyph`, `check_masters`, `space_text`, `preflight_export`, and `export_checked`.
3. **Adobe Illustrator C++ SDK Plugin (`packages/native-bridge`)** — Implement `AIPathSuite` and `AINotifierSuite` listeners to push live anchor edits over shared memory / localhost socket to the CEP panel.
4. **Variable Font Matchmaker (`packages/font-engine` + `packages/panel`)** — Implement node-by-node correspondence visualization and automatic start-point/direction alignment across masters.
5. **Interactive Curve & Anchor Editor (`packages/panel`)** — Allow direct dragging of anchors, kerning pairs, and metric guides inside the Inspector and Kerning views.
