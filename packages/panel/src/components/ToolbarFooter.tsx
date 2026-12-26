import React, { useLayoutEffect, useRef } from "react";

/** Widths of a button, all odd: its icon has a pixel in the middle, and so must it. */
const WIDTHS = [21, 19, 17, 15];
const GAP = 1;
const GROUP_GAP = 4;
const SIDE_PADDING = 20;

/**
 * The row of icon buttons below a view, always a single one, as in
 * Illustrator's panels. In a narrow panel the buttons first move closer
 * together. Where even that is not enough, those with a `data-overflow` step
 * back, the lowest number first; the menu of the panel has them all the same.
 */
export function ToolbarFooter({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  const ref = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const footer = ref.current;
    if (!footer) return;
    const measure = () => {
      const buttons = [...footer.querySelectorAll<HTMLElement>("button")];
      const words = buttons.filter((button) => button.classList.contains("ai-text-btn"));
      const taken =
        SIDE_PADDING + footer.querySelectorAll(".is-group-start").length * GROUP_GAP + words.reduce((sum, button) => sum + button.offsetWidth + GAP, 0);
      const room = footer.clientWidth - taken + GAP;
      const icons = buttons.length - words.length;
      const width = WIDTHS.find((own) => icons * (own + GAP) <= room) ?? WIDTHS[WIDTHS.length - 1];
      footer.style.setProperty("--button-width", `${width}px`);
      const fitting = Math.floor(room / (width + GAP));
      const optional = buttons
        .filter((button) => button.dataset.overflow)
        .sort((a, b) => Number(a.dataset.overflow) - Number(b.dataset.overflow));
      optional.forEach((button, i) => {
        button.hidden = i < icons - fitting;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    return () => observer.disconnect();
  });

  return (
    <footer ref={ref} className="ai-native-footer" style={style}>
      {children}
    </footer>
  );
}
