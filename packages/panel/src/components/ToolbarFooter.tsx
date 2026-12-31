import React, { useLayoutEffect, useRef } from "react";

/** Widths of a button, all odd: its icon has a pixel in the middle, and so must it. */
const WIDTHS = [23, 21, 19, 17, 15];
const GAP = 1;
const GROUP_GAP = 4;
const SIDE_PADDING = 20;

/** Move the buttons closer together before giving them a second row. */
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
      const width = WIDTHS.find((own) => icons * (own + GAP) <= room);
      footer.style.setProperty("--button-width", `${width ?? WIDTHS[0]}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    // Buttons stand in groups, and one with words can get other words
    const changes = typeof MutationObserver !== "undefined" ? new MutationObserver(measure) : null;
    changes?.observe(footer, { childList: true, characterData: true, subtree: true });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      changes?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <footer ref={ref} className="ai-native-footer" style={style}>
      {children}
    </footer>
  );
}
