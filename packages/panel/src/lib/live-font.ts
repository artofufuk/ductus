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

    const fontsDir =
      os.platform() === "darwin"
        ? path.join(os.homedir(), "Library", "Application Support", "Adobe", "Fonts")
        : path.join(os.homedir(), "AppData", "Roaming", "Adobe", "Fonts");

    fs.mkdirSync(fontsDir, { recursive: true });
    const targetPath = path.join(fontsDir, `${livePs}.ttf`);
    fs.writeFileSync(targetPath, bytes);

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
