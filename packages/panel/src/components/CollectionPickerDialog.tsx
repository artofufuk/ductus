import type { FontFaceSummary } from "@ductus/font-engine";
import { useEffect, useState } from "react";

export interface CollectionPickerDialogProps {
  fileName: string;
  faces: readonly FontFaceSummary[];
  onChoose: (index: number | null) => void;
}

/** Modal picker shown when opening a TTC, OTC, or WOFF2 font collection containing multiple fonts. */
export function CollectionPickerDialog({ fileName, faces, onChoose }: CollectionPickerDialogProps) {
  const [selected, setSelected] = useState(faces[0]?.index ?? 0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onChoose(null);
      } else if (event.key === "Enter") {
        event.preventDefault();
        onChoose(selected);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChoose, selected]);

  return (
    <div className="ai-dialog-backdrop" role="dialog" aria-modal="true" aria-label={`Choose font from ${fileName}`}>
      <div className="ai-dialog">
        <div className="ai-dialog-body is-list">
          <p className="ai-dialog-label">
            &ldquo;{fileName}&rdquo; contains {faces.length} fonts. Choose which one to open:
          </p>
          <div className="ai-list" role="listbox" aria-label="Fonts in collection">
            {faces.map((face) => {
              const isSelected = face.index === selected;
              return (
                <button
                  key={face.index}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`ai-list-row ${isSelected ? "is-selected" : ""}`}
                  onClick={() => setSelected(face.index)}
                  onDoubleClick={() => onChoose(face.index)}
                >
                  <span className="ai-mono">#{face.index}</span>{" "}
                  <strong>{face.family}</strong> {face.style}
                  {" — "}
                  <span>
                    w{face.weight} · {face.glyphCount} glyphs{face.isVariable ? " · Variable" : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <footer className="ai-dialog-footer">
          <button type="button" className="ai-dialog-button" onClick={() => onChoose(null)}>
            Cancel
          </button>
          <button type="button" className="ai-dialog-button is-default" onClick={() => onChoose(selected)}>
            Open
          </button>
        </footer>
      </div>
    </div>
  );
}
