import React, { useLayoutEffect, useRef, useState } from "react";

/** The least width of a button, with the gap after it. */
const BUTTON_PITCH = 19;
const SIDE_PADDING = 8;

/**
 * The row of icon buttons below a view. In a narrow panel the buttons first
 * move closer together; where even that is not enough they stand in rows of
 * the same length, one under the other, so that none is ever cut off.
 */
export function ToolbarFooter({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  const ref = useRef<HTMLElement | null>(null);
  const [columns, setColumns] = useState(0);

  useLayoutEffect(() => {
    const footer = ref.current;
    if (!footer) return;
    const measure = () => {
      const buttons = footer.querySelectorAll("button").length;
      const perRow = Math.max(1, Math.floor((footer.clientWidth - SIDE_PADDING + 1) / BUTTON_PITCH));
      const rows = Math.ceil(buttons / perRow);
      setColumns(rows > 1 ? Math.ceil(buttons / rows) : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    return () => observer.disconnect();
  });

  return (
    <footer
      ref={ref}
      className={`ai-native-footer ${columns > 0 ? "is-wrapped" : ""}`}
      style={columns > 0 ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : style}
    >
      {children}
    </footer>
  );
}
