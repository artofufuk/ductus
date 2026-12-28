import { useEffect, useState } from "react";

interface NameInputProps {
  value: string;
  title: string;
  onCommit: (name: string) => void;
  autoFocus?: boolean;
  onLeave?: () => void;
}

/** The name of a master or a style, which counts when the field is left. */
export function NameInput({ value, title, onCommit, autoFocus = false, onLeave }: NameInputProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft.trim() && draft.trim() !== value) onCommit(draft.trim());
    else setDraft(value);
    onLeave?.();
  };
  return (
    <div className="ai-char-select-wrap" title={title}>
      <input
        type="text"
        className="ai-char-select-input"
        style={{ cursor: "text" }}
        aria-label={title}
        autoFocus={autoFocus}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setDraft(value);
            onLeave?.();
          }
        }}
      />
    </div>
  );
}
