import React, { useEffect, useState } from "react";
import type { GlyphSlot } from "../views/GlyphsView";

function slotLabel(slot: GlyphSlot | null): string {
  if (slot?.unicode !== null && slot?.unicode !== undefined) {
    return `U+${slot.unicode.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return slot?.name ?? "";
}

const MESSAGE_MS = 4000;

export type HoverListener = (slot: GlyphSlot | null) => void;

/** The code point under the pointer. It holds the hover itself, so that moving over the sheet redraws only this. */
export function CodepointReadout({
  selectedSlot,
  message,
  hoverListener
}: {
  selectedSlot: GlyphSlot | null;
  /** Shown in place of the code point for a few seconds after it changed. */
  message: string;
  hoverListener: React.RefObject<HoverListener | null>;
}) {
  const [hoveredSlot, setHoveredSlot] = useState<GlyphSlot | null>(null);
  useEffect(() => {
    hoverListener.current = setHoveredSlot;
    return () => {
      hoverListener.current = null;
    };
  }, [hoverListener]);
  const [shownMessage, setShownMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    setShownMessage(message);
    const id = window.setTimeout(() => setShownMessage(""), MESSAGE_MS);
    return () => window.clearTimeout(id);
  }, [message]);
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
      title={shownMessage || undefined}
    >
      {shownMessage || slotLabel(hoveredSlot ?? selectedSlot)}
    </span>
  );
}
