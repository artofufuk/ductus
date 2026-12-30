import React, { useEffect, useState } from "react";
import { hexOf } from "../lib/codepoints";
import type { GlyphSlot } from "../views/GlyphsView";

function slotLabel(slot: GlyphSlot | null): string {
  if (slot?.unicode !== null && slot?.unicode !== undefined) {
    return hexOf(slot.unicode);
  }
  return slot?.name ?? "";
}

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
