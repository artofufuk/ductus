import { hasOutline, interpolateGlyph, styleNameAt } from "@ductus/font-engine";
import type { FontInstance, FontProject } from "@ductus/shared";
import { useMemo, useState } from "react";
import { Icon } from "../../components/Icons";
import { contoursToSvgPath } from "../../lib/svg-path";
import { NameInput } from "./NameInput";
import { PlaceFields } from "./PlaceFields";
import { shortPlace } from "./places";
import type { useStyles } from "./use-styles";

type Styles = ReturnType<typeof useStyles>;

/** Letters that show weight, width and slant, as far as they are drawn. */
const SAMPLE = "Hamburgefontsiv";
const LEAST_LETTERS = 3;
const MOST_LETTERS = 12;

function sampleAt(project: FontProject, at: Record<string, number>): { letters: { x: number; path: string }[]; width: number } {
  const drawn = Object.values(project.glyphs).filter(hasOutline);
  const byCharacter = new Map(drawn.map(({ character, name }) => [character, name]));
  const inSample = [...SAMPLE].flatMap((character) => byCharacter.get(character) ?? []);
  const names = inSample.length >= LEAST_LETTERS ? inSample : drawn.map(({ name }) => name);
  let x = 0;
  const letters = names.slice(0, MOST_LETTERS).flatMap((name) => {
    const layer = interpolateGlyph(project, name, at);
    if (!layer) return [];
    const letter = { x, path: contoursToSvgPath(layer.contours, project.metrics.ascender) };
    x += layer.advanceWidth;
    return [letter];
  });
  return { letters, width: Math.max(1, x) };
}

/** Letters at a place of the axes, and the list of the styles that have a name. */
export function StylesTab({ project, styles: { styles, at, chosen, goTo, rename } }: { project: FontProject; styles: Styles }) {
  const { axes, metrics } = project;
  const sample = useMemo(() => sampleAt(project, at), [project, at]);
  const [renamed, setRenamed] = useState<FontInstance | null>(null);
  return (
    <>
      <div className="ai-char-panel" style={{ flexShrink: 0 }}>
        {sample.letters.length > 0 && (
          <svg className="ai-style-sample" viewBox={`0 0 ${sample.width} ${metrics.ascender - metrics.descender}`} preserveAspectRatio="xMidYMid meet" aria-label={chosen?.name ?? styleNameAt(at)}>
            {sample.letters.map((letter, i) => (
              <path key={i} d={letter.path} transform={`translate(${letter.x} 0)`} />
            ))}
          </svg>
        )}
        {axes.length > 0 && (
          <div className="ai-char-grid">
            <PlaceFields only={new Set(axes.map(({ tag }) => tag))} place={{ wght: at.wght ?? 400, wdth: at.wdth ?? 100, slnt: at.slnt ?? 0 }} onChange={(tag, value) => goTo({ ...at, [tag]: value })} />
          </div>
        )}
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", borderTop: "1px solid var(--ai-border)" }}>
        <div className="ai-term-box ai-mono">
          {styles.length === 0 && (
            <div className="ai-empty-note" style={{ fontFamily: "inherit", paddingLeft: 28 }}>
              {axes.length === 0 ? "Add a master first, such as Bold." : "No styles yet."}
            </div>
          )}
          {styles.map((style, i) => (
            <div
              key={`${style.name}|${JSON.stringify(style.location)}`}
              className={`ai-term-row ${style === chosen ? "is-selected" : ""}`}
              style={{ gridTemplateColumns: "25px minmax(0, 1fr) auto" }}
              title={`${style.name} — double-click to rename`}
              onClick={() => goTo(style.location)}
              onDoubleClick={() => setRenamed(style)}
            >
              <span className="ai-term-ln">{i + 1}</span>
              {renamed === style ? (
                <NameInput autoFocus title="Name of the Style" value={style.name} onLeave={() => setRenamed(null)} onCommit={(name) => rename(style, name)} />
              ) : (
                <span className="ai-term-label">{style.name}</span>
              )}
              <span className="ai-term-result">{shortPlace(style.location, axes)}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

interface StylesToolsProps {
  styles: Styles;
  hasAxes: boolean;
  showsPreview: boolean;
  onTogglePreview: () => void;
}

export function StylesTools({ styles: { absent, chosen, addMissing, addHere, remove }, hasAxes, showsPreview, onTogglePreview }: StylesToolsProps) {
  return (
    <>
      <button type="button" className={`ai-flat-icon-btn ${showsPreview ? "is-active" : ""}`} title="Preview the Style on the Artboard" aria-label="Preview Style" onClick={onTogglePreview}>
        <Icon name="eye" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Add All Usual Styles" aria-label="Add All Styles" disabled={absent.length === 0} onClick={addMissing}>
        <Icon name="checkAll" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Add This Style" aria-label="Add Style" disabled={!hasAxes || chosen !== undefined} onClick={addHere}>
        <Icon name="plus" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Delete Style" aria-label="Delete Style" disabled={!chosen} onClick={remove}>
        <Icon name="trash" />
      </button>
    </>
  );
}
