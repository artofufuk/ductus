import React, { useEffect, useRef, useState } from "react";
import { askUser } from "../lib/alert";
import { isRunningInIllustrator } from "../lib/cep";
import { deleteGlyphArtboardInIllustrator } from "../lib/illustrator";
import { deleteLetters, exportLetters, labelLetters, LABELS } from "../lib/letters";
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

  const remove = async () => {
    if (!(await askUser(`Delete ${count}?`, "The artboards are deleted with their drawings, in every master, and so is the kerning."))) return;
    commit(deleteLetters(project, letters), `Deleted ${count}`);
    onDeleted();
    if (isRunningInIllustrator()) for (const glyphName of letters) await deleteGlyphArtboardInIllustrator({ glyphName }).catch(() => {});
  };

  return (
    <div ref={root} className="ai-flyout-wrap">
      <button type="button" className={`ai-flat-icon-btn ${isOpen ? "is-active" : ""}`} title="Label, Export or Delete the Chosen Letters" aria-label="Letters" disabled={letters.length === 0} onClick={() => setOpen((open) => !open)}>
        <Icon name="label" />
      </button>
      {isOpen && (
        <div className="ai-flyout-popover" role="menu">
          <div className="ai-label-row">
            {LABELS.map(({ id, name, color }) => (
              <button key={id} type="button" role="menuitem" className={`ai-label-dot ${label === id ? "is-selected" : ""}`} style={{ background: color }} title={name} aria-label={`Label ${name}`} onClick={() => run(() => commit(labelLetters(project, letters, id), `${count}: ${name}`))} />
            ))}
          </div>
          <button type="button" role="menuitem" className="ai-flyout-item" disabled={!letters.some((name) => project.glyphs[name].label)} onClick={() => run(() => commit(labelLetters(project, letters, undefined), `${count}: no label`))}>
            No Label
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
