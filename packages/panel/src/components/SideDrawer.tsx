import React from "react";
import type { Side, useDrawers } from "../lib/use-drawers";
import { PanelContent, panelOf, type PanelActions } from "../panels";
import { DrawerHeader } from "./DrawerHeader";

interface SideDrawerProps {
  side: Side;
  drawers: ReturnType<typeof useDrawers>;
  actions: PanelActions;
}

/** The panel that is open at one side of the sheet, if there is one, and the edge that makes it wider. */
export function SideDrawer({ side, drawers, actions }: SideDrawerProps) {
  const view = drawers.open[side];
  if (!view) return null;
  const { title } = panelOf(view);
  const edge = (
    <div
      className={`ai-drawer-resizer ${drawers.resizing ? "is-dragging" : ""}`}
      onPointerDown={(e) => drawers.startResize(side, e)}
      title="Drag to change the width"
    />
  );
  return (
    <>
      {side === "right" && edge}
      <aside className="ai-side-drawer" style={{ width: drawers.widths[side] }} aria-label={title}>
        <DrawerHeader title={title} onClose={() => drawers.close(side)} onDetach={() => drawers.detach(view)} onMove={(to) => drawers.move(side, to)} />
        <PanelContent view={view} actions={actions} />
      </aside>
      {side === "left" && edge}
    </>
  );
}
