/** The kerning stage under the sheet, for which the panel becomes higher. */
import { useEffect, useRef, useState } from "react";
import { isRunningInIllustrator, resizeCepPanel } from "./cep";
import { SIDES, type useDrawers } from "./use-drawers";

const STAGE_HEIGHT = 192;
const MIN_HEIGHT = 340;
const USUAL_HEIGHT = 480;
/** Illustrator does not always give the height that was asked for. */
const HEIGHT_TOLERANCE = 24;
/** The panel as it begins, and the width from which on it still has a drawer of last time. */
const COMPACT = { width: 380, height: 520, minWidth: 320 };
const WITH_DRAWER = 460;

export function useBottomStage(drawers: Pick<ReturnType<typeof useDrawers>, "open" | "widths">, onClosed: () => void) {
  const [isOpen, setOpen] = useState(false);
  /** The height without the stage, while that is open. */
  const height = useRef<number | null>(null);
  const latestDrawers = useRef(drawers);
  latestDrawers.current = drawers;

  // Guard against Illustrator restoring an old expanded drawer width on startup,
  // and always collapse back to compact size on unload so Illustrator never caches expanded drawers.
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    if (window.innerWidth > WITH_DRAWER) resizeCepPanel(COMPACT.width, Math.min(window.innerHeight || USUAL_HEIGHT, COMPACT.height));
    const collapse = () => {
      const { open, widths } = latestDrawers.current;
      const extra = SIDES.reduce((sum, side) => sum + (open[side] ? widths[side] : 0), 0);
      if (extra > 0 || height.current !== null) resizeCepPanel(Math.max(COMPACT.minWidth, window.innerWidth - extra), height.current ?? window.innerHeight);
    };
    window.addEventListener("beforeunload", collapse);
    return () => window.removeEventListener("beforeunload", collapse);
  }, []);

  const open = () => {
    if (isOpen) return;
    height.current = Math.max(MIN_HEIGHT, Math.round(window.innerHeight || USUAL_HEIGHT));
    resizeCepPanel(window.innerWidth, height.current + STAGE_HEIGHT);
    window.requestAnimationFrame(() => setOpen(true));
  };

  const close = () => {
    if (!isOpen) return;
    const now = Math.max(MIN_HEIGHT, Math.round(window.innerHeight || MIN_HEIGHT + STAGE_HEIGHT) - STAGE_HEIGHT);
    const isAsBefore = height.current !== null && Math.abs(now - height.current) < HEIGHT_TOLERANCE;
    resizeCepPanel(window.innerWidth, isAsBefore ? height.current! : now);
    height.current = null;
    window.requestAnimationFrame(() => {
      setOpen(false);
      onClosed();
    });
  };

  return { isOpen, open, close };
}
