import type { FontProject, Gradient } from "@ductus/shared";
import React from "react";
import { getActiveGlyphLayer, updateActiveGlyphLayer } from "../state/project-store";
import { writeOutlinesBack } from "../lib/write-back";

const KINDS = [
  ["radial", "Radial"],
  ["sweep", "Sweep"]
] as const;

/** Illustrator has no gradient that goes around a point: a radial one becomes it here. */
export function GradientKind({ project, glyphName, onChange }: { project: FontProject; glyphName: string; onChange: (project: FontProject, message: string) => void }) {
  const glyph = project.glyphs[glyphName];
  const kinds = new Set((glyph ? getActiveGlyphLayer(project, glyph).contours : []).flatMap(({ gradient }) => (gradient && gradient.type !== "linear" ? [gradient.type] : [])));
  if (kinds.size === 0) return null;
  const set = (type: Gradient["type"]) => {
    const next = updateActiveGlyphLayer(project, glyphName, (layer) => ({
      ...layer,
      contours: layer.contours.map((contour) => (contour.gradient && contour.gradient.type !== "linear" ? { ...contour, gradient: { ...contour.gradient, type } } : contour))
    }));
    onChange(next, `${type === "sweep" ? "Sweeping" : "Radial"} gradient`);
    writeOutlinesBack(next, [glyphName]);
  };
  return (
    <>
      <div className="ai-char-divider" />
      <div className="ai-stem-row">
        <span>Gradient</span>
        <div className="ai-class-sides ai-class-sides--inline" role="radiogroup" aria-label="Gradient">
          {KINDS.map(([type, label]) => (
            <button key={type} type="button" role="radio" aria-checked={kinds.has(type)} className={`ai-class-side ${kinds.has(type) ? "is-active" : ""}`} title={type === "sweep" ? "The colors go around the center" : "The colors go outwards"} onClick={() => set(type)}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
