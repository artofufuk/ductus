/** What was done to an outline, told from its points before and after. */
import type { GlyphContour } from "@ductus/shared";
import type { Matrix } from "./contour.js";

type Pair = readonly [x: number, y: number, toX: number, toY: number];

/** Points of a changed outline were rounded to units, and so may have been those before. */
const FITS = 1.5;

function pairsOf(before: readonly GlyphContour[], after: readonly GlyphContour[]): Pair[] | null {
  if (before.length !== after.length) return null;
  const pairs: Pair[] = [];
  for (const [i, { closed, nodes }] of before.entries()) {
    const other = after[i];
    if (!other || closed !== other.closed || nodes.length !== other.nodes.length) return null;
    for (const [k, node] of nodes.entries()) {
      const to = other.nodes[k];
      if (!to || node.degree !== to.degree) return null;
      pairs.push([node.x, node.y, to.x, to.y], [node.inX, node.inY, to.inX, to.inY], [node.outX, node.outY, to.outX, to.outY]);
    }
  }
  return pairs;
}

const fits = ([a, b, c, d, e, f]: Matrix, pairs: readonly Pair[]): boolean =>
  pairs.every(([x, y, toX, toY]) => Math.abs(a * x + c * y + e - toX) <= FITS && Math.abs(b * x + d * y + f - toY) <= FITS);

/** The pair for which `measure` gives the most. */
const furthest = (pairs: readonly Pair[], measure: (pair: Pair) => number): Pair | undefined =>
  pairs.reduce<{ pair?: Pair; most: number }>((found, pair) => (measure(pair) > found.most ? { pair, most: measure(pair) } : found), { most: 0 }).pair;

/**
 * The matrix that takes one outline to the other, point by point: a letter that
 * was moved, scaled or slanted as a whole. Null when its points were changed in
 * another way, or are others.
 */
export function matrixBetween(before: readonly GlyphContour[], after: readonly GlyphContour[]): Matrix | null {
  const pairs = before === after ? [] : pairsOf(before, after);
  if (!pairs) return null;
  const [first] = pairs;
  if (!first) return [1, 0, 0, 1, 0, 0];
  const [x0, y0, toX0, toY0] = first;
  const move: Matrix = [1, 0, 0, 1, toX0 - x0, toY0 - y0];
  if (pairs.every(([x, y, toX, toY]) => toX - x === move[4] && toY - y === move[5])) return move;
  // Three points that are far apart say it most exactly
  const second = furthest(pairs, ([x, y]) => Math.hypot(x - x0, y - y0));
  if (!second) return null;
  const [ux, uy] = [second[0] - x0, second[1] - y0];
  const third = furthest(pairs, ([x, y]) => Math.abs(ux * (y - y0) - uy * (x - x0)));
  if (!third) return null;
  const [vx, vy] = [third[0] - x0, third[1] - y0];
  const area = ux * vy - uy * vx;
  const [ux1, uy1, vx1, vy1] = [second[2] - toX0, second[3] - toY0, third[2] - toX0, third[3] - toY0];
  const [a, b, c, d] = [(ux1 * vy - vx1 * uy) / area, (uy1 * vy - vy1 * uy) / area, (vx1 * ux - ux1 * vx) / area, (vy1 * ux - uy1 * vx) / area];
  const matrix: Matrix = [a, b, c, d, toX0 - a * x0 - c * y0, toY0 - b * x0 - d * y0];
  return fits(matrix, pairs) ? matrix : null;
}
