import type { FontProject } from "@ductus/shared";
import { compileTTF } from "@ductus/compiler";
import { artboardMasterId, generateFeatures, isColorFont, masterProject } from "@ductus/font-engine";
import { isRunningInIllustrator } from "./cep";
import { LARGE_FONT } from "./font-data";
import { nodeModule } from "./node";

/** From this many glyphs on the substitutions of a font take too long to be made for every stroke. */
const WITHOUT_FEATURES = 5000;

/**
 * Compiles the current project to TTF in-memory (~5ms) and writes it directly
 * into ~/Library/Application Support/Adobe/Fonts so Adobe Illustrator hot-loads
 * it immediately into the Type Tool (T) font menu without exporting or restarting.
 */
export function hotInstallLiveFont(font: FontProject): {
  ok: boolean;
  path?: string;
  postscriptName: string;
  familyName: string;
  byteLength?: number;
  error?: string;
} {
  // The master that is drawn right now; each is a style of the family
  const project = masterProject(font, artboardMasterId(font));
  const liveFamily = `${project.familyName} Live`;
  const livePs = `${project.postscriptName.replace(/[^A-Za-z0-9-]/g, "")}Live`;

  const liveProject: FontProject = {
    ...project,
    familyName: liveFamily,
    postscriptName: livePs
  };

  if (!isRunningInIllustrator()) {
    return {
      ok: false,
      postscriptName: livePs,
      familyName: liveFamily,
      error: "Live hot-install works inside Adobe Illustrator."
    };
  }

  const fs = nodeModule<{
    mkdirSync: (p: string, opts?: { recursive?: boolean }) => void;
    writeFileSync: (p: string, data: Uint8Array) => void;
    renameSync?: (from: string, to: string) => void;
    readdirSync?: (p: string) => string[];
    unlinkSync?: (p: string) => void;
  }>("fs");
  const path = nodeModule<{ join: (...parts: string[]) => string }>("path");
  const os = nodeModule<{ homedir: () => string; platform: () => string }>("os");
  if (!fs || !path || !os) {
    return {
      ok: false,
      postscriptName: livePs,
      familyName: liveFamily,
      error: "CEP Node runtime not available."
    };
  }

  // Of a large font the letters on the artboards are typed with. All 65,535 would take twenty seconds after every stroke
  const count = Object.keys(liveProject.glyphs).length;
  const onArtboards = count >= LARGE_FONT ? Object.values(liveProject.glyphs).filter(({ sourceDrawing }) => sourceDrawing).map(({ name }) => name) : null;

  const hasFeatures = count < WITHOUT_FEATURES;

  try {
    const { bytes } = compileTTF(liveProject, {
      ...(onArtboards && { subset: { glyphs: [...onArtboards, "space"], keepFeatures: hasFeatures } }),
      features: hasFeatures ? generateFeatures(liveProject) : "",
      includeColor: isColorFont(liveProject),
      format: "ttf",
      quadraticTolerance: 1,
      includeKerning: true,
      includeMarks: true
    });

    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    const isMac = os.platform() === "darwin";
    const candidates = isMac
      ? [path.join(os.homedir(), "Library", "Application Support", "Adobe", "Fonts")]
      : [
          path.join(env?.CommonProgramFiles || "C:\\Program Files\\Common Files", "Adobe", "Fonts"),
          path.join(env?.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Adobe", "Fonts")
        ];

    let targetPath = "";
    let lastErr: unknown;
    for (const fontsDir of candidates) {
      try {
        fs.mkdirSync(fontsDir, { recursive: true });
        const mainPath = path.join(fontsDir, `${livePs}.ttf`);
        const tmpPath = `${mainPath}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, bytes);
        try {
          if (fs.renameSync) fs.renameSync(tmpPath, mainPath);
          else fs.writeFileSync(mainPath, bytes);
          targetPath = mainPath;
        } catch (err) {
          const code = (err as { code?: string })?.code;
          if (!isMac && (code === "EBUSY" || code === "EPERM")) {
            const rotated = path.join(fontsDir, `${livePs}-${Date.now()}.ttf`);
            if (fs.renameSync) fs.renameSync(tmpPath, rotated);
            else fs.writeFileSync(rotated, bytes);
            targetPath = rotated;
            try {
              for (const entry of fs.readdirSync?.(fontsDir) ?? []) {
                if (entry.startsWith(`${livePs}-`) && entry.endsWith(".ttf") && path.join(fontsDir, entry) !== rotated) {
                  fs.unlinkSync?.(path.join(fontsDir, entry));
                }
              }
            } catch {
              // Locked earlier versions are cleaned up on the next write
            }
          } else {
            try { fs.unlinkSync?.(tmpPath); } catch {}
            throw err;
          }
        }
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!targetPath) throw lastErr ?? new Error("Could not write live font.");

    return {
      ok: true,
      path: targetPath,
      postscriptName: livePs,
      familyName: liveFamily,
      byteLength: bytes.byteLength
    };
  } catch (err) {
    return {
      ok: false,
      postscriptName: livePs,
      familyName: liveFamily,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
