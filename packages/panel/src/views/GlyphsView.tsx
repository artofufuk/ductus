import React, { useMemo } from "react";
import { decomposeGlyph, glyphNameForCodepoint } from "@ductus/font-engine";
import { expandBlockCodepoints } from "../data/unicodeBlocks";
import { getActiveGlyphLayer, useStudio } from "../state/projectStore";
import { contoursToSvgPath } from "../lib/svgPath";

export interface GlyphSlot {
  name: string;
  unicode: number | null;
  char: string;
  drawn: boolean;
}

interface GlyphsViewProps {
  blockId: string;
  search: string;
  selectedSlot: GlyphSlot | null;
  onActivateSlot: (slot: GlyphSlot) => void;
}

export function GlyphsView({
  blockId,
  search,
  selectedSlot,
  onActivateSlot
}: GlyphsViewProps) {
  const { state } = useStudio();
  const { project } = state;

  const slots = useMemo<GlyphSlot[]>(() => {
    const q = search.trim().toLowerCase();
    let base: GlyphSlot[] = [];

    if (blockId === "drawn") {
      base = Object.values(project.glyphs)
        .filter((g) => g.contours.length > 0 || g.components.length > 0 || g.name === "space")
        .map((g) => ({
          name: g.name,
          unicode: g.unicode,
          char: g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name),
          drawn: g.contours.length > 0 || g.components.length > 0
        }));
    } else {
      const cps = expandBlockCodepoints(blockId);
      const seen = new Set<string>();
      for (const cp of cps) {
        const name = glyphNameForCodepoint(cp);
        if (seen.has(name)) continue;
        seen.add(name);
        const existing = project.glyphs[name];
        const drawn = Boolean(
          existing && (existing.contours.length > 0 || existing.components.length > 0)
        );
        base.push({
          name,
          unicode: cp,
          char: String.fromCodePoint(cp),
          drawn
        });
      }
    }

    if (!q) return base;
    return base.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.char.toLowerCase().includes(q) ||
        (s.unicode !== null && s.unicode.toString(16).includes(q))
    );
  }, [blockId, project.glyphs, search]);

  const upm = project.metrics.unitsPerEm;
  const asc = project.metrics.ascender;

  return (
    <div className="ai-glyph-sheet">
      <div className="ai-glyph-sheet-grid">
        {slots.map((slot) => {
          const isSelected = selectedSlot?.name === slot.name;
          const existing = project.glyphs[slot.name];
          const layer = existing ? getActiveGlyphLayer(project, existing) : null;
          const resolved = existing
            ? decomposeGlyph(project, existing.name, project.activeMasterId)
            : [];
          const hasOutline = resolved.length > 0;
          const d = hasOutline ? contoursToSvgPath(resolved, asc) : "";
          const adv = Math.max(layer?.advanceWidth ?? 600, 240);
          const padX = Math.max(260, Math.round((1380 - adv) / 2));
          const padTop = 300;
          const padBottom = 260;
          const vbW = adv + padX * 2;
          const vbH = upm + padTop + padBottom;

          const label = slot.char === " " ? "space" : slot.char;
          const tag =
            slot.name.includes("_") || (slot.unicode !== null && slot.unicode >= 0xfb00 && slot.unicode <= 0xfb06)
              ? "liga"
              : existing && existing.components.length > 0
                ? "comp"
                : "";

          return (
            <div
              key={slot.name}
              className={`ai-glyph-tile ${isSelected ? "selected" : ""}`}
              onClick={() => onActivateSlot(slot)}
              title={`${slot.name}${
                slot.unicode !== null
                  ? ` (U+${slot.unicode.toString(16).toUpperCase().padStart(4, "0")})`
                  : ""
              } - Click to open artboard with ghost guide in Illustrator`}
            >
              <div className="ai-glyph-tile-stage">
                <svg
                  viewBox={`${-padX} ${-padTop} ${vbW} ${vbH}`}
                  width="100%"
                  height="100%"
                  preserveAspectRatio="xMidYMid meet"
                >
                  <line
                    x1={0}
                    y1={-padTop}
                    x2={0}
                    y2={upm + padBottom}
                    stroke="#dcdcdc"
                    strokeWidth="12"
                    strokeDasharray="24 22"
                  />
                  <line
                    x1={adv}
                    y1={-padTop}
                    x2={adv}
                    y2={upm + padBottom}
                    stroke="#dcdcdc"
                    strokeWidth="12"
                    strokeDasharray="24 22"
                  />
                  <line
                    x1={0}
                    y1={asc}
                    x2={adv}
                    y2={asc}
                    stroke="#dcdcdc"
                    strokeWidth="12"
                    strokeDasharray="24 22"
                  />
                  {hasOutline ? (
                    <path d={d} fill="#111111" fillRule="nonzero" />
                  ) : (
                    label !== "space" && (
                      <text
                        x={adv / 2}
                        y={asc}
                        textAnchor="middle"
                        fontSize={Math.round(project.metrics.capHeight * 1.15)}
                        fill="#cccccc"
                        fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
                      >
                        {label}
                      </text>
                    )
                  )}
                </svg>
              </div>
              <div className="ai-glyph-tile-foot">
                <span style={{ width: 20 }} />
                <span className="ai-glyph-tile-char">{label}</span>
                <span className="ai-glyph-tile-tag" style={{ width: 20, textAlign: "right" }}>
                  {tag}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
