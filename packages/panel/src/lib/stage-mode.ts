/** What the stage below the letters shows. One choice for the main panel and the stage as a panel of its own. */
import { useSyncExternalStore } from "react";
import { onPanelMessage, tellPanels } from "./panel-messages";

export type StageMode = "kerning" | "hinting";

let mode: StageMode = "kerning";
const listeners = new Set<() => void>();

function set(next: StageMode): void {
  if (mode === next) return;
  mode = next;
  for (const listener of listeners) listener();
}

onPanelMessage((message) => message.type === "stageMode" && set(message.mode));

export function showInStage(next: StageMode): void {
  set(next);
  tellPanels({ type: "stageMode", mode: next });
}

/** For a panel that has just opened. */
export const tellStageMode = () => tellPanels({ type: "stageMode", mode });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useStageMode = (): StageMode => useSyncExternalStore(subscribe, () => mode);
