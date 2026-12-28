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

/** The widths of the filled parts on each of the lines that cross the outline along `axis`. */
function runsAcross(polygons: [number, number][][], axis: 0 | 1, from: number, to: number): number[][] {
  const across = 1 - axis;
  return Array.from({ length: SCAN_LINES }, (_, i) => from + ((i + 0.5) / SCAN_LINES) * (to - from)).map((at) => {
    // Plain loops: a Chinese character has hundreds of corners for each of the lines
    const crossings: { position: number; turn: number }[] = [];
    for (const polygon of polygons) {
      let start = polygon[polygon.length - 1];
      for (const end of polygon) {
        if (start[across] > at !== end[across] > at) {
          const position = start[axis] + ((at - start[across]) / (end[across] - start[across])) * (end[axis] - start[axis]);
          crossings.push({ position, turn: end[across] > start[across] ? 1 : -1 });
        }
        start = end;
      }
    }
    crossings.sort((a, b) => a.position - b.position);
    let winding = 0;
    let entered = 0;
    const runs: number[] = [];
    for (const { position, turn } of crossings) {
      if (winding === 0) entered = position;
      winding += turn;
      if (winding === 0 && position - entered > 1) runs.push(position - entered);
    }
    return runs;
  });
}

const thinnest = (lines: number[][]) => lines.flatMap((runs) => (runs.length > 0 ? [Math.min(...runs)] : []));

/** How many strokes lie side by side and one above the other: three upright ones in an m, three bars in an e. */
export function countStrokes(contours: GlyphContour[]): { vertical: number; horizontal: number } {
  const closed = contours.filter((contour) => contour.closed && contour.nodes.length >= 2);
  const box = contoursBounds(closed);
  if (!box) return { vertical: 0, horizontal: 0 };
  const polygons = closed.map((contour) => flattenContour(contour, STEPS_PER_CURVE));
  // A tenth of the lines may have more, as where a corner is cut
  const usual = (lines: number[][]) => lines.map((runs) => runs.length).sort((a, b) => b - a)[Math.floor(lines.length / 10)];
  return { vertical: usual(runsAcross(polygons, 0, box.yMin, box.yMax)), horizontal: usual(runsAcross(polygons, 1, box.xMin, box.xMax)) };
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
    vertical: stem(typical(thinnest(runsAcross(polygons, 0, box.yMin, box.yMax)))),
    horizontal: stem(typical(thinnest(runsAcross(polygons, 1, box.xMin, box.xMax)))),
  };
}
