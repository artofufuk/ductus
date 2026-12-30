import { useEffect, useRef, useState } from "react";
import { exportLetters, labelLetters, LABELS } from "../lib/letters";
import { useDeleteLetters } from "../lib/use-delete-letters";
import { useStudio } from "../state/project-store";
import { Icon } from "./Icons";

/** Commands for the letters that are chosen in the sheet, or the one that is worked on. */
export function LettersMenu({ names, onDeleted }: { names: readonly string[]; onDeleted: () => void }) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const [isOpen, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!isOpen) return;
    const onDown = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  const letters = names.filter((name) => project.glyphs[name]);
  const count = letters.length === 1 ? (project.glyphs[letters[0]].character ?? letters[0]) : `${letters.length} Letters`;
  const label = letters.length > 0 && letters.every((name) => project.glyphs[name].label === project.glyphs[letters[0]].label) ? project.glyphs[letters[0]].label : undefined;
  const isExported = letters.some((name) => project.glyphs[name].export !== false);
  const run = (action: () => void) => {
    setOpen(false);
    action();
  };
  const commit = (next: typeof project, message: string) => dispatch({ type: "COMMIT_PROJECT", project: next, message });

  const deleteLetters = useDeleteLetters();
  const remove = async () => {
    if (await deleteLetters(letters)) onDeleted();
  };

  return (
    <div ref={root} className="ai-flyout-wrap">
      <button type="button" className={`ai-flat-icon-btn ${isOpen ? "is-active" : ""}`} title="Label, Export or Delete the Chosen Letters" aria-label="Letters" disabled={letters.length === 0} onClick={() => setOpen((open) => !open)}>
        <Icon name="label" />
      </button>
      {isOpen && (
        <div className="ai-flyout-popover" role="menu">
          {LABELS.map(({ id, name, color, mark }) => (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={label === id}
              className="ai-flyout-item"
              style={{ display: "flex", alignItems: "center", gap: 8 }}
              onClick={() => run(() => commit(labelLetters(project, letters, id), `${count}: ${name}`))}
            >
              <span className="ai-label-dot" aria-hidden="true" style={{ background: color }}>{mark}</span>
              {name}
              {label === id && <Icon name="check" style={{ marginLeft: "auto" }} />}
            </button>
          ))}
          <button type="button" role="menuitem" className="ai-flyout-item" disabled={!letters.some((name) => project.glyphs[name].label)} onClick={() => run(() => commit(labelLetters(project, letters, undefined), `${count}: no label`))}>
            Clear Label
          </button>
          <div className="ai-menu-divider" />
          <button type="button" role="menuitem" className="ai-flyout-item" onClick={() => run(() => commit(exportLetters(project, letters, !isExported), `${count}: ${isExported ? "not exported" : "exported"}`))}>
            {isExported ? "Leave Out of the Font" : "Put into the Font"}
          </button>
          <div className="ai-menu-divider" />
          <button type="button" role="menuitem" className="ai-flyout-item" onClick={() => run(() => void remove())}>
            Delete {count}…
          </button>
        </div>
      )}
    </div>
  );
}
