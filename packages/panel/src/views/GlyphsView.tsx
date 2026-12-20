import React, { useMemo } from "react";
import type { GlyphData } from "@ductus/shared";
import { decomposeGlyph, glyphBounds } from "@ductus/font-engine";
import { getActiveGlyphLayer, useStudio } from "../state/projectStore";
import { contoursToSvgPath } from "../lib/svgPath";

interface GlyphsViewProps {
  search: string;
  onOpenEditor: () => void;
}

export function GlyphsView({ search, onOpenEditor }: GlyphsViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const glyphList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(project.glyphs).filter((g) => {
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.character && g.character.toLowerCase().includes(q)) ||
        (g.unicode !== null && g.unicode.toString(16).includes(q))
      );
    });
  }, [project.glyphs, search]);

  const upm = project.metrics.unitsPerEm;
  const asc = project.metrics.ascender;

  return (
    <div className="ai-glyph-sheet">
      <div className="ai-glyph-sheet-grid">
        {glyphList.map((g: GlyphData) => {
          const layer = getActiveGlyphLayer(project, g);
          const resolved = decomposeGlyph(project, g.name, project.activeMasterId);
          const bounds = glyphBounds(project, g.name, project.activeMasterId);
          const d = contoursToSvgPath(resolved, asc);
          const adv = Math.max(layer.advanceWidth, 240);
          const padX = Math.max(120, Math.round((900 - adv) / 2));
          const vbW = adv + padX * 2;
          const vbH = upm + 180;

          const label = g.character ?? g.name;
          const tag =
            g.name.includes("_")
              ? "liga"
              : g.components.length > 0
                ? "comp"
                : g.name.includes(".")
                  ? g.name.split(".").slice(1).join(".")
                  : "";

          return (
            <div
              key={g.name}
              className={`ai-glyph-tile ${g.name === selectedGlyphName ? "selected" : ""}`}
              onClick={() => dispatch({ type: "SELECT_GLYPH", name: g.name })}
              onDoubleClick={() => {
                dispatch({ type: "SELECT_GLYPH", name: g.name });
                onOpenEditor();
              }}
              title={`${g.name} | Adv: ${layer.advanceWidth}${
                bounds ? ` | LSB: ${Math.round(bounds.xMin)}` : ""
              }`}
            >
              <div className="ai-glyph-tile-stage">
                <svg
                  viewBox={`${-padX} -90 ${vbW} ${vbH}`}
                  width="100%"
                  height="100%"
                  preserveAspectRatio="xMidYMid meet"
                >
                  {/* Baseline dashed guide */}
                  <line
                    x1={-padX}
                    y1={asc}
                    x2={adv + padX}
                    y2={asc}
                    stroke="var(--ai-card-guide)"
                    strokeWidth="6"
                    strokeDasharray="16 14"
                  />
                  {/* Left & Right advance metric guides */}
                  <line
                    x1={0}
                    y1={-90}
                    x2={0}
                    y2={upm + 90}
                    stroke="var(--ai-card-guide)"
                    strokeWidth="6"
                    strokeDasharray="16 14"
                  />
                  <line
                    x1={adv}
                    y1={-90}
                    x2={adv}
                    y2={upm + 90}
                    stroke="var(--ai-card-guide)"
                    strokeWidth="6"
                    strokeDasharray="16 14"
                  />
                  {/* Crisp black glyph outline */}
                  {d && <path d={d} fill="var(--ai-card-ink)" fillRule="nonzero" />}
                </svg>
              </div>
              <div className="ai-glyph-tile-foot">
                <span style={{ width: 22 }} />
                <span className="ai-glyph-tile-char">{label}</span>
                <span className="ai-glyph-tile-tag ai-mono" style={{ width: 22, textAlign: "right" }}>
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
