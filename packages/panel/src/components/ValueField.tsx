import React, { useLayoutEffect, useRef, useState } from "react";

interface ValueFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "type" | "onChange" | "onFocus" | "onBlur" | "step"> {
  /** What the field shows while nobody types in it. */
  value: string;
  /** What there is to edit, where that is not all of it: "100" of "100%". */
  plain?: string;
  /** The text that the arrow keys make of the one in the field, or null where they do nothing. `delta` is 1, or 10 with Shift, up or down. */
  step?: (text: string, delta: number) => string | null;
  /** For a text that is another one than before. What is no value is left out, and the field shows the old one again. */
  onCommit: (text: string) => void;
}

/**
 * A field for a value of the font. All of it is selected when somebody goes
 * into it, so that what is typed takes its place. It counts when the field is
 * left or with Enter, and with every arrow key; Escape takes it back.
 */
export function ValueField({ value, plain = value, step, onCommit, onKeyDown, ...rest }: ValueFieldProps) {
  /** Null while nobody types. */
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The text that has counted already. */
  const settledRef = useRef(plain);
  const isEditing = draft !== null;

  // When the text to edit stands in the field: a new text loses what was selected before
  useLayoutEffect(() => {
    if (isEditing) inputRef.current?.select();
  }, [isEditing]);

  const settle = (text: string) => {
    if (text.trim() === settledRef.current.trim()) return;
    settledRef.current = text;
    onCommit(text);
  };

  return (
    <input
      {...rest}
      ref={inputRef}
      type="text"
      value={draft ?? value}
      onFocus={() => {
        settledRef.current = plain;
        setDraft(plain);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setDraft(null);
        if (draft !== null) settle(draft);
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") setDraft(settledRef.current);
        else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && step) {
          e.preventDefault();
          const next = step(draft ?? plain, (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1));
          if (next === null) return;
          setDraft(next);
          settle(next);
        }
      }}
    />
  );
}

/** What the arrow keys do to a whole number; nothing to a text that is none. */
export function stepNumber(text: string, delta: number): string | null {
  const number = Number(text);
  return text.trim() === "" || Number.isNaN(number) ? null : String(Math.round(number) + delta);
}
