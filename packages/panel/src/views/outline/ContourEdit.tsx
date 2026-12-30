import type { FontProject } from "@ductus/shared";
import { contoursBounds } from "@ductus/font-engine";
import { useMemo, useState } from "react";
import { MenuSelect, type MenuOption } from "../../components/MenuSelect";
import { contoursOf, hasOtherShapes, withContour, withoutContour, type NewContour } from "../../lib/measured-edit";
import { contoursToSvgPath } from "../../lib/svg-path";

interface ContourEditProps {
  project: FontProject;
  glyphName: string;
  /** Whether one is added or taken out. */
  mode: "add" | "remove";
  onApply: (project: FontProject, message: string) => void;
  onCancel: () => void;
}

/** Which contour comes or goes is for the person to say: this shows it before anything changes. */
export function ContourEdit({ project, glyphName, mode, onApply, onCancel }: ContourEditProps) {
  const contours = useMemo(() => contoursOf(project, glyphName), [project, glyphName]);
  const [choice, setChoice] = useState(mode === "add" ? (contours.length > 0 ? "copy:0" : "rectangle") : String(contours.length - 1));
  const numbered = (prefix: string, value: (i: number) => string): MenuOption[] => contours.map((contour, i) => ({ value: value(i), label: `${prefix} ${i + 1} (${contour.nodes.length} nodes)` }));
  const options: MenuOption[] =
    mode === "add"
      ? [...numbered("Copy of Contour", (i) => `copy:${i}`), { value: "rectangle", label: "New Rectangle", dividerBefore: contours.length > 0 }, { value: "ellipse", label: "New Ellipse" }]
      : numbered("Contour", String);
  const what: NewContour = choice.startsWith("copy:") ? { copyOf: Number(choice.slice(5)) } : (choice as "rectangle" | "ellipse");
  const next = useMemo(() => (mode === "add" ? withContour(project, glyphName, what) : withoutContour(project, glyphName, Number(choice))), [project, glyphName, mode, choice]);
  const [before, after] = [contours, contoursOf(next, glyphName)];
  const marked = mode === "add" ? after.slice(-1) : [contours[Number(choice)]].filter(Boolean);
  const plain = mode === "add" ? before : after;
  const box = contoursBounds([...before, ...after]) ?? { xMin: 0, xMax: 1, yMin: 0, yMax: 1 };
  const pad = Math.max(box.xMax - box.xMin, box.yMax - box.yMin) * 0.06;
  const letter = project.glyphs[glyphName]?.character ?? glyphName;
  return (
    <div className="ai-contour-edit" role="group" aria-label={mode === "add" ? "Add a Contour" : "Remove a Contour"}>
      <svg viewBox={`${box.xMin - pad} ${-box.yMax - pad} ${box.xMax - box.xMin + 2 * pad} ${box.yMax - box.yMin + 2 * pad}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${letter} with the change`}>
        <path className="ai-contour-edit-plain" d={contoursToSvgPath(plain, 0)} fillRule="nonzero" />
        <path className={`ai-contour-edit-marked ${mode === "remove" ? "is-going" : ""}`} d={contoursToSvgPath(marked, 0)} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="ai-contour-edit-fields">
        <MenuSelect className="ai-menu-select--char" width="100%" value={choice} options={options} onChange={setChoice} />
        {hasOtherShapes(project, glyphName) && <p>Masters with other points keep their outlines, and cannot be interpolated with this one after that.</p>}
        <div className="ai-contour-edit-buttons">
          <button type="button" className="ai-dialog-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="ai-dialog-button is-default" disabled={mode === "remove" && contours.length === 0} onClick={() => onApply(next, mode === "add" ? `Added a contour to ${letter}` : `Removed contour ${Number(choice) + 1} of ${letter}`)}>
            {mode === "add" ? "Add" : "Remove"}
          </button>
        </div>
      </div>
    </div>
  );
}
