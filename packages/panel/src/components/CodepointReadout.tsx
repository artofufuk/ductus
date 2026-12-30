import React, { useEffect, useState } from "react";
import { hexOf } from "../lib/codepoints";
import type { GlyphSlot } from "../views/GlyphsView";

function slotLabel(slot: GlyphSlot | null): string {
  if (slot?.unicode !== null && slot?.unicode !== undefined) {
    return hexOf(slot.unicode);
  }
  return slot?.name ?? "";
}

const MESSAGE_MS = 4000;

export type HoverListener = (slot: GlyphSlot | null) => void;

/** The code point under the pointer. It holds the hover itself, so that moving over the sheet redraws only this. */
export function CodepointReadout({
  selectedSlot,
  hoverListener
}: {
  selectedSlot: GlyphSlot | null;
  hoverListener: React.RefObject<HoverListener | null>;
}) {
  const [hoveredSlot, setHoveredSlot] = useState<GlyphSlot | null>(null);
  useEffect(() => {
    hoverListener.current = setHoveredSlot;
    return () => {
      hoverListener.current = null;
    };
  }, [hoverListener]);
  return (
    <span
      className="ai-mono"
      style={{
        fontSize: 11,
        color: "var(--ai-text-muted)",
        flex: "1 1 0",
        minWidth: 0,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap"
      }}
    >
      {slotLabel(hoveredSlot ?? selectedSlot)}
    </span>
  );
}

/** The whole panel is available for notices, even with a drawer covering the sheet. */
export function StatusNotice({ message }: { message: string }) {
  const [shown, setShown] = useState("");
  useEffect(() => {
    setShown(message);
    if (!message) return;
    const id = window.setTimeout(() => setShown(""), MESSAGE_MS);
    return () => window.clearTimeout(id);
  }, [message]);
  return shown ? <div className="ai-status-notice" role="status" title={shown}>{shown}</div> : null;
}
