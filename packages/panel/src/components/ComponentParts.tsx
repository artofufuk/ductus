import { smartAxes } from "@ductus/compiler";
import { addComponent, drawOutComponents, isPart, mastersWithParts, moveComponent, removeComponent } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import React from "react";
import { writeChangesBack } from "../lib/write-back";
import { FieldIcon, Icon } from "./Icons";
import { MenuSelect } from "./MenuSelect";
import { NumberInput } from "./NumberInput";
import { StepperField } from "./StepperField";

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
  const plainName = (name: string) => project.glyphs[name]?.character ?? name.replace(/^_(part|smart)\./, "");
  const bases = [...new Set(parts.map(({ baseGlyph }) => plainName(baseGlyph)))].join(" and ");
  const loosened = mastersWithParts(project, glyphName);
  const decompose = () => {
    const next = drawOutComponents(project, glyphName);
    if (next === project) return;
    // Its artboard is empty until now, and would empty the letter when it is read
    writeChangesBack(project, next);
    onChange(next, `${glyphName} is drawn out`);
  };
  return (
    <div className="ai-parts">
      {parts.length > 0 && <p className="ai-parts-head">{`${glyph.character ?? glyph.name} is made of these parts${project.masters.length > 1 && master ? `, here in ${master.name}` : ""}`}</p>}
      {parts.map((part, i) => {
        const name = plainName(part.baseGlyph);
        const change = (offset: Parameters<typeof moveComponent>[3]) => onChange(moveComponent(project, glyphName, i, offset, masterId), glyphName);
        return (
          <React.Fragment key={`${part.baseGlyph} ${i}`}>
            <div className="ai-part-row">
              <span className="ai-axis-name" title={part.baseGlyph}>{name}</span>
              <StepperField icon={<FieldIcon name="markHorizontal" />} title={`${name}: across`} value={part.xOffset} onChange={(xOffset) => change({ xOffset })} />
              <StepperField icon={<FieldIcon name="markVertical" />} title={`${name}: up`} value={part.yOffset} onChange={(yOffset) => change({ yOffset })} />
              {canAdd && (
                <button type="button" className="ai-flat-icon-btn" title={`Take ${name} Out`} aria-label={`Remove Part ${name}`} onClick={() => onChange(removeComponent(project, glyphName, i), glyphName)}>
                  <Icon name="trash" />
                </button>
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
      {loosened.length > 0 && (
        <button type="button" className="ai-dialog-button ai-master-wide" title="The letter no longer follows its parts, and can be drawn on" onClick={decompose}>
          Decompose
        </button>
      )}
      {loosened.length > 0 && (
        <p className="ai-parts-head">
          {`Its parts become outlines${project.masters.length > 1 ? ` in ${project.masters.filter(({ id }) => loosened.includes(id)).map(({ name }) => name).join(", ").replace(/, ([^,]*)$/, " and $1")}` : ""}, which no longer follow ${bases || "their letters"}.`}
        </p>
      )}
    </div>
  );
}
