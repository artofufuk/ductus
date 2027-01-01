/**
 * Opens panels as Illustrator's own. The first time that a script opens a panel
 * which has never had a place, Illustrator makes it without a size, where nobody
 * sees it; opened again it is there, as small as it may be. So a new panel tells
 * how large it is, is opened once more if need be, and takes its own size then.
 */
import { isRunningInIllustrator } from "./cep";
import { onPanelMessage, tellPanels } from "./panel-messages";

const SIZES: Record<string, [width: number, height: number]> = { stage: [560, 230], spacing: [340, 44], proof: [360, 440], unicode: [270, 460] };
const USUAL_SIZE: [number, number] = [290, 440];
const SIZED_KEY = "ductus.sized.v1";
/** Less than any panel has that can be seen. */
const HIDDEN = 20;
const SETTLE_MS = 200;
/** On Windows, Spacing can have zero width for more than a second while Illustrator is opening it. */
const LOOKS_BEFORE_REOPEN = 12;
const REOPEN_MS = 250;
const MOST_LOOKS = 30;
/** A panel that comes with the workspace, or collapsed to its icon, is let be. */
const JUST_OPENED_MS = 8000;

const openedAt = new Map<string, number>();
const request = (view: string) => window.__adobe_cep__?.requestOpenExtension?.(`com.artofufuk.ductus.${view}`, "");

/** Where it stood last. In a browser it is a window. */
export function openPanel(view: string): void {
  if (!isRunningInIllustrator()) {
    window.open(`${window.location.pathname}?view=${view}`, `ductus-${view}`, "popup,width=300,height=480");
    return;
  }
  openedAt.set(view, Date.now());
  request(view);
}

/** For the panel that opens others: opens those again that nobody can see. */
export function watchOpenedPanels(): () => void {
  return onPanelMessage((message) => {
    if (message.type !== "opened" || message.width >= HIDDEN) return;
    const isOurs = Date.now() - (openedAt.get(message.view) ?? 0) < JUST_OPENED_MS;
    if (!isOurs) return;
    openedAt.delete(message.view); // once is enough
    tellPanels({ type: "close", view: message.view });
    window.setTimeout(() => request(message.view), REOPEN_MS);
  });
}

/** For a panel that was opened. */
export function settlePanel(view: string): () => void {
  const cep = window.__adobe_cep__;
  if (!isRunningInIllustrator() || !cep) return () => {};
  let looks = 0;
  const id = window.setInterval(() => {
    looks++;
    if (window.innerWidth < HIDDEN && looks < LOOKS_BEFORE_REOPEN) return;
    if (looks <= LOOKS_BEFORE_REOPEN) tellPanels({ type: "opened", view, width: window.innerWidth });
    const isSized = window.localStorage.getItem(SIZED_KEY) !== null;
    // Illustrator may take a moment to give it a place
    if (!isSized && window.innerWidth < HIDDEN && looks < MOST_LOOKS) return;
    window.clearInterval(id);
    if (isSized || window.innerWidth < HIDDEN) return;
    window.localStorage.setItem(SIZED_KEY, "1");
    const [width, height] = SIZES[view] ?? USUAL_SIZE;
    if (window.innerWidth < width || window.innerHeight < height) cep.resizeContent?.(Math.max(width, window.innerWidth), Math.max(height, window.innerHeight));
  }, SETTLE_MS);
  const stop = onPanelMessage((message) => {
    // A place may have been found between the report and the answer.
    if (message.type === "close" && message.view === view && window.innerWidth < HIDDEN) cep.closeExtension?.();
  });
  return () => {
    window.clearInterval(id);
    stop();
  };
}
