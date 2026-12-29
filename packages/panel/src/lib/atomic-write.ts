/** Writes a file via a sibling temporary file and atomic rename. */
import type { NodeFs } from "./system";

export interface AtomicWriteError {
  code?: string;
  ductusFileInUse?: boolean;
}

export function writeFileAtomically(
  fs: NodeFs,
  target: string,
  data: Uint8Array | string,
  options?: { mode?: number }
): void {
  const draft = `${target}.${Date.now()}.${Math.random().toString(36).slice(2)}.new`;
  let wrote = false;
  try {
    fs.writeFileSync(draft, data, options);
    wrote = true;
    fs.renameSync(draft, target);
  } catch (error) {
    try {
      fs.unlinkSync(draft);
    } catch {
      // Temp file was never created or could not be removed.
    }
    if (wrote && error && typeof error === "object") {
      const code = (error as AtomicWriteError).code;
      if (code === "EPERM" || code === "EBUSY") {
        (error as AtomicWriteError).ductusFileInUse = true;
      }
    }
    throw error;
  }
}
