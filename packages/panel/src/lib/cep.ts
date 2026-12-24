import type {
  FontVerticalMetrics,
  GlyphContour,
  IllustratorDocumentStatus,
  IllustratorDrawing,
  IllustratorThemeId
} from "@ductus/shared";

interface AdobeCepGlobal {
  evalScript: (script: string, callback?: (result: string) => void) => void;
  getHostEnvironment: () => string;
  addEventListener: (type: string, listener: () => void) => void;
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
  return () => {};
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

export async function getDocumentSignatureFromIllustrator(): Promise<{ sig: string }> {
  return evalIllustratorScript<{ sig: string }>("DuctusHost.getDocumentSignature()");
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
  contours?: GlyphContour[];
}): Promise<{ action: "created" | "focused"; glyphName: string; index: number }> {
  return evalIllustratorScript<{ action: "created" | "focused"; glyphName: string; index: number }>(
    `DuctusHost.openOrCreateGlyphArtboard(${JSON.stringify(opts)})`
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
