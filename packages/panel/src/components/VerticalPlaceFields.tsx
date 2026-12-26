import { standardPlace, verticalPlace } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import React from "react";
import { getActiveGlyphLayer, updateActiveGlyphLayer } from "../state/project-store";
import { NumberInput } from "./NumberInput";

/** Where a letter stands in text from top to bottom. The value that all letters have is not kept. */
export function VerticalPlaceFields({ project, glyphName, onChange }: { project: FontProject; glyphName: string; onChange: (project: FontProject, message: string) => void }) {
  const glyph = project.glyphs[glyphName];
  if (!project.verticalText || !glyph) return null;
  const metrics = project.masters.find(({ id }) => id === project.activeMasterId)?.metrics ?? project.metrics;
  const own = { ...project, metrics };
  const { height, origin } = verticalPlace(own, getActiveGlyphLayer(project, glyph));
  const standard = standardPlace(own);
  const set = (key: "advanceHeight" | "verticalOrigin", value: number, usual: number) =>
    onChange(
      updateActiveGlyphLayer(project, glyphName, ({ [key]: _old, ...layer }) => (value === usual ? layer : { ...layer, [key]: Math.round(value) }) as typeof layer),
      glyph.character ?? glyphName
    );
  return (
    <>
      <div className="ai-char-divider" />
      <label className="ai-stem-row">
        <span>Vertical Advance</span>
        <NumberInput title="How far the next letter is below" value={height} onCommit={(value) => set("advanceHeight", Math.max(0, value), standard.height)} />
      </label>
      <label className="ai-stem-row">
        <span>Vertical Origin</span>
        <NumberInput title="The height at which the letter begins" value={origin} onCommit={(value) => set("verticalOrigin", value, standard.origin)} />
      </label>
    </>
  );
}
