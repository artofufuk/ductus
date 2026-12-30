/**
 * Files that only this user may read and that are not kept: fonts on their way
 * from one panel to another, and the page of the web test. The system has a
 * folder for temporary files, but other accounts may share it.
 */
import { appDataBase } from "./backup";
import { nodeSystem, type NodeSystem } from "./system";

const DAY_MS = 86_400_000;

type Env = { env?: Record<string, string | undefined>; getuid?: () => number };
const processOf = (): Env => (globalThis as { process?: Env }).process ?? {};

function folderOf({ path, os }: NodeSystem): string {
  // Windows copies the other folder for programs to every computer of a user, which is too much for a large font
  const base = os.platform() === "win32" ? processOf().env?.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local") : appDataBase(path, os);
  return path.join(base, "Ductus", "Temporary");
}

/** Whether something belongs to this user, as far as the system says it. */
function isOwn({ uid }: { uid: number }): boolean {
  const own = processOf().getuid?.();
  return own === undefined || uid === own;
}

/** The folder, made where it is missing. Throws when it is not this user's alone and cannot be made so. */
function privateFolder(system: NodeSystem): string {
  const { fs, os } = system;
  const folder = folderOf(system);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const found = fs.lstatSync(folder);
  if (found.isSymbolicLink() || !found.isDirectory() || !isOwn(found)) throw new Error(`Ductus needs the folder ${folder} for itself. Delete what is there and try again`);
  if (os.platform() !== "win32" && (found.mode & 0o077) !== 0) fs.chmodSync(folder, 0o700);
  return folder;
}

/** Writes a file that takes the place of the last one of its name once it is whole, and returns its path. */
export function writePrivately(system: NodeSystem, name: string, parts: Iterable<string>): string {
  const { fs, path } = system;
  const file = path.join(privateFolder(system), name);
  const draft = `${file}.${Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("")}.new`;
  // "x": never a file that is there already, nor one that a link leads to
  const out = fs.openSync(draft, "wx", 0o600);
  try {
    try {
      for (const part of parts) fs.writeSync(out, part);
    } finally {
      fs.closeSync(out);
    }
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(draft, file);
        break;
      } catch (renameError) {
        const code = (renameError as { code?: string } | null)?.code;
        if (attempt < 2 && (code === "EPERM" || code === "EBUSY")) continue;
        throw renameError;
      }
    }
  } catch (error) {
    try {
      fs.unlinkSync(draft);
    } catch {
      // Already gone; keep the original error
    }
    throw error;
  }
  return file;
}

/** Null when there is none, or when it is not a file of this user. */
export function readPrivately(system: NodeSystem, name: string): string | null {
  const { fs, path } = system;
  try {
    const file = path.join(privateFolder(system), name);
    const found = fs.lstatSync(file);
    return found.isFile() && isOwn(found) ? fs.readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
}

export function removePrivately(system: NodeSystem, name: string): void {
  try {
    system.fs.unlinkSync(system.path.join(folderOf(system), name));
  } catch {
    // There was none
  }
}

/** Deletes what was written more than a day ago. */
export function removeOldPrivateFiles(now = Date.now()): void {
  const system = nodeSystem();
  if (!system) return;
  const { fs, path } = system;
  try {
    // Not where the folder is a link to another one
    const folder = privateFolder(system);
    for (const name of fs.readdirSync(folder)) {
      try {
        if (fs.lstatSync(path.join(folder, name)).mtimeMs < now - DAY_MS) removePrivately(system, name);
      } catch {
        // Another panel removed it, or it cannot be inspected right now
      }
    }
  } catch {
    // Another panel was faster, or there is no such folder
  }
}
