import React, { useEffect, useState } from "react";

/** Text that counts when the field is left, and not while it is typed. */
export function TextInput({ value, title, onCommit, autoFocus = false, placeholder }: { value: string; title: string; onCommit: (value: string) => void; autoFocus?: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      type="text"
      className="ai-kern-val ai-mono"
      title={title}
      aria-label={title}
      autoFocus={autoFocus}
      placeholder={placeholder}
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
  );
}

export function NumberInput({ value, title, onCommit }: { value: number; title: string; onCommit: (value: number) => void }) {
  // What is no number leaves the value as it was
  const [attempt, setAttempt] = useState(0);
  return (
    <TextInput
      key={attempt}
      title={title}
      value={String(value)}
      onCommit={(text) => {
        const next = Number(text);
        if (text !== "" && Number.isFinite(next)) onCommit(next);
        else setAttempt((n) => n + 1);
      }}
    />
  );
}
