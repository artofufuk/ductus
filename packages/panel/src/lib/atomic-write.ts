/** Writes a file under another name beside it and renames that once it is whole, so that an error leaves the old one as it was. */
import type { NodeSystem } from "./system";

export interface AtomicWriteError {
  code?: string;
  /** The new file was written, and the old one could not be replaced. */
  isOldFileKept?: boolean;
}

export function writeFileAtomically({ fs, path }: Pick<NodeSystem, "fs" | "path">, target: string, data: Uint8Array | string): void {
  // Short, since the longest names that a disk takes are close to that of a glyph
  const draft = path.join(path.dirname(target), `.ductus-${Math.random().toString(36).slice(2)}.new`);
  let wrote = false;
  try {
    fs.writeFileSync(draft, data);
    wrote = true;
    fs.renameSync(draft, target);
  } catch (error) {
    try {
      fs.unlinkSync(draft);
    } catch {
      // It was never made
    }
    const { code } = (error ?? {}) as AtomicWriteError;
    if (wrote && (code === "EPERM" || code === "EBUSY" || code === "EACCES")) (error as AtomicWriteError).isOldFileKept = true;
    throw error;
  }
}

/** What the system has against writing a file, in words that say what to do. Null for any other error. */
export function diskProblem(error: unknown): string | null {
  const { code, isOldFileKept } = (error ?? {}) as AtomicWriteError;
  if (code === "EBUSY" || isOldFileKept) return "The old file could not be replaced. It is locked or open in another program. Close it there, or save under another name.";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "You do not have permission to save there. Choose another folder.";
  if (code === "ENOSPC" || code === "EDQUOT") return "The disk is full. Free some space or choose another disk.";
  if (code === "ENOENT") return "The folder is gone. Choose another one.";
  if (code === "ENAMETOOLONG") return "The name or the path is too long for this disk. Choose a shorter one.";
  return null;
}
