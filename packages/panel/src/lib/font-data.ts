import type { FontProject } from "@ductus/shared";
import { withoutDrawings } from "@ductus/font-engine";

/**
 * What a document keeps for the panel: kerning, groups, features, names, metrics
 * keys, anchors, composites and other masters. The drawings are on the artboards.
 */
export function encodeFontData(project: FontProject): string {
  return encodeURIComponent(JSON.stringify(withoutDrawings(project)));
}

/** The project of encodeFontData(), or null for a document that has none. */
export function decodeFontData(data: string): FontProject | null {
  if (!data) return null;
  try {
    const project = JSON.parse(decodeURIComponent(data)) as FontProject;
    return project?.schemaVersion === "1.0" && project.glyphs && project.metrics ? project : null;
  } catch {
    return null;
  }
}
