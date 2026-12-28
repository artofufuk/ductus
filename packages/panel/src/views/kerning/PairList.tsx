import { useState } from "react";
import { Windowed } from "../../components/Windowed";
import { highlightText } from "../../lib/highlight";
import type { DisplayPair } from "./pairs";

interface PairListProps {
  pairs: readonly DisplayPair[];
  /** Of the pair that is worked on. */
  activeKey: string | undefined;
  query: string;
  onActivate: (key: string) => void;
  onKern: (pair: DisplayPair, value: number) => void;
}

/** The pairs below each other. A click on a value edits it. */
export function PairList({ pairs, activeKey, query, onActivate, onKern }: PairListProps) {
  const [editedKey, setEditedKey] = useState<string | null>(null);
  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
      <div className="ai-term-box ai-mono">
        {pairs.length === 0 ? (
          <div className="ai-empty-note" style={{ fontFamily: "inherit", paddingLeft: 28 }}>
            Open glyphs on artboards or click + to add a pair.
          </div>
        ) : (
          <Windowed items={pairs}>
            {(pair, i) => {
              const { key, left, right, leftChar, rightChar, value } = pair;
              const isActive = key === activeKey;
              const shown = value > 0 ? `+${value}` : String(value);
              return (
                <div key={key} className={`ai-term-row ${isActive ? "is-selected" : ""}`} style={{ gridTemplateColumns: "25px minmax(0, 1fr) 56px" }} onClick={() => onActivate(key)} title={`${left} / ${right} · ${shown} UPM`}>
                  <span className="ai-term-ln">{i + 1}</span>
                  <span className="ai-term-label">{highlightText(`${leftChar}  ${rightChar}`, query)}</span>
                  {editedKey === key ? (
                    <ValueInput value={value} onChange={(next) => onKern(pair, next)} onLeave={() => setEditedKey(null)} />
                  ) : (
                    <span
                      className="ai-term-hex"
                      style={{ color: value !== 0 ? "var(--ink-ff)" : isActive ? "var(--ink-d4)" : "var(--ink-88)" }}
                      title="Click to edit kerning value (UPM)"
                      onClick={(e) => {
                        e.stopPropagation();
                        onActivate(key);
                        setEditedKey(key);
                      }}
                    >
                      {highlightText(shown, query)}
                    </span>
                  )}
                </div>
              );
            }}
          </Windowed>
        )}
      </div>
    </div>
  );
}

/** The arrow keys kern at once; what is typed counts when the field is left. */
function ValueInput({ value, onChange, onLeave }: { value: number; onChange: (value: number) => void; onLeave: () => void }) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const typed = Math.round(Number(draft));
    if (draft.trim() !== "" && Number.isFinite(typed) && typed !== value) onChange(typed);
    onLeave();
  };
  const move = (by: number) => {
    const next = Math.round(Number(draft) || 0) + by;
    setDraft(String(next));
    onChange(next);
  };
  return (
    <input
      type="number"
      className="ai-term-edit ai-mono"
      autoFocus
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") onLeave();
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          move((e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1));
        }
      }}
    />
  );
}
