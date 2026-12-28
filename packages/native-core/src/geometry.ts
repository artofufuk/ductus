/** Measuring outlines. */
import type { GlyphContour } from "@ductus/shared";
import { withCore } from "./loader.js";
import { checked, F64, I32, queryContours, writeOutline } from "./memory.js";

/** Maximum self-intersections reported for one glyph (DT_MAX_INTERSECTIONS). */
export const MAX_INTERSECTIONS = 32;

export interface NestingResult {
  depths: Int32Array;
  /** Signed areas; > 0 means counter-clockwise. */
  areas: Float64Array;
}

/**
 * Nesting depth (even = outer, odd = counter) and signed area of every
 * contour; same rules as @ductus/font-engine contourNestingDepths().
 */
export function nestingDepths(contours: GlyphContour[], steps = 16): NestingResult | null {
  return withCore((core) => {
    const count = contours.length;
    const scratch = queryContours(core, contours, (at) => core.dt_flatten_capacity(at, count, steps));
    if (scratch === null) return null;
    const { block, outline } = writeOutline(core, contours, { scratch: scratch * F64, depths: count * I32, areas: count * F64 });
    const { at } = block;
    const code = core.dt_nesting_depths(...outline, steps, at.scratch, scratch, at.depths, at.areas);
    if (checked(code) === null) return null;
    return { depths: block.int32("depths", count).slice(), areas: block.float64("areas", count).slice() };
  });
}

export interface SelfIntersection {
  contourIndex: number;
  nodeA: number;
  nodeB: number;
  x: number;
  y: number;
}

export interface SelfIntersectionResult {
  hits: SelfIntersection[];
  truncated: boolean;
}

/**
 * Points where closed contours cross themselves, smallest (contour, nodeA,
 * nodeB) first, one record per node pair, at most `limit` records.
 */
export function selfIntersections(contours: GlyphContour[], steps = 16, limit = MAX_INTERSECTIONS): SelfIntersectionResult | null {
  return withCore((core) => {
    const safeLimit = Number.isFinite(limit) ? Math.floor(limit) : MAX_INTERSECTIONS;
    const capacity = Math.max(0, Math.min(MAX_INTERSECTIONS, safeLimit));
    const scratch = queryContours(core, contours, (at) => core.dt_intersection_scratch(at, contours.length, steps));
    if (scratch === null) return null;
    const { block, outline } = writeOutline(core, contours, {
      scratch: scratch * F64,
      ids: capacity * 3 * I32,
      points: capacity * 2 * F64,
      truncated: I32,
    });
    const { at } = block;
    const count = checked(
      core.dt_self_intersections(...outline, steps, at.scratch, scratch, at.ids, at.points, capacity, at.truncated)
    );
    if (count === null) return null;
    const ids = block.int32("ids", count * 3);
    const points = block.float64("points", count * 2);
    const hits = Array.from({ length: count }, (_, i): SelfIntersection => {
      const [contourIndex, nodeA, nodeB] = ids.subarray(i * 3);
      const [x, y] = points.subarray(i * 2);
      return { contourIndex, nodeA, nodeB, x, y };
    });
    return { hits, truncated: block.int32("truncated", 1)[0] !== 0 };
  });
}
