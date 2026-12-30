import { standardPlace, verticalPlace } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { getActiveGlyphLayer, updateActiveGlyphLayer } from "../state/project-store";
import { FieldIcon } from "./Icons";
import { StepperField } from "./StepperField";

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
      <div className="ai-char-grid">
        <StepperField
          icon={<FieldIcon name="boxHeight" />}
          title="Vertical Advance (UPM) — distance to the next letter"
          value={height}
          min={0}
          presets={[{ label: "Default", value: standard.height }]}
          onChange={(value) => set("advanceHeight", Math.max(0, value), standard.height)}
        />
        <StepperField
          icon={<FieldIcon name="shiftVertical" />}
          title="Vertical Origin (UPM) — height at which the letter begins"
          value={origin}
          presets={[{ label: "Default", value: standard.origin }]}
          onChange={(value) => set("verticalOrigin", value, standard.origin)}
        />
      </div>
    </>
  );
}
