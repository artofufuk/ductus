import { smartAxes } from "@ductus/compiler";
import { addComponent, drawOutComponents, isPart, moveComponent, removeComponent } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import React from "react";
import { writeOutlinesBack } from "../lib/write-back";
import { Icon } from "./Icons";
import { MenuSelect } from "./MenuSelect";
import { NumberInput } from "./NumberInput";

/**
 * The parts of a letter, and where they are. They follow their letters by
 * themselves. A smart part has fields for its axes, from 0 to 100. With
 * `canAdd` further parts can be put in: glyphs whose name begins with "_".
 */
export function ComponentParts({ project, glyphName, canAdd = false, onChange }: { project: FontProject; glyphName: string; canAdd?: boolean; onChange: (project: FontProject, message: string) => void }) {
  const glyph = project.glyphs[glyphName];
  const masterId = project.activeMasterId;
  const master = project.masters.find(({ id }) => id === masterId);
  const parts = glyph?.layers?.[masterId]?.components ?? glyph?.components ?? [];
  // The extremes of a smart part are no parts of their own
  const available = canAdd && glyph && !isPart(glyphName) ? Object.keys(project.glyphs).filter((name) => isPart(name) && !smartAxes(project.glyphs, name.slice(0, name.lastIndexOf("."))).includes(name.slice(name.lastIndexOf(".") + 1))) : [];
  if (!glyph || (parts.length === 0 && available.length === 0)) return null;
  const decompose = () => {
    const next = drawOutComponents(project, glyphName);
    onChange(next, `${glyphName} is drawn out`);
    // Its artboard is empty until now, and would empty the letter when it is read
    writeOutlinesBack(next, [glyphName]);
  };
  const plainName = (name: string) => project.glyphs[name]?.character ?? name.replace(/^_(part|smart)\./, "");
  return (
    <div className="ai-parts">
      {parts.length > 0 && (
        <div className="ai-axis-row ai-zone-row ai-axis-head">
          <span style={{ textAlign: "left" }}>{glyph.character ?? glyph.name}{project.masters.length > 1 && master ? ` · ${master.name}` : ""}</span>
          <span>X</span>
          <span>Y</span>
          <span />
        </div>
      )}
      {parts.map((part, i) => {
        const name = plainName(part.baseGlyph);
        const change = (offset: Parameters<typeof moveComponent>[3]) => onChange(moveComponent(project, glyphName, i, offset, masterId), glyphName);
        return (
          <React.Fragment key={`${part.baseGlyph} ${i}`}>
            <div className="ai-axis-row ai-zone-row">
              <span className="ai-axis-name" title={part.baseGlyph}>{name}</span>
              <NumberInput title={`${name}: across`} value={Math.round(part.xOffset)} onCommit={(xOffset) => change({ xOffset })} />
              <NumberInput title={`${name}: up`} value={Math.round(part.yOffset)} onCommit={(yOffset) => change({ yOffset })} />
              {canAdd ? (
                <button type="button" className="ai-flat-icon-btn" title={`Take ${name} Out`} aria-label={`Remove Part ${name}`} onClick={() => onChange(removeComponent(project, glyphName, i), glyphName)}>
                  <Icon name="trash" />
                </button>
              ) : (
                <span />
              )}
            </div>
            {smartAxes(project.glyphs, part.baseGlyph).map((axis) => (
              <div key={axis} className="ai-axis-row ai-zone-row">
                <span className="ai-axis-name ai-axis-name--inner">{axis}</span>
                <span />
                <NumberInput title={`${name}: ${axis}, 0 to 100`} value={Math.round((part.smart?.[axis] ?? 0) * 100)} onCommit={(value) => change({ smart: { ...part.smart, [axis]: value / 100 } })} />
                <span />
              </div>
            ))}
          </React.Fragment>
        );
      })}
      {available.length > 0 && (
        <MenuSelect className="ai-menu-select--char" width="100%" value="" options={[{ value: "", label: "Add Part" }, ...available.map((name) => ({ value: name, label: plainName(name) }))]} onChange={(name) => name && onChange(addComponent(project, glyphName, name), plainName(name))} />
      )}
      {parts.length > 0 && (
        <button type="button" className="ai-dialog-button ai-master-wide" title="The letter no longer follows its parts, and can be drawn on" onClick={decompose}>
          Decompose
        </button>
      )}
    </div>
  );
}
