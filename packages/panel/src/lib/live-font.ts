import type { FontProject } from "@ductus/shared";
import { compileTTF } from "@ductus/compiler";
import { isRunningInIllustrator } from "./cep";

interface CepNodeRequire {
  (mod: string): unknown;
}

function getNodeRequire(): CepNodeRequire | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    cep_node?: { require?: CepNodeRequire };
    require?: CepNodeRequire;
  };
  return w.cep_node?.require ?? w.require ?? null;
}

/**
 * Compiles the current project to TTF in-memory (~5ms) and writes it directly
 * into ~/Library/Application Support/Adobe/Fonts so Adobe Illustrator hot-loads
 * it immediately into the Type Tool (T) font menu without exporting or restarting.
 */
export function hotInstallLiveFont(project: FontProject): {
  ok: boolean;
  path?: string;
  postscriptName: string;
  familyName: string;
  byteLength?: number;
  error?: string;
} {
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

  const req = getNodeRequire();
  if (!req) {
    return {
      ok: false,
      postscriptName: livePs,
      familyName: liveFamily,
      error: "CEP Node runtime not available."
    };
  }

  try {
    const fs = req("fs") as {
      mkdirSync: (p: string, opts?: { recursive?: boolean }) => void;
      writeFileSync: (p: string, data: Uint8Array) => void;
    };
    const path = req("path") as { join: (...parts: string[]) => string };
    const os = req("os") as { homedir: () => string; platform: () => string };

    const { bytes } = compileTTF(liveProject, {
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
