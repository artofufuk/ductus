/** Adobe's side of a panel: its size and theme, events to other panels, and scripts for Illustrator. */
import type { IllustratorThemeId } from "@ductus/shared";
import type { SyncMessage } from "./project-sync";

interface AdobeCepEvent {
  type: string;
  scope: string;
  appId: string;
  extensionId: string;
  data: string;
}

interface AdobeCepGlobal {
  evalScript: (script: string, callback?: (result: string) => void) => void;
  getHostEnvironment: () => string;
  getExtensionId?: () => string;
  addEventListener: (type: string, listener: (event?: { data?: unknown }) => void) => void;
  removeEventListener?: (type: string, listener: (event?: { data?: unknown }) => void) => void;
  dispatchEvent?: (event: AdobeCepEvent) => void;
  /** JSON of the keys that the panel wants, or an empty text for none. */
  registerKeyEventsInterest?: (keys: string) => void;
  invokeSync?: (name: "isWindowVisible", params: string) => boolean | string;
  requestOpenExtension?: (extensionId: string, params?: string) => void;
  closeExtension?: () => void;
  resizeContent?: (width: number, height: number) => void;
}

declare global {
  interface Window {
    __adobe_cep__?: AdobeCepGlobal;
  }
}

export function isRunningInIllustrator(): boolean {
  return typeof window !== "undefined" && Boolean(window.__adobe_cep__);
}

/** The first document has its own workspace, which can hide the panel used on Home. */
export function showSheetIfHidden(): void {
  const cep = window.__adobe_cep__;
  try {
    if (String(cep?.invokeSync?.("isWindowVisible", "")) !== "true") cep?.requestOpenExtension?.("com.artofufuk.ductus.panel", "");
  } catch {
    // An unavailable panel must not interrupt reading the document.
  }
}

export function openExportExtension(): boolean {
  if (!isRunningInIllustrator()) return false;
  try {
    window.__adobe_cep__?.requestOpenExtension?.("com.artofufuk.ductus.export", "");
    return true;
  } catch {
    return false;
  }
}

const SYNC_EVENT_TYPE = "com.artofufuk.ductus.project_sync";
const WRITING_EVENT_TYPE = "com.artofufuk.ductus.writing";
/** Sent by a panel or dialog that has just opened; the one with the font answers with a sync. */
const REQUEST_EVENT_TYPE = "com.artofufuk.ductus.project_request";
const LIVE_STORAGE_KEY = "ductus.live.v1";
const AUTOFIT_STORAGE_KEY = "ductus.autofit.v1";

export function readAutoFitSetting(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTOFIT_STORAGE_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

export function writeAutoFitSetting(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTOFIT_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors
  }
}

/** Tells the other panels. In a browser they are tabs, which share a storage. */
export function broadcastProjectSync(sourceId: string, message: SyncMessage): void {
  const data = JSON.stringify({ sourceId, message });
  if (isRunningInIllustrator()) {
    dispatchToPanels(SYNC_EVENT_TYPE, data);
    return;
  }
  try {
    window.localStorage.setItem(LIVE_STORAGE_KEY, data);
  } catch {
    // Ignore storage quota errors
  }
}

/** Every extension has a storage of its own, so events are the only way between them. */
export function dispatchToPanels(type: string, data: string): void {
  if (!isRunningInIllustrator()) return;
  try {
    const cep = window.__adobe_cep__;
    // Without the sender's id the event is refused
    cep?.dispatchEvent?.({ type, scope: "APPLICATION", appId: "ILST", extensionId: cep.getExtensionId?.() ?? "", data });
  } catch {
    // Ignore host dispatch errors
  }
}

/** Asks for the whole font: the main panel, or the one that it has missed something of, `isUnread` when the file of that one could not be read. */
export function requestProjectSync(sourceId: string, from: string | null = null, isUnread = false): void {
  dispatchToPanels(REQUEST_EVENT_TYPE, JSON.stringify({ sourceId, from, ...(isUnread && { isUnread }) }));
}

/** Runs `answer` when another panel asks for the font, with whom it asks. */
export function onProjectRequest(sourceId: string, answer: (from: string | null, isUnread: boolean) => void): () => void {
  if (!isRunningInIllustrator()) return () => {};
  const listener = (event?: { data?: unknown }) => {
    const request = eventData(event) as { sourceId?: string; from?: string | null; isUnread?: boolean } | null;
    if (request && request.sourceId !== sourceId) answer(request.from ?? null, Boolean(request.isUnread));
  };
  window.__adobe_cep__!.addEventListener(REQUEST_EVENT_TYPE, listener);
  return () => window.__adobe_cep__?.removeEventListener?.(REQUEST_EVENT_TYPE, listener);
}

/** What an event carries: JSON, which some versions of CEP have parsed already. */
export function eventData(event?: { data?: unknown }): unknown {
  if (typeof event?.data !== "string") return event?.data ?? null;
  try {
    return JSON.parse(event.data);
  } catch {
    return null;
  }
}

export function subscribeProjectSync(sourceId: string, onReceive: (message: SyncMessage, from: string) => void): () => void {
  const deliver = (event?: { data?: unknown }) => {
    const { sourceId: from, message } = (eventData(event) ?? {}) as { sourceId?: string; message?: SyncMessage };
    if (from && message && from !== sourceId) onReceive(message, from);
  };
  if (isRunningInIllustrator()) {
    window.__adobe_cep__!.addEventListener(SYNC_EVENT_TYPE, deliver);
    return () => window.__adobe_cep__?.removeEventListener?.(SYNC_EVENT_TYPE, deliver);
  }
  const onStorage = ({ key, newValue }: StorageEvent) => {
    if (key === LIVE_STORAGE_KEY && newValue) deliver({ data: newValue });
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/** Which panel this is, for messages of its own that come back to it. */
const WRITER_ID = Math.random().toString(36).slice(2);

/** Tells the other panels that letters are on their way to the artboards, or have arrived. */
export function tellWriting(isBusy: boolean): void {
  dispatchToPanels(WRITING_EVENT_TYPE, JSON.stringify({ sourceId: WRITER_ID, isBusy }));
}

/** Runs `onChange` when another panel begins to write on the artboards, goes on, or is done. */
export function onWritingElsewhere(onChange: (isBusy: boolean) => void): void {
  window.__adobe_cep__!.addEventListener(WRITING_EVENT_TYPE, (event?: { data?: unknown }) => {
    const { sourceId, isBusy } = (eventData(event) ?? {}) as { sourceId?: string; isBusy?: boolean };
    if (sourceId && sourceId !== WRITER_ID) onChange(Boolean(isBusy));
  });
}

export function resizeCepPanel(width: number, height?: number): void {
  if (!isRunningInIllustrator()) return;
  try {
    const h = height ?? window.innerHeight ?? 680;
    window.__adobe_cep__?.resizeContent?.(Math.round(width), Math.round(h));
  } catch {
    // Ignore if host locks docked panel width
  }
}

/** The version of Illustrator, null outside of it. */
export function hostVersion(): string | null {
  if (!isRunningInIllustrator()) return null;
  try {
    const { appVersion } = JSON.parse(window.__adobe_cep__!.getHostEnvironment()) as { appVersion?: unknown };
    return typeof appVersion === "string" ? appVersion : null;
  } catch {
    return null;
  }
}

export function detectIllustratorTheme(): IllustratorThemeId {
  if (!isRunningInIllustrator()) {
    return "medium-dark";
  }
  try {
    const env = JSON.parse(window.__adobe_cep__!.getHostEnvironment());
    const bg = env?.appSkinInfo?.panelBackgroundColor?.color;
    if (!bg) return "medium-dark";
    const r = Math.round(bg.red);
    const g = Math.round(bg.green);
    const b = Math.round(bg.blue);
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    // Sync exact host panel RGB so panel chrome blends seamlessly with Illustrator
    const root = document.documentElement;
    const isLight = luminance > 140;
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    const shift = (d: number) => `rgb(${clamp(r + d)}, ${clamp(g + d)}, ${clamp(b + d)})`;

    root.style.setProperty("--ai-bg-panel", `rgb(${r}, ${g}, ${b})`);
    root.style.setProperty("--ai-bg-well", shift(isLight ? -14 : -10));
    root.style.setProperty("--ai-bg-elevated", shift(isLight ? 10 : 8));
    root.style.setProperty("--ai-bg-input", shift(isLight ? 18 : -16));
    root.style.setProperty("--ai-bg-hover", shift(isLight ? -8 : 16));
    root.style.setProperty("--ai-bg-active", shift(isLight ? -16 : 24));
    root.style.setProperty("--ai-border", shift(isLight ? -26 : -18));
    root.style.setProperty("--ai-border-strong", shift(isLight ? -36 : 20));

    if (luminance < 52) return "darkest";
    if (luminance < 120) return "medium-dark";
    if (luminance < 210) return "medium-light";
    return "lightest";
  } catch {
    return "medium-dark";
  }
}

export function subscribeThemeChanges(
  onChange: (theme: IllustratorThemeId) => void
): () => void {
  if (!isRunningInIllustrator()) return () => {};
  const handler = () => onChange(detectIllustratorTheme());
  window.__adobe_cep__!.addEventListener(
    "com.adobe.csxs.events.ThemeColorChanged",
    handler
  );
  return () =>
    window.__adobe_cep__?.removeEventListener?.(
      "com.adobe.csxs.events.ThemeColorChanged",
      handler
    );
}

function escapeExtendScript(text: string): string {
  return text.replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/** Loads the host script of this version; Illustrator keeps the one it started with when Ductus is updated. */
export function reloadHost(): Promise<void> {
  const cep = window.__adobe_cep__ as { getSystemPath?: (type: string) => string } | undefined;
  const raw = cep?.getSystemPath?.("extension") ?? "";
  // ExtendScript decodes the path once. A literal "%20" in a folder must stay "%20".
  const path = raw.startsWith("file://") ? raw.replace(/^file:\/\/(?=\/|[A-Za-z]:)/, "") : raw.replace(/%/g, "%25");
  const folder = path.replace(/^\/(?=[A-Za-z]:)/, "");
  return new Promise((resolve) => {
    if (!folder) resolve();
    else window.__adobe_cep__!.evalScript(`$.evalFile(${escapeExtendScript(JSON.stringify(`${folder}/host/index.jsx`))});"loaded"`, () => resolve());
  });
}

/** Illustrator did not run the script, as while something is dragged or a dialog is open. Whatever it was is worth another try. */
export class IllustratorBusy extends Error {
  constructor() {
    super("Illustrator is busy or did not answer. Finish what is open there and try again");
  }
}

/** Calls a function of the script inside Illustrator, and gives back what it answers. */
export const callHost = <T = unknown>(name: string, ...args: readonly unknown[]): Promise<T> =>
  evalHost<T>(`DuctusHost.${name}(${args.map((arg) => escapeExtendScript(JSON.stringify(arg))).join()})`);

function evalHost<T>(expression: string, isAgain = false): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!isRunningInIllustrator()) {
      reject(new Error("This works in Illustrator only"));
      return;
    }
    // However long it takes: a question waits for its answer, and what was not answered yet is still done later
    window.__adobe_cep__!.evalScript(expression, (raw) => {
      if (!raw || raw === "EvalScript error.") {
        reject(new IllustratorBusy());
        return;
      }
      if (!isAgain && /DuctusHost\.\w+ is not a function/.test(raw)) {
        void reloadHost().then(() => evalHost<T>(expression, true).then(resolve, reject));
        return;
      }
      try {
        const parsed = JSON.parse(raw) as { ok: boolean; result?: T; error?: string };
        if (!parsed.ok) {
          reject(new Error(parsed.error || "Illustrator script returned an error."));
        } else {
          resolve(parsed.result as T);
        }
      } catch (err) {
        console.error("Illustrator's answer cannot be read", err, raw.slice(0, 200));
        reject(new Error("Illustrator's answer cannot be read. Try again"));
      }
    });
  });
}
