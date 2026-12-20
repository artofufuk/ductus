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

export function detectIllustratorTheme(): IllustratorThemeId {
  if (!isRunningInIllustrator()) {
    return "darkest";
  }
  try {
    const env = JSON.parse(window.__adobe_cep__!.getHostEnvironment());
    const bg = env?.appSkinInfo?.panelBackgroundColor?.color;
    if (!bg) return "darkest";
    const luminance = 0.2126 * bg.red + 0.7152 * bg.green + 0.0722 * bg.blue;
    if (luminance < 48) return "darkest";
    if (luminance < 110) return "medium-dark";
    if (luminance < 210) return "medium-light";
    return "lightest";
  } catch {
    return "darkest";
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
