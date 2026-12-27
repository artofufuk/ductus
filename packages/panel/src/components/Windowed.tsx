import React, { useLayoutEffect, useRef, useState } from "react";

/** Lists up to this long are drawn whole. */
const FEW = 240;
/** Rows above and below those in view, so that a flick does not show bare ground. */
const SPARE_ROWS = 6;

interface WindowedProps<Item> {
  items: readonly Item[];
  children: (item: Item, index: number) => React.ReactNode;
}

function scrollerOf(element: HTMLElement): HTMLElement {
  for (let own: HTMLElement | null = element; own; own = own.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(own).overflowY)) return own;
  }
  return document.documentElement;
}

/**
 * The items of a long list that are in view, and as much room as the others
 * take. The list is the first in its parent, in rows of one height: lines below
 * each other, or the cells of a grid. A font of 65,535 letters would be a
 * million elements otherwise.
 */
export function Windowed<Item>({ items, children }: WindowedProps<Item>) {
  const isLong = items.length > FEW;
  const start = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ from: 0, to: FEW, columns: 1, pitch: 0, gap: 0 });

  useLayoutEffect(() => {
    const list = start.current?.parentElement;
    if (!isLong || !list) return;
    const scroller = scrollerOf(list);
    const look = () => {
      const { display, gridTemplateColumns, rowGap } = getComputedStyle(list);
      const columns = display === "grid" ? Math.max(1, gridTemplateColumns.split(" ").length) : 1;
      const gap = parseFloat(rowGap) || 0;
      const row = start.current?.nextElementSibling?.getBoundingClientRect().height ?? 0;
      // A panel that is closed has no size
      if (row === 0) return;
      const pitch = row + gap;
      const above = list === scroller ? scroller.scrollTop : scroller.getBoundingClientRect().top - list.getBoundingClientRect().top;
      const last = Math.ceil(items.length / columns);
      const first = Math.max(0, Math.min(last - 1, Math.floor(above / pitch)) - SPARE_ROWS);
      const end = Math.min(last, Math.ceil((above + scroller.clientHeight) / pitch) + SPARE_ROWS);
      const next = { from: first * columns, to: Math.max(end, first + 1) * columns, columns, pitch, gap };
      setView((view) => {
        const isSame = view.columns === columns && Math.abs(view.pitch - pitch) < 0.01 && view.gap === gap;
        // Drawn again only when half of the spare rows are used up
        const isEnough = isSame && Math.abs(view.from - next.from) < (SPARE_ROWS / 2) * columns && Math.abs(view.to - next.to) < (SPARE_ROWS / 2) * columns;
        return isEnough ? view : next;
      });
    };
    look();
    const observer = new ResizeObserver(look);
    observer.observe(scroller);
    scroller.addEventListener("scroll", look, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", look);
    };
  }, [isLong, items.length]);

  if (!isLong) return <>{items.map(children)}</>;
  const from = Math.min(view.from, Math.max(0, items.length - view.columns));
  const shown = items.slice(from, Math.max(view.to, from + view.columns));
  const room = (count: number) => {
    const rows = Math.ceil(count / view.columns);
    return { height: Math.max(0, rows * view.pitch - view.gap), gridColumn: "1 / -1", ...(rows === 0 && { display: "none" }) };
  };
  return (
    <>
      <div ref={start} aria-hidden="true" style={room(from)} />
      {shown.map((item, i) => children(item, from + i))}
      <div aria-hidden="true" style={room(items.length - from - shown.length)} />
    </>
  );
}
