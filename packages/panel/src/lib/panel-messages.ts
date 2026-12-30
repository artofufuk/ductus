/** What the panels of Ductus tell each other, beside the font itself. */
import type { FontProject } from "@ductus/shared";
import { dispatchToPanels, eventData, isRunningInIllustrator } from "./cep";

/** Its letters go on the artboards; they are drawn again after an edit in the panel; it is deleted with its layer. */
export type MasterAction = "show" | "redraw" | "delete";

/** Parts of the info window. */
export type AboutSection = "overview" | "news" | "guide" | "shortcuts";

export type PanelMessage =
  | { type: "openGlyph"; name: string; character: string; unicode: number | null }
  | { type: "selectPair"; left: string; right: string }
  /** Letters chosen in the sheet, for the kerning list and stage. */
  | { type: "choose"; names: string[] }
  /** The master to kern, see ./kern-master. */
  | { type: "kernMaster"; masterId: string }
  /** What the stage shows, see ./stage-mode. */
  | { type: "stageMode"; mode: "kerning" | "hinting" }
  /** The main panel opens the stage, if it is closed. */
  | { type: "openStage" }
  /** From the export dialog, or a panel with its button. */
  | { type: "exportFont" }
  | { type: "showGlyph"; name: string }
  /** Names and credits that were changed in the export dialog. */
  | { type: "fontInfo"; fields: Partial<FontProject> }
  /** What the info window shows, and with news which version. */
  | { type: "about"; section: AboutSection; version?: string }
  /** From the info window, as soon as it can be told. */
  | { type: "aboutOpened" }
  /** What to do with a master on the artboards, see PanelActions. */
  | { type: "master"; action: MasterAction; masterId: string }
  /** Back into a drawer of the main panel. */
  | { type: "dock"; view: string }
  /** From a panel that was opened, see ./panel-window. */
  | { type: "opened"; view: string; width: number }
  | { type: "close"; view: string };

const EVENT_TYPE = "com.artofufuk.ductus.message";
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(EVENT_TYPE);

export function tellPanels(message: PanelMessage): void {
  if (isRunningInIllustrator()) dispatchToPanels(EVENT_TYPE, JSON.stringify(message));
  else channel?.postMessage(message);
}

export function onPanelMessage(run: (message: PanelMessage) => void): () => void {
  if (!isRunningInIllustrator()) {
    const listener = ({ data }: MessageEvent<PanelMessage>) => run(data);
    channel?.addEventListener("message", listener);
    return () => channel?.removeEventListener("message", listener);
  }
  const listener = (event?: { data?: unknown }) => {
    const message = eventData(event) as PanelMessage | null;
    if (message?.type) run(message);
  };
  window.__adobe_cep__!.addEventListener(EVENT_TYPE, listener);
  return () => window.__adobe_cep__?.removeEventListener?.(EVENT_TYPE, listener);
}
