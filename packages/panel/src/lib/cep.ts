import type {
  FontVerticalMetrics,
  GlyphContour,
  IllustratorDocumentStatus,
  IllustratorDrawing,
  IllustratorThemeId
} from "@ductus/shared";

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
  addEventListener: (type: string, listener: (event?: { data?: string }) => void) => void;
  removeEventListener?: (type: string, listener: (event?: { data?: string }) => void) => void;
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

export interface PulledArtboard {
  glyphName: string;
  advanceWidthPt: number;
  drawing: IllustratorDrawing;
}

export function isRunningInIllustrator(): boolean {
  return typeof window !== "undefined" && Boolean(window.__adobe_cep__);
}

export function openSpacingExtension(): boolean {
  if (!isRunningInIllustrator()) return false;
  try {
    window.__adobe_cep__?.requestOpenExtension?.("com.artofufuk.ductus.spacing", "");
    return true;
  } catch {
    return false;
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

export interface LiveSyncEnvelope {
  projectJson: string;
  selectedGlyphName?: string;
}

export function broadcastProjectSync(
  sourceId: string,
  projectJson: string,
  selectedGlyphName?: string
): void {
  const envelope: LiveSyncEnvelope = { projectJson, selectedGlyphName };
  const envelopeJson = JSON.stringify(envelope);
  const payload = JSON.stringify({ sourceId, envelopeJson });
  try {
    window.localStorage.setItem(LIVE_STORAGE_KEY, envelopeJson);
  } catch {
    // Ignore storage quota errors
  }
  if (!isRunningInIllustrator()) return;
  try {
    window.__adobe_cep__?.dispatchEvent?.({
      type: SYNC_EVENT_TYPE,
      scope: "APPLICATION",
      appId: "ILST",
      extensionId: "",
      data: payload
    });
  } catch {
    // Ignore host dispatch errors
  }
}

export function readLiveProjectSync(): LiveSyncEnvelope | null {
  try {
    const raw = window.localStorage.getItem(LIVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveSyncEnvelope;
    if (parsed && typeof parsed.projectJson === "string") return parsed;
    return { projectJson: raw };
  } catch {
    return null;
  }
}

export function subscribeProjectSync(
  sourceId: string,
  onReceive: (envelope: LiveSyncEnvelope) => void
): () => void {
  const deliver = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as LiveSyncEnvelope;
      if (parsed && typeof parsed.projectJson === "string") {
        onReceive(parsed);
      } else {
        onReceive({ projectJson: raw });
      }
    } catch {
      // Ignore malformed payloads
    }
  };

  const onStorage = (e: StorageEvent) => {
    if (e.key === LIVE_STORAGE_KEY && e.newValue) {
      deliver(e.newValue);
    }
  };
  window.addEventListener("storage", onStorage);

  if (!isRunningInIllustrator()) {
    return () => window.removeEventListener("storage", onStorage);
  }

  const onCep = (event?: { data?: string }) => {
    if (!event?.data) return;
    try {
      const parsed = JSON.parse(event.data) as { sourceId?: string; envelopeJson?: string };
      if (parsed.sourceId === sourceId || !parsed.envelopeJson) return;
      deliver(parsed.envelopeJson);
    } catch {
      // Ignore malformed events
    }
  };
  window.__adobe_cep__!.addEventListener(SYNC_EVENT_TYPE, onCep);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.__adobe_cep__?.removeEventListener?.(SYNC_EVENT_TYPE, onCep);
  };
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

export function evalIllustratorScript<T = unknown>(
  expression: string
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!isRunningInIllustrator()) {
      reject(new Error("Standalone preview mode (Adobe Illustrator host not attached)."));
      return;
    }
    window.__adobe_cep__!.evalScript(expression, (raw) => {
      if (!raw || raw === "EvalScript error.") {
        reject(new Error(raw || "Empty response from ExtendScript host."));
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
        reject(new Error(`Invalid JSON from Illustrator: ${String(err)}`));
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
  /** What the active document is known by, and all open ones. */
  document?: string;
  open?: string[];
}

export async function getDocumentSignatureFromIllustrator(): Promise<DocumentSignature> {
  return evalIllustratorScript<DocumentSignature>("DuctusHost.getDocumentSignature()");
}

export async function replaceOutlinesInIllustrator(opts: {
  glyphs: { glyphName: string; contours: GlyphContour[] }[];
  unitsPerEm: number;
  descender: number;
  layerName?: string;
}): Promise<{ replaced: number }> {
  return evalIllustratorScript<{ replaced: number }>(
    `DuctusHost.replaceOutlines(${JSON.stringify(opts)})`
  );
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
  return evalIllustratorScript<DocumentFontData>("DuctusHost.readFontData()");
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

export async function pullArtboardsFromIllustrator(opts: {
  unitsPerEm: number;
  descender?: number;
  layerName?: string;
}): Promise<{ artboards: PulledArtboard[] }> {
  return evalIllustratorScript<{ artboards: PulledArtboard[] }>(
    `DuctusHost.pullArtboards(${JSON.stringify(opts)})`
  );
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
}): Promise<{ action: "created" | "focused"; glyphName: string; index: number }> {
  return evalIllustratorScript<{ action: "created" | "focused"; glyphName: string; index: number }>(
    `DuctusHost.openOrCreateGlyphArtboard(${JSON.stringify(opts)})`
  );
}

export async function updateGlyphArtboardMetricsInIllustrator(opts: {
  glyphName: string;
  advanceWidth: number;
  deltaLsb?: number;
  unitsPerEm: number;
}): Promise<{ updated: boolean; widthPt?: number }> {
  return evalIllustratorScript<{ updated: boolean; widthPt?: number }>(
    `DuctusHost.updateGlyphArtboardMetrics(${JSON.stringify(opts)})`
  );
}

export async function autoFitArtboardsInIllustrator(opts?: {
  padPt?: number;
  gapX?: number;
}): Promise<{ resized: number }> {
  return evalIllustratorScript<{ resized: number }>(
    `DuctusHost.autoFitArtboards(${JSON.stringify(opts ?? { padPt: 10, gapX: 24 })})`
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
}): Promise<Record<string, number>> {
  return evalIllustratorScript<Record<string, number>>(
    `DuctusHost.syncGuides(${JSON.stringify(metrics)})`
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
