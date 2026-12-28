/**
 * Fonts that one panel leaves for another in the folder for temporary files: a
 * line of its own for each part of `packProject`, after one with a mark.
 */
import type { FontProject } from "@ductus/shared";
import { packProject, unpackProject } from "@ductus/font-engine";
import { nodeModule } from "./node";

interface Files {
  readFileSync: (path: string, encoding: "utf8") => string;
  openSync: (path: string, flags: string, mode: number) => number;
  writeSync: (file: number, data: string) => number;
  closeSync: (file: number) => void;
  renameSync: (from: string, to: string) => void;
  unlinkSync: (path: string) => void;
}

function place(name: string): { fs: Files; path: string } | null {
  const fs = nodeModule<Files>("fs");
  const os = nodeModule<{ tmpdir: () => string }>("os");
  const path = nodeModule<{ join: (...parts: string[]) => string }>("path");
  return fs && os && path ? { fs, path: path.join(os.tmpdir(), `com.artofufuk.ductus.${name}`) } : null;
}

/** False where there are no files, as in a browser. */
export function leaveProject(name: string, project: FontProject, mark = ""): boolean {
  const file = place(name);
  if (!file) return false;
  // Under its name only once it is whole
  const draft = `${file.path}.${Date.now()}.${Math.random().toString(36).slice(2)}.new`;
  try {
    const out = file.fs.openSync(draft, "w", 0o600);
    try {
      file.fs.writeSync(out, mark);
      for (const part of packProject(project)) file.fs.writeSync(out, `\n${part}`);
    } finally {
      file.fs.closeSync(out);
    }
    file.fs.renameSync(draft, file.path);
    return true;
  } catch {
    try {
      file.fs.unlinkSync(draft);
    } catch {
      // Nothing to remove
    }
    return false;
  }
}

/** The font that was left with this mark. */
export function readLeftProject(name: string, mark = ""): FontProject | null {
  const file = place(name);
  if (!file) return null;
  try {
    const [found, ...parts] = file.fs.readFileSync(file.path, "utf8").split("\n");
    return found === mark ? unpackProject(parts) : null;
  } catch {
    return null;
  }
}

export function removeLeftProject(name: string): void {
  const file = place(name);
  try {
    file?.fs.unlinkSync(file.path);
  } catch {
    // There was none
  }
}
