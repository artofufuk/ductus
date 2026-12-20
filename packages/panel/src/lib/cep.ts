import type {
  IllustratorDocumentStatus,
  IllustratorDrawing,
  IllustratorThemeId
} from "@glyphometry-studio/shared";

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
      appVersion: "Standalone Preview",
      documentName: "DemoSans-Master.ai",
      artboardName: "Glyph_A",
      selectionCount: 1,
      layers: ["Master_Regular", "Master_Bold", "Metrics_Guides"],
      guidesFound: {
        baseline: 0,
        xHeight: 520,
        capHeight: 720,
        ascender: 800,
        descender: -200
      }
    };
  }
  return evalIllustratorScript<IllustratorDocumentStatus>(
    "GlyphometryHost.getStatus()"
  );
}

export async function pullSelectionFromIllustrator(
  unitsPerEm: number
): Promise<IllustratorDrawing> {
  return evalIllustratorScript<IllustratorDrawing>(
    `GlyphometryHost.pullSelection(${JSON.stringify({ unitsPerEm })})`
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
    `GlyphometryHost.syncGuides(${JSON.stringify(metrics)})`
  );
}
