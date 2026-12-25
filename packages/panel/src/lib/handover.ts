import type { FontProject } from "@ductus/shared";
import { nodeModule } from "./node";

interface Files {
  readFileSync: (path: string, encoding: "utf8") => string;
  writeFileSync: (path: string, data: string, options: { mode: number }) => void;
  unlinkSync: (path: string) => void;
}

function handoverFile(): { fs: Files; path: string } | null {
  const fs = nodeModule<Files>("fs");
  const os = nodeModule<{ tmpdir: () => string }>("os");
  const path = nodeModule<{ join: (...parts: string[]) => string }>("path");
  return fs && os && path ? { fs, path: path.join(os.tmpdir(), "com.artofufuk.ductus.export.json") } : null;
}

/**
 * Leaves the font for the export dialog. While that is open this panel stands
 * still and could not answer, and each of them has a storage of its own.
 */
export function handOver(project: FontProject): void {
  const file = handoverFile();
  file?.fs.writeFileSync(file.path, JSON.stringify(project), { mode: 0o600 });
}

/** The font that was left, once. */
export function takeOver(): FontProject | null {
  const file = handoverFile();
  if (!file) return null;
  try {
    const project = JSON.parse(file.fs.readFileSync(file.path, "utf8")) as FontProject;
    file.fs.unlinkSync(file.path);
    return project.schemaVersion === "1.0" && project.glyphs ? project : null;
  } catch {
    return null;
  }
}
