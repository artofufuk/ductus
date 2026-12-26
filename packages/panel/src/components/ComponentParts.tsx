import { drawOutComponents, moveComponent } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import React from "react";
import { writeOutlinesBack } from "../lib/write-back";
import { NumberInput } from "./NumberInput";

/** The parts of an accented letter, and where they are. They follow their letters by themselves. */
export function ComponentParts({ project, glyphName, onChange }: { project: FontProject; glyphName: string; onChange: (project: FontProject, message: string) => void }) {
  const glyph = project.glyphs[glyphName];
  const master = project.masters.find(({ id }) => id === project.activeMasterId);
  const parts = glyph?.layers?.[project.activeMasterId]?.components ?? glyph?.components ?? [];
  if (!glyph || parts.length === 0) return null;
  const decompose = () => {
    const next = drawOutComponents(project, glyphName);
    onChange(next, `${glyphName} is drawn out`);
    // Its artboard is empty until now, and would empty the letter when it is read
    writeOutlinesBack(next, [glyphName]);
  };
  return (
    <div className="ai-parts">
      <div className="ai-axis-row ai-zone-row ai-axis-head">
        <span style={{ textAlign: "left" }}>{glyph.character ?? glyph.name}{project.masters.length > 1 && master ? ` · ${master.name}` : ""}</span>
        <span>X</span>
        <span>Y</span>
        <span />
      </div>
      {parts.map((part, i) => {
        const name = project.glyphs[part.baseGlyph]?.character ?? part.baseGlyph;
        return (
          <div key={`${part.baseGlyph} ${i}`} className="ai-axis-row ai-zone-row">
            <span className="ai-axis-name" title={part.baseGlyph}>{name}</span>
            <NumberInput title={`${name}: across`} value={Math.round(part.xOffset)} onCommit={(xOffset) => onChange(moveComponent(project, glyphName, i, { xOffset }, project.activeMasterId), glyphName)} />
            <NumberInput title={`${name}: up`} value={Math.round(part.yOffset)} onCommit={(yOffset) => onChange(moveComponent(project, glyphName, i, { yOffset }, project.activeMasterId), glyphName)} />
            <span />
          </div>
        );
      })}
      <button type="button" className="ai-dialog-button ai-master-wide" title="The letter no longer follows its parts, and can be drawn on" onClick={decompose}>
        Decompose
      </button>
    </div>
  );
}
