/**
 * Copies of the font beside Illustrator's document. The font is saved in the
 * document, which is only as safe as the last time that was saved: after a
 * crash the copy brings back kerning, features and names.
 */
import { nodeSystem, type NodeFs, type NodeSystem } from "./system";

const KEPT = 20;
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function appDataBase(path: { join: (...parts: string[]) => string }, os: { homedir(): string; platform(): string }): string {
  if (os.platform() === "darwin") return path.join(os.homedir(), "Library", "Application Support");
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
}

/** What the copy of a document is called, "" for one without a name. The same for the document that Illustrator recovers. */
export function backupName(document: string): string {
  // By the name of the document, which Illustrator adds to when it recovers one. Documents of the same kind share their ID
  const isPath = /[\\/]/.test(document);
  const rawName = (isPath ? document : document.split("#")[0]).split(/[\\/]/).pop() ?? "";
  let name = rawName;
  // Illustrator gives the path of a saved document as a URI, `Yaz%C4%B1.ai`, and the name of a recovered one as it is
  if (isPath) {
    try {
      name = decodeURIComponent(rawName);
    } catch {
      name = rawName;
    }
  }
  const rawId = name.replace(/\.ait?$/i, "").replace(/\s*\[[^\]]*\]/g, "").replace(/[^\p{L}\p{N}.-]+/gu, "_").slice(0, 80);
  return RESERVED_NAME.test(rawId.split(".")[0]) ? `_${rawId}` : rawId;
}

/** The folder with the copies. */
export const recoveryFolder = ({ path, os }: Pick<NodeSystem, "path" | "os">): string => path.join(appDataBase(path, os), "Ductus", "Recovery");

function backupFile(document: string): { directory: string; file: string } | null {
  const system = nodeSystem();
  const name = backupName(document);
  if (!system || !name) return null;
  const directory = recoveryFolder(system);
  return { directory, file: system.path.join(directory, `${name}.ductus`) };
}

function remove(fs: NodeFs, file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // It is not there
  }
}

const tempName = (file: string) => `${file}.${Date.now()}.${Math.random().toString(36).slice(2)}.new`;

/** Keeps a large copy without standing still. */
export function keepLargeBackup(document: string, data: string): Promise<void> {
  const place = backupFile(document);
  const fs = nodeSystem()?.fs;
  if (!place || !fs?.writeFile) return Promise.resolve(keepBackup(document, data));
  try {
    fs.mkdirSync(place.directory, { recursive: true });
  } catch {
    return Promise.resolve();
  }
  const draft = tempName(place.file);
  return new Promise((resolve) =>
    fs.writeFile!(draft, data, { mode: 0o600 }, (error) => {
      if (error) remove(fs, draft);
      else settle(place, draft);
      resolve();
    })
  );
}

export function keepBackup(document: string, data: string): void {
  const place = backupFile(document);
  if (!place) return;
  const { fs } = nodeSystem()!;
  const draft = tempName(place.file);
  try {
    fs.mkdirSync(place.directory, { recursive: true });
    // Written beside and then moved, so that a crash in between leaves the old copy whole
    fs.writeFileSync(draft, data, { mode: 0o600 });
  } catch {
    // A full disk must not stop the work on the font, nor fill up with halves of copies
    remove(fs, draft);
    return;
  }
  settle(place, draft);
}

/** Puts a copy that is written in the place of the last one, and drops the oldest. */
function settle(place: { directory: string; file: string }, draft: string): void {
  const { fs, path } = nodeSystem()!;
  try {
    fs.renameSync(draft, place.file);
    const age = (name: string) => fs.statSync(path.join(place.directory, name)).mtimeMs;
    const copies = fs.readdirSync(place.directory).filter((name) => name.endsWith(".ductus"));
    for (const name of copies.sort((a, b) => age(b) - age(a)).slice(KEPT)) fs.unlinkSync(path.join(place.directory, name));
  } catch {
    // A full disk must not stop the work on the font
    remove(fs, draft);
  }
}

export function readBackup(document: string): string | null {
  const place = backupFile(document);
  try {
    return place ? nodeSystem()!.fs.readFileSync(place.file, "utf8") : null;
  } catch {
    return null;
  }
}
