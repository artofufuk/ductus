import type { FontProject } from "@ductus/shared";
import { useMemo, useState } from "react";
import { stageLayout } from "../../components/stage/layout";
import { activeDrawing } from "../../state/project-store";

/** So many letters are compared at first. */
const MOST_COMPARED = 14;
const MOST_LISTED = 60;

/** Letters say more about spacing than the signs that a font begins with. */
const isLetter = ({ glyphs }: FontProject, name: string): boolean => /^\p{L}$/u.test(glyphs[name].character ?? "");

interface SpacingComparisonProps {
  now: FontProject;
  suggested: FontProject;
  /** Letters that would change. */
  names: readonly string[];
  onApply: () => void;
  onCancel: () => void;
}

function Line({ project, names, label, width }: { project: FontProject; names: readonly string[]; label: string; width: number }) {
  const { items } = useMemo(() => stageLayout(project, names, { context: 0, hasKerning: true }), [project, names]);
  const { ascender, descender } = project.metrics;
  return (
    <figure className="ai-compare-line">
      <figcaption>{label}</figcaption>
      <svg viewBox={`0 0 ${width} ${ascender - descender}`} preserveAspectRatio="xMinYMid meet" role="img" aria-label={`${label}: ${items.map(({ char }) => char).join("")}`}>
        {items.map(({ index, x, pathD }) => (
          <path key={index} d={pathD} transform={`translate(${x} 0)`} />
        ))}
      </svg>
    </figure>
  );
}

/** How letters stand now and how they would, in the same size. The font changes only with Apply. */
export function SpacingComparison({ now, suggested, names, onApply, onCancel }: SpacingComparisonProps) {
  const [text, setText] = useState("");
  const shown = useMemo(() => {
    const byCharacter = new Map(Object.values(now.glyphs).map(({ character, name }) => [character, name]));
    const typed = [...text].flatMap((char) => byCharacter.get(char) ?? []);
    return typed.length > 0 ? typed : [...names].sort((a, b) => Number(isLetter(now, b)) - Number(isLetter(now, a))).slice(0, MOST_COMPARED);
  }, [now, names, text]);
  const width = Math.max(...[now, suggested].map((font) => stageLayout(font, shown, { context: 0, hasKerning: true }).totalWidth));
  const widthOf = (font: FontProject, name: string) => Math.round(activeDrawing(font, font.glyphs[name]).advanceWidth);
  const count = `${names.length} ${names.length === 1 ? "Letter" : "Letters"}`;

  if (names.length === 0) {
    return (
      <section className="ai-choice" aria-label="Suggested Spacing">
        <span>These letters are spaced so already.</span>
        <div className="ai-contour-edit-buttons">
          <button type="button" className="ai-dialog-button" onClick={onCancel}>
            Close
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="ai-choice" aria-label="Suggested Spacing">
      <Line project={now} names={shown} label="Now" width={width} />
      <Line project={suggested} names={shown} label="Suggested" width={width} />
      <input type="text" className="ai-kern-val" aria-label="Text to Compare" placeholder="Other text to compare" value={text} onChange={(e) => setText(e.target.value)} />
      <ul className="ai-compare-widths" aria-label="Widths">
        {names.slice(0, MOST_LISTED).map((name) => (
          <li key={name}>{`${now.glyphs[name].character ?? name} ${widthOf(now, name)} \u2192 ${widthOf(suggested, name)}`}</li>
        ))}
        {names.length > MOST_LISTED && <li>{`and ${names.length - MOST_LISTED} more`}</li>}
      </ul>
      <div className="ai-contour-edit-buttons">
        <button type="button" className="ai-dialog-button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="ai-dialog-button is-default" onClick={onApply}>
          {`Apply to ${count}`}
        </button>
      </div>
    </section>
  );
}
