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
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeIdxRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value));

  const focusOption = (index: number) => {
    const list = optionsRef.current;
    if (list.length === 0) return;
    const clamped = Math.max(0, Math.min(list.length - 1, index));
    activeIdxRef.current = clamped;
    optionRefs.current[clamped]?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    if (listRef.current && rootRef.current) placeList(listRef.current, rootRef.current, direction, align);
    focusOption(selectedIndex);
  }, [open, direction, align, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const stop = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    const onKey = (e: KeyboardEvent) => {
      const list = optionsRef.current;
      const current = activeIdxRef.current;
      if (e.key === "Tab") {
        // On from the button, as if the menu had never been open
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (list.length === 0 && e.key !== "Escape") return;
      if (e.key === "ArrowDown") {
        stop(e);
        focusOption(current + 1);
      } else if (e.key === "ArrowUp") {
        stop(e);
        focusOption(current - 1);
      } else if (e.key === "Home") {
        stop(e);
        focusOption(0);
      } else if (e.key === "End") {
        stop(e);
        focusOption(list.length - 1);
      } else if (e.key === "Escape") {
        stop(e);
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "Enter" || e.key === " ") {
        stop(e);
        const chosen = list[current];
        if (chosen) onChangeRef.current(chosen.value);
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        for (let offset = 1; offset <= list.length; offset++) {
          const next = (current + offset) % list.length;
          if (list[next].label.toLowerCase().startsWith(lower)) {
            stop(e);
            focusOption(next);
            break;
          }
        }
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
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
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`ai-menu-trigger ${open ? "is-open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (!open && e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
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
        <div ref={listRef} role="listbox" className={`ai-menu-popover ${align === "right" ? "align-right" : ""}`}>
          {options.map((opt, idx) => {
            const active = opt.value === value;
            return (
              <React.Fragment key={opt.value}>
                {opt.dividerBefore && <div className="ai-menu-divider" />}
                <button
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={active}
                  tabIndex={-1}
                  className={`ai-menu-item ${active ? "is-selected" : ""}`}
                  onFocus={() => {
                    activeIdxRef.current = idx;
                  }}
                  onClick={(e) => {
                    onChange(opt.value);
                    setOpen(false);
                    // Not after the mouse: Return would open the menu again, and not export the font
                    if (e.detail === 0) triggerRef.current?.focus();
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
