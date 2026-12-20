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
  cellSize: number;
  selectedSlot: GlyphSlot | null;
  onActivateSlot: (slot: GlyphSlot) => void;
}

export function GlyphsView({
  blockId,
  cellSize,
  selectedSlot,
  onActivateSlot
}: GlyphsViewProps) {
  const { state } = useStudio();
  const { project } = state;

  const slots = useMemo<GlyphSlot[]>(() => {
    if (blockId === "drawn") {
      return Object.values(project.glyphs)
        .filter((g) => g.contours.length > 0 || g.components.length > 0)
        .map((g) => ({
          name: g.name,
          unicode: g.unicode,
          char: g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name),
          drawn: true
        }));
    }

    const cps = expandBlockCodepoints(blockId);
    const list: GlyphSlot[] = [];
    const seen = new Set<string>();

    for (const cp of cps) {
      const name = glyphNameForCodepoint(cp);
      if (seen.has(name)) continue;
      seen.add(name);
      const existing = project.glyphs[name];
      const drawn = Boolean(
        existing && (existing.contours.length > 0 || existing.components.length > 0)
      );
      list.push({
        name,
        unicode: cp,
        char: String.fromCodePoint(cp),
        drawn
      });
    }

    return list;
  }, [blockId, project.glyphs]);

  const upm = project.metrics.unitsPerEm;
  const asc = project.metrics.ascender;

  return (
    <div className="ai-matrix-wrap">
      <div
        className="ai-matrix-grid"
        style={{
          gridTemplateColumns: `repeat(auto-fill, minmax(${cellSize}px, 1fr))`
        }}
      >
        {slots.map((slot) => {
          const isSelected = selectedSlot?.name === slot.name;
          const existing = project.glyphs[slot.name];

          let svgPath = "";
          let vbW = 760;
          if (slot.drawn && existing) {
            const layer = getActiveGlyphLayer(project, existing);
            const resolved = decomposeGlyph(project, existing.name, project.activeMasterId);
            svgPath = contoursToSvgPath(resolved, asc);
            vbW = Math.max(layer.advanceWidth + 240, 820);
          }

          return (
            <div
              key={slot.name}
              className={`ai-matrix-cell ${isSelected ? "selected" : ""}`}
              style={{ height: cellSize }}
              onClick={() => onActivateSlot(slot)}
              title={`${slot.name}${
                slot.unicode !== null
                  ? ` (U+${slot.unicode.toString(16).toUpperCase().padStart(4, "0")})`
                  : ""
              } - Click to open artboard with ghost guide`}
            >
              {slot.drawn && svgPath ? (
                <svg
                  viewBox={`-120 -120 ${vbW} ${upm + 260}`}
                  width={cellSize - 6}
                  height={cellSize - 6}
                  preserveAspectRatio="xMidYMid meet"
                >
                  <path d={svgPath} fill="var(--ai-cell-ink)" fillRule="nonzero" />
                </svg>
              ) : (
                <span
                  className="ai-matrix-ghost"
                  style={{ fontSize: Math.max(12, Math.round(cellSize * 0.52)) }}
                >
                  {slot.char}
                </span>
              )}

              {slot.drawn && <span className="ai-matrix-corner" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
