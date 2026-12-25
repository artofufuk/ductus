import type { FontProject } from "@ductus/shared";
import { getActiveGlyphLayer } from "../state/project-store";
import { isRunningInIllustrator, replaceOutlinesInIllustrator } from "./cep";

const DELAY_MS = 120;

let latest: FontProject | null = null;
let timer: number | null = null;
let writing = false;
const pending = new Set<string>();

/** True while outlines of the panel are on their way; a sync would bring back the old ones. */
export function isWritingBack(): boolean {
  return timer !== null || writing;
}

async function flush(): Promise<void> {
  timer = null;
  const project = latest;
  if (!project) return;
  const glyphs = [...pending].flatMap((name) => {
    const glyph = project.glyphs[name];
    return glyph ? [{ glyphName: name, contours: getActiveGlyphLayer(project, glyph).contours }] : [];
  });
  pending.clear();
  writing = true;
  try {
    await replaceOutlinesInIllustrator({
      glyphs,
      unitsPerEm: project.metrics.unitsPerEm,
      descender: project.metrics.descender,
      layerName: project.masters.find((m) => m.id === project.activeMasterId)?.illustratorLayerName
    });
  } catch {
    // Illustrator is busy, for example during a drag; the next sync shows what it has
  } finally {
    writing = false;
  }
}

/** Puts changed outlines on their artboards. Calls in quick succession, as from a held arrow, are sent once. */
export function writeOutlinesBack(project: FontProject, names: Iterable<string>): void {
  if (!isRunningInIllustrator()) return;
  latest = project;
  for (const name of names) pending.add(name);
  if (pending.size === 0) return;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), DELAY_MS);
}

/** The glyphs whose outline differs between two states of the project. */
export function changedOutlines(before: FontProject, after: FontProject): string[] {
  return Object.keys(after.glyphs).filter((name) => {
    const [a, b] = [before.glyphs[name], after.glyphs[name]];
    if (!a || a === b) return false;
    return getActiveGlyphLayer(before, a).contours !== getActiveGlyphLayer(after, b).contours;
  });
}
