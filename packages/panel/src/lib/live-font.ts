import type { FontProject } from "@ductus/shared";
import { compileTTF, readSfntTables } from "@ductus/compiler";
import { artboardMasterId, isColorFont, masterProject, positioningCompileOptions } from "@ductus/font-engine";
import { isRunningInIllustrator } from "./cep";
import { LARGE_FONT } from "./font-data";
import { nodeModule } from "./node";

/** From this many glyphs on the substitutions of a font take too long to be made for every stroke. */
const WITHOUT_FEATURES = 5000;
const DAY_MS = 86_400_000;

interface LiveFontFs {
  mkdirSync: (p: string, opts?: { recursive?: boolean }) => void;
  readFileSync?: (p: string) => Uint8Array;
  writeFileSync: (p: string, data: Uint8Array) => void;
  renameSync?: (from: string, to: string) => void;
  readdirSync?: (p: string) => string[];
  statSync?: (p: string) => { mtimeMs: number };
  unlinkSync?: (p: string) => void;
}

interface LiveFontPath {
  join: (...parts: string[]) => string;
  basename?: (p: string) => string;
}

interface LiveFontOs {
  homedir: () => string;
  platform: () => string;
}

function liveFontSystem(): { fs: LiveFontFs; path: LiveFontPath; os: LiveFontOs } | null {
  const fs = nodeModule<LiveFontFs>("fs");
  const path = nodeModule<LiveFontPath>("path");
  const os = nodeModule<LiveFontOs>("os");
  return fs && path && os ? { fs, path, os } : null;
}

function liveFontDirs(path: LiveFontPath, os: LiveFontOs): string[] {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if (os.platform() === "darwin") return [path.join(os.homedir(), "Library", "Application Support", "Adobe", "Fonts")];
  return [
    path.join(env?.CommonProgramFiles || "C:\\Program Files\\Common Files", "Adobe", "Fonts"),
    path.join(env?.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Adobe", "Fonts")
  ];
}

function decodeNameString(bytes: Uint8Array, platformID: number): string {
  if (platformID === 3) {
    let out = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return out;
  }
  return String.fromCharCode(...bytes);
}

/** Typographic family (ID 16) or legacy family (ID 1) from an SFNT name table. */
function familyNameOf(bytes: Uint8Array): string | null {
  try {
    const nameTable = readSfntTables(bytes).tables.find((t) => t.tag === "name")?.data;
    if (!nameTable || nameTable.length < 6) return null;
    const view = new DataView(nameTable.buffer, nameTable.byteOffset, nameTable.byteLength);
    const count = view.getUint16(2);
    const storage = view.getUint16(4);
    let legacy: string | null = null;
    for (let i = 0; i < count; i++) {
      const at = 6 + i * 12;
      if (at + 12 > nameTable.length) break;
      const platformID = view.getUint16(at);
      const nameID = view.getUint16(at + 6);
      if (nameID !== 1 && nameID !== 16) continue;
      if (platformID !== 3 && platformID !== 1) continue;
      const len = view.getUint16(at + 8);
      const off = view.getUint16(at + 10);
      if (storage + off + len > nameTable.length) continue;
      const text = decodeNameString(nameTable.subarray(storage + off, storage + off + len), platformID);
      if (nameID === 16) return text;
      if (legacy === null) legacy = text;
    }
    return legacy;
  } catch {
    return null;
  }
}

/** True only when both the filename and the embedded family name match Ductus live fonts. */
export function isDuctusLiveFont(fs: Pick<LiveFontFs, "readFileSync">, filePath: string, name: string): boolean {
  if (!/Live(-\d+)?\.ttf$/.test(name) || !fs.readFileSync) return false;
  try {
    const family = familyNameOf(new Uint8Array(fs.readFileSync(filePath)));
    return family !== null && family.endsWith(" Live");
  } catch {
    return false;
  }
}

/** Removes a live font file, returning whether it is gone. Busy/locked files stay for the next run. */
export function removeLiveFontFile(filePath: string): boolean {
  const sys = liveFontSystem();
  if (!sys?.fs.unlinkSync) return false;
  try {
    sys.fs.unlinkSync(filePath);
    return true;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    return code === "ENOENT";
  }
}

/** All verified Ductus live font files currently in Adobe's fonts folder(s). */
export function listDuctusLiveFonts(): string[] {
  const sys = liveFontSystem();
  if (!sys?.fs.readdirSync || !sys.fs.readFileSync) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const dir of liveFontDirs(sys.path, sys.os)) {
    let entries: string[];
    try {
      entries = sys.fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = sys.path.join(dir, entry);
      if (seen.has(full)) continue;
      if (isDuctusLiveFont(sys.fs, full, entry)) {
        seen.add(full);
        found.push(full);
      }
    }
  }
  return found;
}

/** Removes Ductus live fonts that have not been written for `maxAgeDays` days. */
export function pruneOldLiveFonts(maxAgeDays = 30, now = Date.now()): { removed: number; skipped: number } {
  const sys = liveFontSystem();
  if (!sys?.fs.statSync || !sys.fs.unlinkSync) return { removed: 0, skipped: 0 };
  const cutoff = now - maxAgeDays * DAY_MS;
  let removed = 0;
  let skipped = 0;
  for (const file of listDuctusLiveFonts()) {
    try {
      if (sys.fs.statSync(file).mtimeMs >= cutoff) continue;
      if (removeLiveFontFile(file)) removed++;
      else skipped++;
    } catch {
      skipped++;
    }
  }
  return { removed, skipped };
}

/** Removes all verified Ductus live font files currently present. */
export function removeAllDuctusLiveFonts(): { removed: number; skipped: number } {
  let removed = 0;
  let skipped = 0;
  for (const file of listDuctusLiveFonts()) {
    if (removeLiveFontFile(file)) removed++;
    else skipped++;
  }
  return { removed, skipped };
}

/**
 * Compiles the current project to TTF in-memory (~5ms) and writes it directly
 * into Adobe's Fonts folder so Adobe Illustrator hot-loads it immediately into
 * the Type Tool (T) font menu without exporting or restarting.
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

  const sys = liveFontSystem();
  if (!sys) {
    return {
      ok: false,
      postscriptName: livePs,
      familyName: liveFamily,
      error: "CEP Node runtime not available."
    };
  }
  const { fs, path, os } = sys;

  // Of a large font the letters on the artboards are typed with. All 65,535 would take twenty seconds after every stroke
  const count = Object.keys(liveProject.glyphs).length;
  const onArtboards = count >= LARGE_FONT ? Object.values(liveProject.glyphs).filter(({ sourceDrawing }) => sourceDrawing).map(({ name }) => name) : null;

  const hasFeatures = count < WITHOUT_FEATURES;

  try {
    const positioning = hasFeatures ? positioningCompileOptions(liveProject, true) : { features: "", includeKerning: true, includeMarks: true };
    const { bytes } = compileTTF(liveProject, {
      ...(onArtboards && { subset: { glyphs: [...onArtboards, "space"], keepFeatures: hasFeatures } }),
      ...positioning,
      includeColor: isColorFont(liveProject),
      format: "ttf",
      quadraticTolerance: 1,
    });

    const isMac = os.platform() === "darwin";
    const candidates = liveFontDirs(path, os);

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
          if (!isMac && (code === "EBUSY" || code === "EPERM" || code === "EACCES")) {
            const rotated = path.join(fontsDir, `${livePs}-${Date.now()}.ttf`);
            try {
              if (fs.renameSync) fs.renameSync(tmpPath, rotated);
              else fs.writeFileSync(rotated, bytes);
            } catch (rotateErr) {
              removeLiveFontFile(tmpPath);
              throw rotateErr;
            }
            targetPath = rotated;
            try {
              for (const entry of fs.readdirSync?.(fontsDir) ?? []) {
                const candidate = path.join(fontsDir, entry);
                const isOldRotated = entry.startsWith(`${livePs}-`) && entry.endsWith(".ttf");
                const isStaleMain = entry === `${livePs}.ttf`;
                if ((isOldRotated || isStaleMain) && candidate !== rotated) {
                  removeLiveFontFile(candidate);
                }
              }
            } catch {
              // Locked earlier versions are cleaned up on the next write
            }
          } else {
            removeLiveFontFile(tmpPath);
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
