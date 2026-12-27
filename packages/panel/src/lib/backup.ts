/**
 * Copies of the font beside Illustrator's document. The font is saved in the
 * document, which is only as safe as the last time that was saved: after a
 * crash the copy brings back kerning, features and names.
 */
import { nodeSystem } from "./system";

const KEPT = 20;

function backupFile(document: string): { directory: string; file: string } | null {
  const system = nodeSystem();
  if (!system || !document) return null;
  const { path, os } = system;
  const base = os.platform() === "darwin" ? path.join(os.homedir(), "Library", "Application Support") : path.join(os.homedir(), "AppData", "Roaming");
  const directory = path.join(base, "Ductus", "Recovery");
  // By the name of the document, which Illustrator adds to when it recovers one. Documents of the same kind share their ID
  const name = decodeURIComponent(document.split("#")[0].split(/[\\/]/).pop() ?? "");
  const id = name.replace(/\.ait?$/i, "").replace(/\s*\[[^\]]*\]/g, "").replace(/[^\p{L}\p{N}.-]+/gu, "_").slice(0, 80);
  if (!id) return null;
  return { directory, file: path.join(directory, `${id}.ductus`) };
}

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
  return new Promise((resolve) =>
    fs.writeFile!(`${place.file}.new`, data, { mode: 0o600 }, (error) => {
      if (!error) settle(place);
      resolve();
    })
  );
}

export function keepBackup(document: string, data: string): void {
  const place = backupFile(document);
  if (!place) return;
  const { fs } = nodeSystem()!;
  try {
    fs.mkdirSync(place.directory, { recursive: true });
    // Written beside and then moved, so that a crash in between leaves the old copy whole
    fs.writeFileSync(`${place.file}.new`, data, { mode: 0o600 });
  } catch {
    // A full disk must not stop the work on the font
    return;
  }
  settle(place);
}

/** Puts a copy that is written in the place of the last one, and drops the oldest. */
function settle(place: { directory: string; file: string }): void {
  const { fs, path } = nodeSystem()!;
  try {
    fs.renameSync(`${place.file}.new`, place.file);
    const age = (name: string) => fs.statSync(path.join(place.directory, name)).mtimeMs;
    const copies = fs.readdirSync(place.directory).filter((name) => name.endsWith(".ductus"));
    for (const name of copies.sort((a, b) => age(b) - age(a)).slice(KEPT)) fs.unlinkSync(path.join(place.directory, name));
  } catch {
    // A full disk must not stop the work on the font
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
