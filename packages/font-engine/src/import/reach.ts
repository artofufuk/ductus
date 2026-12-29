/** How far the letters of an opened font go over the heights at which Windows cuts them off. */
import type { FontProject, FontVerticalMetrics } from "@ductus/shared";
import { decomposeGlyph } from "../components.js";
import { defaultMasterId } from "../interpolation/index.js";
import { contoursBounds } from "../outline/index.js";

/** Glyphs that are measured between two pauses. */
const AT_ONCE = 500;
/** Rounding, and the curves of another format. */
const TOLERANCE = 2;

/**
 * `project` with that in the metrics of its masters. A font may give Windows less
 * height than its tallest letters need, for lines that are not too far apart. It
 * keeps the height as long as nobody draws something that goes further.
 */
export function* withReach(project: FontProject): Generator<number, FontProject> {
  const names = Object.keys(project.glyphs).filter((name) => project.glyphs[name].export !== false);
  const measured = new Map<string, FontVerticalMetrics>();
  for (const { id, metrics } of project.masters) {
    const win = metrics.lines?.win;
    if (!win) continue;
    let [top, bottom] = [0, 0];
    for (const [i, name] of names.entries()) {
      if (i % AT_ONCE === AT_ONCE - 1) yield 1;
      const bounds = contoursBounds(decomposeGlyph(project, name, id));
      if (!bounds) continue;
      if (bounds.yMax > top) top = bounds.yMax;
      if (-bounds.yMin > bottom) bottom = -bounds.yMin;
    }
    const over = (own: number, limit: number, side: "top" | "bottom") => (Number.isFinite(own) && own > limit ? { [side]: Math.ceil(own) + TOLERANCE } : {});
    const more = { ...over(top, win.ascent, "top"), ...over(bottom, win.descent, "bottom") };
    if (Object.keys(more).length > 0) measured.set(id, { ...metrics, lines: { ...metrics.lines, win: { ascent: win.ascent, descent: win.descent, ...more } } });
  }
  if (measured.size === 0) return project;
  return {
    ...project,
    metrics: measured.get(defaultMasterId(project)) ?? project.metrics,
    masters: project.masters.map((master) => ({ ...master, metrics: measured.get(master.id) ?? master.metrics })),
  };
}
