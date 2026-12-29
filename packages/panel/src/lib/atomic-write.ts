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
