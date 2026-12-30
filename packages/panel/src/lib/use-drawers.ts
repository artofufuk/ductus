/** The two drawers of the main panel, left and right, and the panels that were taken out of them. */
import React, { useEffect, useRef, useState } from "react";
import type { PanelView } from "../panels";
import { resizeCepPanel } from "./cep";
import { openPanel } from "./panel-window";
import { useStableCallback } from "./use-stable-callback";

export const SIDES = ["left", "right"] as const;
export type Side = (typeof SIDES)[number];

const DEFAULT_WIDTH = 274;
const MIN_WIDTH = 236;
const MAX_WIDTH = 420;
const MIN_PANEL_WIDTH = 320;
const LETTERS_WIDTH = 280;
const DIVIDER = 1;
const fitsBesideLetters = () => window.innerWidth >= LETTERS_WIDTH + MIN_WIDTH + DIVIDER;
/** Illustrator needs a moment to make a panel wider. */
const SETTLE_MS = 450;
const GROW_MS = 200;
const PLACES_KEY = "ductus.places.v1";

/** Where each panel was put: a side, or a panel of Illustrator's own. */
type Places = Partial<Record<PanelView | "stage", Side | "window">>;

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
  const [compact, setCompact] = useState(() => !fitsBesideLetters());
  const [places, setPlaces] = useState<Places>(readPlaces);
  const latest = useRef({ open, widths, places });
  // What was asked for counts, also while it waits for the panel to grow
  const pending = useRef<Record<Side, PanelView | null> | null>(null);
  latest.current = { open: pending.current ?? open, widths, places };
  const showPending = () => {
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setOpen(next);
  };

  const remember = (view: PanelView | "stage", place: Side | "window") => {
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
    pending.current = after;
    if (difference > 0) {
      // Drawn before there is room for it, Illustrator would go on showing the drawer cut off
      let isShown = false;
      const showDrawer = () => {
        if (isShown) return;
        isShown = true;
        window.removeEventListener("resize", showDrawer);
        window.requestAnimationFrame(showPending);
      };
      window.addEventListener("resize", showDrawer);
      window.setTimeout(showDrawer, GROW_MS);
    } else {
      window.requestAnimationFrame(showPending);
    }
    if (difference !== 0) resizeCepPanel(Math.max(MIN_PANEL_WIDTH, Math.round(window.innerWidth + difference)), window.innerHeight);
    if (next.left) newest.current = "left";
    if (next.right) newest.current = "right";
    settle();
  };

  /**
   * A docked panel may not become wider. Where two drawers and the letters have no
   * room together, only the drawer that was opened last stays.
   */
  const newest = useRef<Side>("right");
  const timer = useRef(0);
  const settle = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const { open: now } = latest.current;
      if (pending.current || !now.left || !now.right) return;
      if (window.innerWidth >= LETTERS_WIDTH + 2 * (MIN_WIDTH + DIVIDER)) {
        setWidth("left", wanted.current.left);
        setWidth("right", wanted.current.right);
        return;
      }
      const one = { ...now, [otherSide(newest.current)]: null };
      latest.current.open = one;
      setOpen(one);
    }, SETTLE_MS);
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
  const detach = (view: PanelView | "stage") => {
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
    const letters = Math.max(LETTERS_WIDTH, Math.round(window.innerWidth * 0.46));
    const { open: now, widths: all } = latest.current;
    const other = now[otherSide(side)] ? all[otherSide(side)] + DIVIDER : 0;
    return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - letters - other - DIVIDER));
  };
  /** The width that was chosen; there may be less room for a while, as when the panel is still growing. */
  const wanted = useRef<Record<Side, number>>({ left: DEFAULT_WIDTH, right: DEFAULT_WIDTH });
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
    const onMove = (e: PointerEvent) => {
      wanted.current[side] = Math.max(MIN_WIDTH, Math.min(widest(side), start.width + (side === "left" ? e.clientX - start.x : start.x - e.clientX)));
      setWidth(side, wanted.current[side]);
    };
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      setResizing(false);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("lostpointercapture", onEnd, { once: true });
  };

  const onResize = useStableCallback(() => {
    setCompact(!fitsBesideLetters());
    for (const side of SIDES) if (latest.current.open[side]) setWidth(side, wanted.current[side]);
    settle();
  });
  useEffect(() => {
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.clearTimeout(timer.current);
    };
  }, [onResize]);

  /** The kerning stage has its place below the letters, and can be taken out like the others. */
  const isStageOut = places.stage === "window";
  const dockStage = () => remember("stage", "right");

  const visible = compact && open.left && open.right ? { ...open, [otherSide(newest.current)]: null } : open;
  return { isStageOut, dockStage, open: visible, widths, compact, resizing, sideOf, show, toggle, close, move, detach, dock, startResize };
}
