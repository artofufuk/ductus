import React, { useState } from "react";
import type { Side } from "../lib/use-drawers";
import { Icon } from "./Icons";

/** Before a press becomes a drag, in pixels. */
const DRAG_START = 5;
/** Beyond the edge of the panel, so that a drag along it does not take the drawer out. */
const OUTSIDE = 10;

interface DrawerHeaderProps {
  title: string;
  onClose: () => void;
  onDetach: () => void;
  onMove: (side: Side) => void;
}

type Target = Side | "window";

const targetAt = ({ clientX, clientY }: { clientX: number; clientY: number }): Target => {
  const isOutside = clientX < -OUTSIDE || clientY < -OUTSIDE || clientX > window.innerWidth + OUTSIDE || clientY > window.innerHeight + OUTSIDE;
  return isOutside ? "window" : clientX < window.innerWidth / 2 ? "left" : "right";
};

/** The tab of a drawer. It can be dragged to the other side, or out of the panel. */
export function DrawerHeader({ title, onClose, onDetach, onMove }: DrawerHeaderProps) {
  const [drag, setDrag] = useState<{ x: number; y: number; target: Target } | null>(null);

  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    const header = event.currentTarget;
    const from = { x: event.clientX, y: event.clientY };
    let target: Target | null = null;
    header.setPointerCapture(event.pointerId);
    const onPointerMove = (e: PointerEvent) => {
      if (target === null && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return;
      target = targetAt(e);
      setDrag({ x: e.clientX, y: e.clientY, target });
    };
    const end = () => {
      header.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKey, true);
      setDrag(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      target = null;
      header.releasePointerCapture(event.pointerId);
    };
    header.addEventListener("pointermove", onPointerMove);
    window.addEventListener("keydown", onKey, true);
    header.addEventListener("lostpointercapture", end, { once: true });
    header.addEventListener(
      "pointerup",
      () => {
        if (target === "window") onDetach();
        else if (target) onMove(target);
      },
      { once: true }
    );
  };

  return (
    <div className="ai-native-topbar ai-drawer-topbar" onPointerDown={start} title="Drag to the other side, or out of the panel">
      <span className="ai-drawer-title">{title}</span>
      <button className="ai-flat-icon-btn ai-drawer-close-btn" onClick={onDetach} title="Open as a Panel of Its Own" aria-label="Open as a Panel">
        <Icon name="detach" />
      </button>
      <button className="ai-flat-icon-btn ai-drawer-close-btn" onClick={onClose} title="Close" aria-label="Close">
        <Icon name="close" width={10} />
      </button>
      {drag && (
        <>
          {drag.target !== "window" && <div className={`ai-drop-edge is-${drag.target}`} />}
          <div className="ai-drag-tab" style={{ left: drag.x + 8, top: drag.y + 8 }}>
            {title}
          </div>
        </>
      )}
    </div>
  );
}
