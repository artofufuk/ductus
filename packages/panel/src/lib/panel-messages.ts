/** What the panels of Ductus tell each other, beside the font itself. */
import { dispatchToPanels, eventData, isRunningInIllustrator } from "./cep";

export type PanelMessage =
  | { type: "openGlyph"; name: string; character: string; unicode: number | null }
  | { type: "selectPair"; left: string; right: string }
  /** Letters chosen in the sheet, for the kerning list and stage. */
  | { type: "choose"; names: string[] }
  /** The master to kern, see ./kern-master. */
  | { type: "kernMaster"; masterId: string }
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
