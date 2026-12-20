import React, { useMemo } from "react";
import type { GlyphData } from "@ductus/shared";
import { decomposeGlyph } from "@ductus/font-engine";
import { getActiveGlyphLayer, useStudio } from "../state/projectStore";
import { contoursToSvgPath } from "../lib/svgPath";

interface GlyphsViewProps {
  search: string;
  onActivateGlyph: (glyph: GlyphData) => void;
}

export function GlyphsView({ search, onActivateGlyph }: GlyphsViewProps) {
  const { state } = useStudio();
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
          const hasOutline = resolved.length > 0;
          const d = hasOutline ? contoursToSvgPath(resolved, asc) : "";
          const adv = Math.max(layer.advanceWidth, 240);
          const padX = Math.max(260, Math.round((1380 - adv) / 2));
          const padTop = 300;
          const padBottom = 260;
          const vbW = adv + padX * 2;
          const vbH = upm + padTop + padBottom;

          const label = g.character === " " ? "space" : g.character ?? g.name;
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
              onClick={() => onActivateGlyph(g)}
              title={`${g.name} - Click to open artboard with ghost guide in Illustrator`}
            >
              <div className="ai-glyph-tile-stage">
                <svg
                  viewBox={`${-padX} ${-padTop} ${vbW} ${vbH}`}
                  width="100%"
                  height="100%"
                  preserveAspectRatio="xMidYMid meet"
                >
                  {/* Full-height left & right advance dashed guides */}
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
                  {/* Baseline dashed guide */}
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
