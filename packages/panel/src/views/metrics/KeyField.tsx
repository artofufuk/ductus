import { useEffect, useState } from "react";
import type { FieldIconName } from "../../components/icon-paths";
import { FieldIcon } from "../../components/Icons";

interface KeyFieldProps {
  icon: FieldIconName;
  title: string;
  value: string;
  isDisabled: boolean;
  onCommit: (value: string) => void;
}

/** A metrics key, which counts when the field is left: half of one would already space the letter. */
export function KeyField({ icon, title, value, isDisabled, onCommit }: KeyFieldProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="ai-char-field" title={title}>
      <span className="ai-char-icon" aria-hidden="true">
        <FieldIcon name={icon} />
      </span>
      <div className="ai-char-combo">
        <input
          className="ai-char-input ai-mono"
          aria-label={title}
          disabled={isDisabled}
          placeholder="=H"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft.trim() !== value) onCommit(draft.trim());
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setDraft(value);
          }}
        />
      </div>
    </div>
  );
}
