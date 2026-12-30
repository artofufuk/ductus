import React, { useEffect, useRef, useState } from "react";
import { ValueField } from "./ValueField";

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
  /** There is nothing to change: the field shows a dash. */
  isDisabled?: boolean;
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
  isDisabled = false,
  onChange
}: StepperFieldProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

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

  const numberIn = (text: string) => {
    const digits = text.replace(/[^0-9.-]/g, "");
    return digits === "" ? NaN : Number(digits);
  };

  const commit = (text: string) => {
    const next = clamp(numberIn(text));
    // What was not changed is no edit, and no step to undo
    if (!Number.isNaN(next) && next !== Math.round(value)) onChange(next);
  };

  const nudge = (delta: number) => {
    const next = clamp(value + delta);
    if (next !== value) onChange(next);
  };

  return (
    <div ref={wrapRef} className={`ai-char-field ${isDisabled ? "is-disabled" : ""}`} title={title}>
      <span className="ai-char-icon" aria-hidden="true">
        {icon}
      </span>

      <div className="ai-char-combo">
        <div className="ai-char-spinners">
          <button
            type="button"
            className="ai-char-spin-btn"
            tabIndex={-1}
            disabled={isDisabled}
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
            disabled={isDisabled}
            aria-label={`Decrease ${title}`}
            onClick={() => nudge(-step)}
          >
            <svg width="8" height="5" viewBox="0 0 8 5" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 1l3 3 3-3" />
            </svg>
          </button>
        </div>

        <ValueField
          className="ai-char-input"
          aria-label={title}
          disabled={isDisabled}
          value={isDisabled ? "–" : `${Math.round(value)}${suffix}`}
          plain={String(Math.round(value))}
          step={(text, delta) => {
            const next = clamp(numberIn(text) + delta * step);
            return Number.isNaN(next) ? null : String(next);
          }}
          onCommit={commit}
        />

        {presets && presets.length > 0 && !isDisabled && (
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
