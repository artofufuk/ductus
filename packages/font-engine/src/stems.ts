/** How thick the strokes of a glyph are, measured across its outline. */
import type { GlyphContour } from "@ductus/shared";
import { contoursBounds, flattenContour } from "./outline/contour.js";

export interface StemWidths {
  /** Across upright strokes, or null when the glyph has none. */
  vertical: number | null;
  /** Across bars. */
  horizontal: number | null;
}

const SCAN_LINES = 48;
const STEPS_PER_CURVE = 16;

/** The width of the thinnest filled part on each of the lines that cross the outline along `axis`. */
function thinnestRuns(polygons: [number, number][][], axis: 0 | 1, from: number, to: number): number[] {
  const across = 1 - axis;
  return Array.from({ length: SCAN_LINES }, (_, i) => from + ((i + 0.5) / SCAN_LINES) * (to - from)).flatMap((at) => {
    const crossings = polygons
      .flatMap((polygon) =>
        polygon.flatMap((start, i): { position: number; turn: number }[] => {
          const end = polygon[(i + 1) % polygon.length];
          if (start[across] > at === end[across] > at) return [];
          const position = start[axis] + ((at - start[across]) / (end[across] - start[across])) * (end[axis] - start[axis]);
          return [{ position, turn: end[across] > start[across] ? 1 : -1 }];
        })
      )
      .sort((a, b) => a.position - b.position);
    let winding = 0;
    let entered = 0;
    let thinnest = Infinity;
    for (const { position, turn } of crossings) {
      if (winding === 0) entered = position;
      winding += turn;
      if (winding === 0 && position - entered > 1) thinnest = Math.min(thinnest, position - entered);
    }
    return Number.isFinite(thinnest) ? [thinnest] : [];
  });
}

/** A quarter of the lines are thinner: the stroke itself, and not where it joins or curves away. */
function typical(widths: number[]): number | null {
  if (widths.length === 0) return null;
  return widths.sort((a, b) => a - b)[Math.floor(widths.length / 4)];
}

/** Measures the strokes of a glyph in the directions that type is spaced and hinted in. */
export function measureStems(contours: GlyphContour[]): StemWidths {
  const closed = contours.filter((contour) => contour.closed && contour.nodes.length >= 2);
  const box = contoursBounds(closed);
  if (!box) return { vertical: null, horizontal: null };
  const polygons = closed.map((contour) => flattenContour(contour, STEPS_PER_CURVE));
  // What is about as long as the glyph is a stroke seen lengthwise.
  const limit = Math.max(box.xMax - box.xMin, box.yMax - box.yMin) / 2;
  const stem = (width: number | null) => (width !== null && width < limit ? Math.round(width) : null);
  return {
    vertical: stem(typical(thinnestRuns(polygons, 0, box.yMin, box.yMax))),
    horizontal: stem(typical(thinnestRuns(polygons, 1, box.xMin, box.xMax))),
  };
}
