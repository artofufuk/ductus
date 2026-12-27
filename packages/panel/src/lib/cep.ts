import type {
  FontVerticalMetrics,
  BlendMode, Gradient,
  GlyphContour,
  IllustratorDocumentStatus,
  IllustratorDrawing,
  IllustratorPath,
  IllustratorPathPoint,
  IllustratorThemeId
} from "@ductus/shared";
import type { SyncMessage } from "./project-sync";
import type { PartsAnswer, WriteParts } from "./font-data";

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
  requestOpenExtension?: (extensionId: string, params?: string) => void;
  closeExtension?: () => void;
  resizeContent?: (width: number, height: number) => void;
}

declare global {
  interface Window {
    __adobe_cep__?: AdobeCepGlobal;
  }
}

export type PulledArtboard = {
  glyphName: string;
  /** Changes with the artwork; give it back as `known` to skip the artboard while it is the same. */
  key: string;
} & ({ advanceWidthPt: number; drawing: IllustratorDrawing } | { unchanged: true } | { pending: true });

export function isRunningInIllustrator(): boolean {
  return typeof window !== "undefined" && Boolean(window.__adobe_cep__);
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

/** Asks for the whole font: the main panel, or the one that it has missed something of. */
export function requestProjectSync(sourceId: string, from: string | null = null): void {
  dispatchToPanels(REQUEST_EVENT_TYPE, JSON.stringify({ sourceId, from }));
}

/** Runs `answer` when another panel asks for the font, with whom it asks. */
export function onProjectRequest(sourceId: string, answer: (from: string | null) => void): () => void {
  if (!isRunningInIllustrator()) return () => {};
  const listener = (event?: { data?: unknown }) => {
    const request = eventData(event) as { sourceId?: string; from?: string | null } | null;
    if (request && request.sourceId !== sourceId) answer(request.from ?? null);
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

/** Loads the host script of this version; Illustrator keeps the one it started with when Ductus is updated. */
export function reloadHost(): Promise<void> {
  const cep = window.__adobe_cep__ as { getSystemPath?: (type: string) => string } | undefined;
  const folder = decodeURI(cep?.getSystemPath?.("extension") ?? "").replace(/^file:\/\/(?=\/)/, "").replace(/^\/(?=[A-Za-z]:)/, "");
  return new Promise((resolve) => {
    if (!folder) resolve();
    else window.__adobe_cep__!.evalScript(`$.evalFile(${JSON.stringify(`${folder}/host/index.jsx`)});"loaded"`, () => resolve());
  });
}

export function evalIllustratorScript<T = unknown>(
  expression: string,
  isAgain = false
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!isRunningInIllustrator()) {
      reject(new Error("This works in Illustrator only"));
      return;
    }
    window.__adobe_cep__!.evalScript(expression, (raw) => {
      if (!raw || raw === "EvalScript error.") {
        reject(new Error("Illustrator is busy or did not answer. Finish what is open there and try again"));
        return;
      }
      if (!isAgain && /DuctusHost\.\w+ is not a function/.test(raw)) {
        void reloadHost().then(() => evalIllustratorScript<T>(expression, true).then(resolve, reject));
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

export async function getIllustratorStatus(): Promise<IllustratorDocumentStatus> {
  if (!isRunningInIllustrator()) {
    return {
      connected: false,
      appVersion: "Standalone",
      documentName: "KesitSans-Master.ai",
      artboardName: "A",
      selectionCount: 0,
      layers: ["Master_Regular", "Master_Bold", "Ductus_Metrics"],
      guidesFound: {
        baseline: 0,
        xHeight: 520,
        capHeight: 720,
        ascender: 800,
        descender: -200
      }
    };
  }
  return evalIllustratorScript<IllustratorDocumentStatus>("DuctusHost.getStatus()");
}

export async function pullSelectionFromIllustrator(
  unitsPerEm: number,
  descender = -200
): Promise<IllustratorDrawing> {
  return evalIllustratorScript<IllustratorDrawing>(
    `DuctusHost.pullSelection(${JSON.stringify({ unitsPerEm, descender })})`
  );
}

export interface DocumentSignature {
  /** Changes with every edit that changes the font; empty while the kerning preview is in front. */
  sig: string;
  /** A large document is looked at in parts, and this was not the last one. */
  pending?: boolean;
  /** What the active document is known by, and all open ones. */
  document?: string;
  open?: string[];
}

/** `budgetMs` is how long Illustrator may stand still for it. */
export async function getDocumentSignatureFromIllustrator(budgetMs?: number): Promise<DocumentSignature> {
  return evalIllustratorScript<DocumentSignature>(`DuctusHost.getDocumentSignature(${JSON.stringify({ budgetMs })})`);
}

/** A letter for its artboard, with the box of its outline. */
export interface WrittenGlyph {
  glyphName: string;
  contours: GlyphContour[];
  advanceWidth: number;
  room?: Pick<GlyphRoom, "left" | "right" | "top" | "bottom">;
}

export async function replaceOutlinesInIllustrator(opts: {
  glyphs: WrittenGlyph[];
  unitsPerEm: number;
  descender: number;
  layerName?: string;
}): Promise<{ replaced: number; isCrowded?: boolean }> {
  return evalIllustratorScript<{ replaced: number; isCrowded?: boolean }>(
    `DuctusHost.replaceOutlines(${JSON.stringify(opts)})`
  );
}

/** Where artwork reaches, in units from the origin of the glyph. The artboard is made to show all of it. */
export interface GlyphRoom {
  /** Of the whole font, above and below the baseline, so that all artboards of a row are as high. */
  above: number;
  below: number;
  /** Of the glyph; below the baseline `bottom` is positive. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface DrawnGlyphs {
  drawn: number;
  artboards: number;
  /** Glyphs that found no place in the document, and the reason. */
  left: string[];
  reason: string;
}

export async function drawGlyphsInIllustrator(opts: {
  /** Without contours only the artboard changes, and what is drawn on it stays. */
  glyphs: { glyphName: string; advanceWidth: number; contours?: GlyphContour[]; room: GlyphRoom }[];
  metrics: FontVerticalMetrics;
  layerName?: string;
  /** The document was made for this font and has nothing else in it. */
  isNew?: boolean;
  /** Shows all artboards when done. */
  isLast: boolean;
}): Promise<DrawnGlyphs> {
  return evalIllustratorScript<DrawnGlyphs>(
    `DuctusHost.drawGlyphs(${JSON.stringify(opts)})`
  );
}

/** Shows the layer of one master and hides those of the others, see the host. */
export async function showMasterInIllustrator(opts: { layerName: string; more: string[]; masterLayers: string[] }): Promise<{ hidden: string[] }> {
  return evalIllustratorScript<{ hidden: string[] }>(`DuctusHost.showMaster(${JSON.stringify(opts)})`);
}

/** Letters of other masters behind those on the artboards, in parts of which the first clears the last ones. */
export async function showBehindInIllustrator(opts: { glyphs: { glyphName: string; contours: GlyphContour[] }[]; isFirst: boolean; unitsPerEm: number; descender: number }): Promise<{ shown: number }> {
  return evalIllustratorScript<{ shown: number }>(`DuctusHost.showBehind(${JSON.stringify(opts)})`);
}

export async function removeMasterLayerInIllustrator(layerName: string): Promise<{ removed: boolean }> {
  return evalIllustratorScript<{ removed: boolean }>(`DuctusHost.removeMasterLayer(${JSON.stringify({ layerName })})`);
}

/** Pathfinder > Add, Object > Path > Outline Stroke and Object > Path > Simplify. */
export type PathCommand = "unite" | "outlineStroke" | "simplify";

export async function runPathCommandInIllustrator(opts: {
  command: PathCommand;
  glyphs: { glyphName: string; contours: GlyphContour[] }[];
  unitsPerEm: number;
  descender: number;
}): Promise<{ changed: number }> {
  return evalIllustratorScript<{ changed: number }>(
    `DuctusHost.runPathCommand(${JSON.stringify(opts)})`
  );
}

export interface DocumentFontData {
  document: string;
  data: string;
  /** Names of all artboards. */
  artboards: string[];
}

export async function readFontDataFromIllustrator(): Promise<DocumentFontData> {
  const { document, data, artboards, length } = await evalIllustratorScript<DocumentFontData & { length?: number }>("DuctusHost.readFontData()");
  // That of a large font comes in pieces
  const pieces = [data];
  for (let at = data.length; length !== undefined && at < length; at += pieces[pieces.length - 1].length) {
    const next = await evalIllustratorScript<{ data: string }>(`DuctusHost.readFontData(${JSON.stringify({ from: at })})`);
    if (!next.data) throw new Error("The font data of the document could not be read");
    pieces.push(next.data);
  }
  return { document, data: pieces.join(""), artboards };
}

/** What the document in front is known by. */
export async function documentNameFromIllustrator(): Promise<string> {
  return (await evalIllustratorScript<DocumentFontData>(`DuctusHost.readFontData(${JSON.stringify({ isNameOnly: true })})`)).document;
}

/** Puts parts of the data of a large font into the document; see FontParts. */
export async function writeFontPartsToIllustrator(document: string, opts: Parameters<WriteParts>[0]): Promise<PartsAnswer> {
  return (await evalIllustratorScript<{ answer: PartsAnswer }>(`DuctusHost.writeFontParts(${JSON.stringify({ document, ...opts })})`)).answer;
}

export async function writeFontDataToIllustrator(opts: {
  document: string;
  data: string;
}): Promise<{ written: boolean }> {
  return evalIllustratorScript<{ written: boolean }>(
    `DuctusHost.writeFontData(${JSON.stringify(opts)})`
  );
}

export interface ActiveIllustratorGlyph {
  glyphName: string | null;
  advanceWidth?: number;
  lsb?: number | null;
  rsb?: number | null;
  hasArtwork?: boolean;
  autoFit?: boolean;
}

export function focusExistingGlyphArtboardInIllustrator(glyphName: string): void {
  if (!isRunningInIllustrator() || !glyphName) return;
  const safe = JSON.stringify(glyphName);
  window.__adobe_cep__?.evalScript(
    `(function(){try{if(!app.documents.length)return;var d=app.activeDocument;for(var i=0;i<d.artboards.length;i++){if(d.artboards[i].name===${safe}){d.artboards.setActiveArtboardIndex(i);var r=d.artboards[i].artboardRect;d.activeView.centerPoint=[(r[0]+r[2])/2,(r[1]+r[3])/2];return;}}}catch(e){}})()`
  );
}

export async function getActiveGlyphFromIllustrator(
  unitsPerEm = 1000
): Promise<ActiveIllustratorGlyph> {
  return evalIllustratorScript<ActiveIllustratorGlyph>(
    `DuctusHost.getActiveGlyph(${JSON.stringify({ unitsPerEm })})`
  );
}

export async function setAutoFitInIllustrator(enabled: boolean): Promise<{ enabled: boolean }> {
  return evalIllustratorScript<{ enabled: boolean }>(
    `DuctusHost.setAutoFit(${JSON.stringify({ enabled })})`
  );
}

export async function previewVariableGlyphInIllustrator(opts: {
  glyphName: string;
  unitsPerEm: number;
  descender: number;
  contours: GlyphContour[];
}): Promise<{ rendered: number }> {
  return evalIllustratorScript<{ rendered: number }>(
    `DuctusHost.previewVariableGlyph(${JSON.stringify(opts)})`
  );
}

/** The key of artwork that the panel has just drawn and need not read back. */
export const TRUSTED_KEY = "drawn";
/** How long Illustrator may stand still for one part of a large font. */
const READING_MS = 800;

/** A path as the host script writes it: anchor, left and right handle and 1 for a smooth point, seven numbers each. */
interface FlatPath {
  closed: boolean;
  fill?: string;
  gradient?: Gradient;
  blend?: BlendMode;
  points: number[];
}

function unpackPath({ closed, fill, gradient, blend, points }: FlatPath): IllustratorPath {
  const pathPoints: IllustratorPathPoint[] = [];
  for (let i = 0; i + 7 <= points.length; i += 7) {
    pathPoints.push({
      anchor: [points[i], points[i + 1]],
      leftDirection: [points[i + 2], points[i + 3]],
      rightDirection: [points[i + 4], points[i + 5]],
      pointType: points[i + 6] ? "smooth" : "corner"
    });
  }
  return { closed, ...(fill && { fill }), ...(gradient && { gradient }), ...(blend && { blend }), pathPoints };
}

export async function pullArtboardsFromIllustrator(opts: {
  unitsPerEm: number;
  descender?: number;
  /** The layer of the master on the artboards, and those of the others. */
  layerName?: string;
  otherLayers?: string[];
  known?: Record<string, string>;
  /** The last answer had artboards pending, and this is for those. */
  isMore?: boolean;
}): Promise<{ artboards: PulledArtboard[]; pending: number }> {
  const { artboards, pending } = await evalIllustratorScript<{ artboards: PulledArtboard[]; pending?: number }>(
    `DuctusHost.pullArtboards(${JSON.stringify({ ...opts, budgetMs: READING_MS })})`
  );
  for (const artboard of artboards) {
    if (!("drawing" in artboard)) continue;
    artboard.drawing.paths = artboard.drawing.paths.map((path) => ("points" in path ? unpackPath(path as unknown as FlatPath) : path));
  }
  return { artboards, pending: pending ?? 0 };
}

export async function createGlyphArtboardsInIllustrator(opts: {
  glyphs: string[];
  metrics: FontVerticalMetrics;
  cellSizePt?: number;
  columns?: number;
}): Promise<{ created: number }> {
  return evalIllustratorScript<{ created: number }>(
    `DuctusHost.createGlyphArtboards(${JSON.stringify(opts)})`
  );
}

export async function newDocumentInIllustrator(opts: { title: string }): Promise<{ document: string }> {
  return evalIllustratorScript<{ document: string }>(`DuctusHost.newDocument(${JSON.stringify(opts)})`);
}

export async function prepareDocumentInIllustrator(opts: {
  familyName: string;
  layerName?: string;
}): Promise<{ createdDoc: boolean; documentName: string; artboardCount: number }> {
  return evalIllustratorScript<{
    createdDoc: boolean;
    documentName: string;
    artboardCount: number;
  }>(`DuctusHost.prepareDocument(${JSON.stringify(opts)})`);
}

export async function openOrCreateGlyphArtboardInIllustrator(opts: {
  glyphName: string;
  glyphChar?: string;
  metrics: FontVerticalMetrics;
  layerName?: string;
  cellSizePt?: number;
  cellHeightPt?: number;
  advanceWidth?: number;
  contours?: GlyphContour[];
  room?: GlyphRoom;
}): Promise<{ action: "created" | "focused"; glyphName: string; index: number }> {
  return evalIllustratorScript<{ action: "created" | "focused"; glyphName: string; index: number }>(
    `DuctusHost.openOrCreateGlyphArtboard(${JSON.stringify(opts)})`
  );
}

export async function autoFitArtboardsInIllustrator(opts: {
  unitsPerEm: number;
  descender: number;
  padPt?: number;
  gapX?: number;
}): Promise<{ resized: number }> {
  return evalIllustratorScript<{ resized: number }>(
    `DuctusHost.autoFitArtboards(${JSON.stringify(opts)})`
  );
}

export async function pushGlyphToIllustrator(payload: {
  name: string;
  unitsPerEm: number;
  descender?: number;
  layerName?: string;
  contours: GlyphContour[];
}): Promise<{ createdContours: number; groupName: string }> {
  return evalIllustratorScript<{ createdContours: number; groupName: string }>(
    `DuctusHost.pushGlyph(${JSON.stringify(payload)})`
  );
}

export async function syncGuidesInIllustrator(metrics: {
  unitsPerEm: number;
  ascender: number;
  capHeight: number;
  xHeight: number;
  baseline: number;
  descender: number;
}, onlyStacked = false): Promise<Record<string, number>> {
  return evalIllustratorScript<Record<string, number>>(
    `DuctusHost.syncGuides(${JSON.stringify({ ...metrics, onlyStacked })})`
  );
}

export async function renderKerningOnArtboard(payload: {
  unitsPerEm: number;
  descender: number;
  selectedIndex: number;
  activeKernValue: number;
  items: { x: number; advance: number; contours: GlyphContour[] }[];
}): Promise<{ rendered: number; artboard: string }> {
  return evalIllustratorScript<{ rendered: number; artboard: string }>(
    `DuctusHost.renderKerningArtboard(${JSON.stringify(payload)})`
  );
}

export async function insertLiveTypeSampleInIllustrator(payload: {
  postscriptName: string;
  familyName: string;
  text: string;
}): Promise<{ foundFont: boolean; fontName: string | null }> {
  return evalIllustratorScript<{ foundFont: boolean; fontName: string | null }>(
    `DuctusHost.insertLiveTypeSample(${JSON.stringify(payload)})`
  );
}

export async function deleteGlyphArtboardInIllustrator(opts: {
  glyphName: string;
}): Promise<{ deleted: boolean; glyphName?: string }> {
  return evalIllustratorScript<{ deleted: boolean; glyphName?: string }>(
    `DuctusHost.deleteGlyphArtboard(${JSON.stringify(opts)})`
  );
}
