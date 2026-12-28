import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeOfList, visibleArea, widestList } from "../lib/menu-place";

export interface MenuOption {
  value: string;
  label: string;
  dividerBefore?: boolean;
}

interface MenuSelectProps {
  value: string;
  options: MenuOption[];
  onChange: (value: string) => void;
  width?: number | string;
  align?: "left" | "right";
  direction?: "down" | "up";
  className?: string;
}

function placeList(list: HTMLElement, field: HTMLElement, wish: "down" | "up", align: "left" | "right"): void {
  const [area, box] = [visibleArea(field), field.getBoundingClientRect()];
  list.style.maxWidth = `${widestList(box, area)}px`;
  const { isUp, maxHeight, shift } = placeOfList(box, list.getBoundingClientRect(), area, wish, align);
  list.classList.toggle("dir-up", isUp);
  list.style.maxHeight = `${maxHeight}px`;
  list.style.transform = shift === 0 ? "" : `translateX(${shift}px)`;
}

/**
 * Custom Adobe Illustrator-style popover dropdown matching Illustrator's
 * dark #484848 menu list with checkmark and neutral selected state.
 */
export function MenuSelect({
  value,
  options,
  onChange,
  width = 160,
  align = "left",
  direction = "down",
  className
}: MenuSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (open && listRef.current && rootRef.current) placeList(listRef.current, rootRef.current, direction, align);
  }, [open, direction, align]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div
      ref={rootRef}
      className={`ai-menu-select ${className ?? ""}`}
      style={{ width }}
    >
      <button
        type="button"
        className={`ai-menu-trigger ${open ? "is-open" : ""}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ai-menu-trigger-label">{current?.label ?? value}</span>
        <span className="ai-menu-chevron" aria-hidden="true">
          <svg
            width="8"
            height="5"
            viewBox="0 0 8 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M1 1l3 3 3-3" />
          </svg>
        </span>
      </button>

      {open && (
        <div ref={listRef} className={`ai-menu-popover ${align === "right" ? "align-right" : ""}`}>
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <React.Fragment key={opt.value}>
                {opt.dividerBefore && <div className="ai-menu-divider" />}
                <button
                  type="button"
                  className={`ai-menu-item ${active ? "is-selected" : ""}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="ai-menu-check">
                    {active && (
                      <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 6.2 L4.8 9 L10 3.2" />
                      </svg>
                    )}
                  </span>
                  <span className="ai-menu-item-label">{opt.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
