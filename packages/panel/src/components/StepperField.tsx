import React, { useEffect, useRef, useState } from "react";

export interface StepperPreset {
  label: string;
  value: number;
}

interface StepperFieldProps {
  icon: React.ReactNode;
  title: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  presets?: StepperPreset[];
  onChange: (next: number) => void;
}

/**
 * Native Adobe Illustrator Character-panel numeric stepper combo:
 * [Icon] [ ˄/˅ | value | ▾ ]
 */
export function StepperField({
  icon,
  title,
  value,
  min,
  max,
  step = 1,
  suffix = "",
  presets,
  onChange
}: StepperFieldProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => `${Math.round(value)}${suffix}`);
  const focusedRef = useRef(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(`${Math.round(value)}${suffix}`);
    }
  }, [value, suffix]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const clamp = (n: number) => {
    let v = Math.round(n);
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    return v;
  };

  const commit = (raw: string) => {
    const cleaned = raw.replace(/[^0-9.-]/g, "");
    const parsed = Number(cleaned);
    if (cleaned === "" || Number.isNaN(parsed)) {
      setDraft(`${Math.round(value)}${suffix}`);
      return;
    }
    const next = clamp(parsed);
    // What was not changed is no edit, and no step to undo
    if (next !== Math.round(value)) onChange(next);
    setDraft(`${next}${suffix}`);
  };

  const nudge = (delta: number) => {
    const next = clamp(value + delta);
    if (next !== value) onChange(next);
  };

  return (
    <div ref={wrapRef} className="ai-char-field" title={title}>
      <span className="ai-char-icon" aria-hidden="true">
        {icon}
      </span>

      <div className="ai-char-combo">
        <div className="ai-char-spinners">
          <button
            type="button"
            className="ai-char-spin-btn"
            tabIndex={-1}
            aria-label={`Increase ${title}`}
            onClick={() => nudge(step)}
          >
            <svg width="8" height="5" viewBox="0 0 8 5" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 4L4 1l3 3" />
            </svg>
          </button>
          <button
            type="button"
            className="ai-char-spin-btn"
            tabIndex={-1}
            aria-label={`Decrease ${title}`}
            onClick={() => nudge(-step)}
          >
            <svg width="8" height="5" viewBox="0 0 8 5" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 1l3 3 3-3" />
            </svg>
          </button>
        </div>

        <input
          type="text"
          className="ai-char-input"
          value={draft}
          onFocus={(e) => {
            focusedRef.current = true;
            setDraft(String(Math.round(value)));
            e.target.select();
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            focusedRef.current = false;
            commit(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // Leaving the field commits it
              (e.target as HTMLInputElement).blur();
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              nudge(e.shiftKey ? step * 10 : step);
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              nudge(-(e.shiftKey ? step * 10 : step));
            }
          }}
        />

        {presets && presets.length > 0 && (
          <button
            type="button"
            className={`ai-char-drop-btn ${open ? "is-open" : ""}`}
            tabIndex={-1}
            aria-label={`${title} presets`}
            onClick={() => setOpen((v) => !v)}
          >
            <svg width="8" height="5" viewBox="0 0 8 5" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 1l3 3 3-3" />
            </svg>
          </button>
        )}

        {open && presets && presets.length > 0 && (
          <div className="ai-char-popover">
            {presets.map((p) => (
              <button
                key={`${p.label}-${p.value}`}
                type="button"
                className={`ai-flyout-item ${Math.round(value) === p.value ? "is-selected" : ""}`}
                onClick={() => {
                  onChange(clamp(p.value));
                  setOpen(false);
                }}
              >
                <span>{p.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
