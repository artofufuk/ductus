import React, { useLayoutEffect, useRef } from "react";

/** The least width of a button, with the gap after it. */
const BUTTON_PITCH = 17;
const GROUP_GAP = 4;
const SIDE_PADDING = 8;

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
      const gaps = footer.querySelectorAll(".is-group-start").length * GROUP_GAP;
      const room = Math.floor((footer.clientWidth - SIDE_PADDING - gaps) / BUTTON_PITCH);
      const optional = buttons
        .filter((button) => button.dataset.overflow)
        .sort((a, b) => Number(a.dataset.overflow) - Number(b.dataset.overflow));
      optional.forEach((button, i) => {
        button.hidden = i < buttons.length - room;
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
