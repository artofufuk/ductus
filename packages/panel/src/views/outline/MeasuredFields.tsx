import { measureStems, outlineOf, type StemWidths } from "@ductus/font-engine";
import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { useEffect, useMemo, useState } from "react";
import { FieldIcon } from "../../components/Icons";
import { StepperField } from "../../components/StepperField";
import { askUser } from "../../lib/alert";
import { contoursOf, hasOtherShapes, MAX_NODES, withNodeCount, withStems, type StemKind } from "../../lib/measured-edit";
import { activeDrawing } from "../../state/project-store";
import { ContourEdit } from "./ContourEdit";

const measured = new WeakMap<object, StemWidths>();

/** By the glyph or layer: the outline of a packed one is another list each time. */
function measureOnce(drawing: GlyphData | GlyphLayer): StemWidths {
  let stems = measured.get(drawing);
  if (!stems) measured.set(drawing, (stems = measureStems(outlineOf(drawing))));
  return stems;
}

/** So many letters say how thick the strokes of a font usually are. */
const STEM_SAMPLE = 400;

function median(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  return known.length > 0 ? known[Math.floor(known.length / 2)] : null;
}

/** The usual strokes of a font, or of some of its letters. Of a large one a part of the letters, evenly spread, says the same. */
export function usualStems(project: FontProject, names: readonly string[] = Object.keys(project.glyphs)): StemWidths {
  const glyphs = names.map((name) => project.glyphs[name]).filter((glyph): glyph is GlyphData => Boolean(glyph));
  const step = Math.max(1, Math.floor(glyphs.length / STEM_SAMPLE));
  const all = glyphs.filter((_, i) => i % step === 0).map((glyph) => measureOnce(activeDrawing(project, glyph)));
  return { vertical: median(all.map((s) => s.vertical)), horizontal: median(all.map((s) => s.horizontal)) };
}

const STEMS = [
  { kind: "vertical", icon: "stemWidth", name: "Vertical stem" },
  { kind: "horizontal", icon: "stemHeight", name: "Horizontal stem" }
] as const;

interface MeasuredFieldsProps {
  project: FontProject;
  /** The letter that the fields are about; null for all of `names`. */
  glyphName: string | null;
  names: readonly string[];
  /** `names` are all letters of the font, and not some that were chosen. */
  isWholeFont: boolean;
  onChange: (project: FontProject, message: string) => void;
}

/** What was measured in a letter, or is usual in the font. Another number changes the outline until it measures that. */
export function MeasuredFields({ project, glyphName, names, isWholeFont, onChange }: MeasuredFieldsProps) {
  const [contourMode, setContourMode] = useState<"add" | "remove" | null>(null);
  useEffect(() => setContourMode(null), [glyphName]);
  const contours = useMemo(() => (glyphName ? contoursOf(project, glyphName) : []), [project, glyphName]);
  const font = useMemo(() => usualStems(project, isWholeFont ? undefined : names), [project, isWholeFont, names]);
  const stems = glyphName && project.glyphs[glyphName] ? measureOnce(activeDrawing(project, project.glyphs[glyphName])) : font;
  const nodes = contours.reduce((sum, contour) => sum + contour.nodes.length, 0);
  const letter = (glyphName && project.glyphs[glyphName]?.character) || glyphName || "";

  const setStem = async (kind: StemKind, name: string, wanted: number) => {
    const was = stems[kind];
    if (was === null || wanted === was) return;
    const by = wanted - was;
    if (!glyphName) {
      const question = `The ${name.toLowerCase()}s of ${names.length} glyphs become ${Math.abs(by)} units ${by > 0 ? "wider" : "narrower"}. The median of ${isWholeFont ? "the font" : "these letters"} is ${was} now. Glyphs without such strokes stay as they are, and Undo takes all of it back.`;
      if (!(await askUser(`Change ${names.length} Glyphs?`, question))) return;
    }
    const { project: next, changed } = withStems(project, names, kind, by);
    if (changed === 0) return;
    const now = glyphName ? measureStems(contoursOf(next, glyphName))[kind] : usualStems(next, isWholeFont ? undefined : names)[kind];
    onChange(next, `${name} ${was} → ${now ?? "–"}${glyphName ? ` in ${letter}` : ` in ${isWholeFont ? "the font" : "the chosen letters"}, ${changed} glyphs`}${now !== wanted ? `. ${wanted} is as close as the outline allows` : ""}`);
  };

  const setNodes = (wanted: number) => {
    if (!glyphName) return;
    const { project: next, changed, moved } = withNodeCount(project, glyphName, wanted);
    if (changed === 0) return onChange(project, "No contour can have fewer nodes");
    const what = changed > 0 ? `Added ${changed} node(s) to ${letter}` : `Removed ${-changed} node(s) of ${letter}. The outline moved by ${moved < 0.5 ? "less than a unit" : `up to ${Math.round(moved)} units`}`;
    onChange(next, hasOtherShapes(project, glyphName) ? `${what}. Masters with other points stay as they are` : what);
  };

  const about = glyphName ? `of ${letter}` : isWholeFont ? "of the font (median)" : "of the chosen letters (median)";
  return (
    <>
      <div className="ai-measure-head">
        <span>{glyphName ? `Measured in ${letter}` : "Median of the font"}</span>
        {glyphName && <span title="What is usual in the font: the median of all drawn glyphs">Font {font.vertical ?? "–"} / {font.horizontal ?? "–"}</span>}
      </div>
      <div className="ai-char-grid">
        {STEMS.map(({ kind, icon, name }) => (
          <StepperField
            key={kind}
            icon={<FieldIcon name={icon} />}
            title={`${name} ${about} (UPM)`}
            value={stems[kind] ?? 0}
            isDisabled={stems[kind] === null}
            min={1}
            max={project.metrics.unitsPerEm}
            step={2}
            onChange={(value) => void setStem(kind, name, value)}
          />
        ))}
        <StepperField
          icon={<FieldIcon name="contours" />}
          title={glyphName ? `Contours ${about}` : "Contours: choose Selected Glyph to change them"}
          value={contours.length}
          isDisabled={!glyphName}
          min={0}
          onChange={(value) => setContourMode(value > contours.length ? "add" : "remove")}
        />
        <StepperField icon={<FieldIcon name="nodes" />} title={glyphName ? `Nodes ${about}` : "Nodes: choose Selected Glyph to change them"} value={nodes} isDisabled={!glyphName || nodes === 0} min={1} max={Math.max(nodes, MAX_NODES)} onChange={setNodes} />
      </div>
      {contourMode && glyphName && (
        <ContourEdit
          key={`${glyphName} ${contourMode} ${contours.length}`}
          project={project}
          glyphName={glyphName}
          mode={contourMode}
          onCancel={() => setContourMode(null)}
          onApply={(next, message) => {
            setContourMode(null);
            onChange(next, message);
          }}
        />
      )}
    </>
  );
}
