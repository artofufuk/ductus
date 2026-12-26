/** The two drawers of the main panel, left and right, and the panels that were taken out of them. */
import React, { useEffect, useRef, useState } from "react";
import type { PanelView } from "../panels";
import { resizeCepPanel } from "./cep";
import { openPanel } from "./panel-window";

export type Side = "left" | "right";

const DEFAULT_WIDTH = 274;
const MIN_WIDTH = 236;
const MAX_WIDTH = 420;
const MIN_PANEL_WIDTH = 320;
const PLACES_KEY = "ductus.places.v1";

/** Where each panel was put: a side, or a panel of Illustrator's own. */
type Places = Partial<Record<PanelView, Side | "window">>;

function readPlaces(): Places {
  try {
    return (JSON.parse(window.localStorage.getItem(PLACES_KEY) ?? "{}") as Places) ?? {};
  } catch {
    return {};
  }
}

const otherSide = (side: Side): Side => (side === "left" ? "right" : "left");

export function useDrawers(defaultSide: (view: PanelView) => Side) {
  const [open, setOpen] = useState<Record<Side, PanelView | null>>({ left: null, right: null });
  const [widths, setWidths] = useState<Record<Side, number>>({ left: DEFAULT_WIDTH, right: DEFAULT_WIDTH });
  const [resizing, setResizing] = useState(false);
  const [places, setPlaces] = useState<Places>(readPlaces);
  const latest = useRef({ open, widths, places });
  latest.current = { open, widths, places };

  const remember = (view: PanelView, place: Side | "window") => {
    const next = { ...latest.current.places, [view]: place };
    latest.current.places = next;
    setPlaces(next);
    try {
      window.localStorage.setItem(PLACES_KEY, JSON.stringify(next));
    } catch {
      // It is only not remembered
    }
  };

  /** The panel becomes wider or narrower, and the letters in the middle stay as they are. */
  const change = (next: Partial<Record<Side, PanelView | null>>) => {
    const after = { ...latest.current.open, ...next };
    const widthOf = (drawers: Record<Side, PanelView | null>) =>
      (drawers.left ? latest.current.widths.left : 0) + (drawers.right ? latest.current.widths.right : 0);
    const difference = widthOf(after) - widthOf(latest.current.open);
    latest.current.open = after;
    if (difference !== 0) resizeCepPanel(Math.max(MIN_PANEL_WIDTH, Math.round(window.innerWidth + difference)), window.innerHeight);
    window.requestAnimationFrame(() => setOpen(after));
  };

  const sideOf = (view: PanelView): Side | null => (open.left === view ? "left" : open.right === view ? "right" : null);

  const close = (side: Side) => change({ [side]: null });

  const show = (view: PanelView) => {
    const place = latest.current.places[view] ?? defaultSide(view);
    if (place === "window") {
      openPanel(view);
      return;
    }
    const { open: now } = latest.current;
    if (now.left !== view && now.right !== view) change({ [place]: view });
  };

  const toggle = (view: PanelView) => {
    const { open: now } = latest.current;
    if (now.left === view) close("left");
    else if (now.right === view) close("right");
    else show(view);
  };

  /** Moves a panel to the other side, in exchange for what is there. */
  const move = (from: Side, to: Side) => {
    const view = latest.current.open[from];
    if (!view || from === to) return;
    const other = latest.current.open[to];
    remember(view, to);
    if (other) remember(other, from);
    change({ [from]: other, [to]: view });
  };

  /** Makes a panel of Illustrator's own of it, which can stand anywhere and be docked. */
  const detach = (view: PanelView) => {
    remember(view, "window");
    const { open: now } = latest.current;
    if (now.left === view) close("left");
    if (now.right === view) close("right");
    openPanel(view);
  };

  const dock = (view: PanelView) => {
    remember(view, defaultSide(view));
    show(view);
  };

  const widest = (side: Side) => {
    const letters = Math.max(280, Math.round(window.innerWidth * 0.46));
    const { open: now, widths: all } = latest.current;
    const other = now[otherSide(side)] ? all[otherSide(side)] : 0;
    return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - letters - other));
  };
  const setWidth = (side: Side, width: number) => {
    const rounded = Math.round(Math.max(MIN_WIDTH, Math.min(widest(side), width)));
    if (rounded !== latest.current.widths[side]) setWidths((all) => ({ ...all, [side]: rounded }));
  };

  const startResize = (side: Side, event: React.PointerEvent<HTMLElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    const start = { x: event.clientX, width: latest.current.widths[side] };
    handle.setPointerCapture(event.pointerId);
    setResizing(true);
    const onMove = (e: PointerEvent) => setWidth(side, start.width + (side === "left" ? e.clientX - start.x : start.x - e.clientX));
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      setResizing(false);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("lostpointercapture", onEnd, { once: true });
  };

  useEffect(() => {
    const onResize = () => {
      for (const side of ["left", "right"] as const) if (latest.current.open[side]) setWidth(side, latest.current.widths[side]);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { open, widths, resizing, sideOf, show, toggle, close, move, detach, dock, startResize };
}
