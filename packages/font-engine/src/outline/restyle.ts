/**
 * Bolder, lighter, narrower and slanted versions of an outline, as a start for
 * drawing another master. Every point stays the same point, so that the masters
 * fit together.
 */
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { contourArea, contoursBounds, transformContours } from "./contour.js";
import { contourNestingDepths } from "./nesting.js";

type Vector = readonly [x: number, y: number];

/** A sharp corner moves out no farther than this many times the growth of a straight side. */
const MITER_LIMIT = 2.5;

const subtract = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1];

function direction(...ends: Vector[]): Vector | null {
  for (const [x, y] of ends) {
    const length = Math.hypot(x, y);
    if (length > 1e-6) return [x / length, y / length];
  }
  return null;
}

/** Where the outline goes from `node`, and where it came from. */
function directionsAt(nodes: readonly GlyphNode[], i: number): { from: Vector | null; to: Vector | null } {
  const node = nodes[i];
  const before = nodes[(i + nodes.length - 1) % nodes.length];
  const after = nodes[(i + 1) % nodes.length];
  const at: Vector = [node.x, node.y];
  const from = before.degree === 1 ? [] : before.degree === 2 ? [[before.outX, before.outY]] : [[node.inX, node.inY], [before.outX, before.outY]];
  const to = node.degree === 1 ? [] : node.degree === 2 ? [[node.outX, node.outY]] : [[node.outX, node.outY], [after.inX, after.inY]];
  return {
    from: direction(...[...from, [before.x, before.y]].map((point) => subtract(at, point as unknown as Vector))),
    to: direction(...[...to, [after.x, after.y]].map((point) => subtract(point as unknown as Vector, at))),
  };
}

/** How far a node moves for sides that move by `reach` along their normals. */
function shiftOf(from: Vector | null, to: Vector | null, reach: (normal: Vector) => number, most: number): Vector {
  const [a, b] = [from ?? to, to ?? from];
  if (!a || !b) return [0, 0];
  const [n1, n2]: Vector[] = [[a[1], -a[0]], [b[1], -b[0]]];
  const [d1, d2] = [reach(n1), reach(n2)];
  const determinant = n1[0] * n2[1] - n1[1] * n2[0];
  let shift: Vector;
  if (Math.abs(determinant) < 0.08) {
    // Straight on, or back on itself
    const middle = direction([n1[0] + n2[0], n1[1] + n2[1]]) ?? n1;
    shift = [(middle[0] * (d1 + d2)) / 2, (middle[1] * (d1 + d2)) / 2];
  } else {
    shift = [(d1 * n2[1] - d2 * n1[1]) / determinant, (d2 * n1[0] - d1 * n2[0]) / determinant];
  }
  const length = Math.hypot(...shift);
  return length > most ? [(shift[0] * most) / length, (shift[1] * most) / length] : shift;
}

/** A handle keeps its direction and changes with the length of its segment. */
function stretched(handle: Vector, anchor: Vector, other: Vector, newAnchor: Vector, newOther: Vector): Vector {
  const [chord, newChord] = [subtract(other, anchor), subtract(newOther, newAnchor)];
  const along = (axis: 0 | 1) => (Math.abs(chord[axis]) > 1 ? Math.max(0, newChord[axis] / chord[axis]) : null);
  const overall = Math.hypot(...chord) > 1e-6 ? Math.hypot(...newChord) / Math.hypot(...chord) : 1;
  const [dx, dy] = subtract(handle, anchor);
  // Handles of extremes lie along an axis, and follow the size of the curve along it
  const factor = Math.abs(dy) < 0.02 * Math.abs(dx) ? (along(0) ?? overall) : Math.abs(dx) < 0.02 * Math.abs(dy) ? (along(1) ?? overall) : overall;
  return [newAnchor[0] + dx * factor, newAnchor[1] + dy * factor];
}

/** Moves the outline out by `dx` at upright and `dy` at level sides, or in when they are negative. Holes become smaller as the ink grows. */
export function growContours(contours: GlyphContour[], dx: number, dy: number): GlyphContour[] {
  if (dx === 0 && dy === 0) return contours;
  const depths = contourNestingDepths(contours);
  const most = MITER_LIMIT * Math.max(Math.abs(dx), Math.abs(dy));
  return contours.map((contour, c) => {
    const { nodes, closed } = contour;
    if (!closed || nodes.length < 2) return contour;
    // The normal that points to the right leads out of a contour that runs counter-clockwise
    const outwards = contourArea(contour) > 0 === (depths[c] % 2 === 0) ? 1 : -1;
    // A slanted side moves as far as the ellipse of `dx` and `dy` reaches there, so that slanted strokes grow like upright ones
    const reach = ([x, y]: Vector) => {
      const square = dx * Math.abs(dx) * x * x + dy * Math.abs(dy) * y * y;
      return outwards * Math.sign(square) * Math.sqrt(Math.abs(square));
    };
    const moved = nodes.map((node, i): Vector => {
      const { from, to } = directionsAt(nodes, i);
      const [x, y] = shiftOf(from, to, reach, most);
      return [node.x + x, node.y + y];
    });
    const anchorOf = (i: number): Vector => [nodes[i].x, nodes[i].y];
    return {
      ...contour,
      nodes: nodes.map((node, i) => {
        const [before, after] = [(i + nodes.length - 1) % nodes.length, (i + 1) % nodes.length];
        const [x, y] = moved[i];
        const incoming = nodes[before].degree;
        const between = (a: number, b: number, [hx, hy]: Vector): Vector => {
          const [p, q] = [subtract(moved[a], anchorOf(a)), subtract(moved[b], anchorOf(b))];
          return [hx + (p[0] + q[0]) / 2, hy + (p[1] + q[1]) / 2];
        };
        const handle = (point: Vector, degree: number, a: number, b: number, other: number): Vector => {
          if (degree === 3) return stretched(point, anchorOf(i), anchorOf(other), moved[i], moved[other]);
          // Both ends of a quadratic curve share one handle; a line has none
          return degree === 2 && dot(subtract(point, anchorOf(i)), subtract(point, anchorOf(i))) > 1e-6 ? between(a, b, point) : [x, y];
        };
        const [inX, inY] = handle([node.inX, node.inY], incoming, before, i, before);
        const [outX, outY] = handle([node.outX, node.outY], node.degree, i, after, after);
        return { ...node, x, y, inX, inY, outX, outY };
      }),
    };
  });
}

/** Brings the outline back to the heights that `like` has, so that letters keep their line. */
export function keepHeights(contours: GlyphContour[], like: GlyphContour[]): GlyphContour[] {
  const [now, wanted] = [contoursBounds(contours), contoursBounds(like)];
  if (!now || !wanted || now.yMax - now.yMin < 1) return contours;
  const scale = (wanted.yMax - wanted.yMin) / (now.yMax - now.yMin);
  return transformContours(contours, [1, 0, 0, scale, 0, wanted.yMin - now.yMin * scale]);
}

/** Leans the outline to the right by `degrees`, around the height `about`. */
export function slantContours(contours: GlyphContour[], degrees: number, about = 0): GlyphContour[] {
  const slope = Math.tan((degrees * Math.PI) / 180);
  return slope === 0 ? contours : transformContours(contours, [1, 0, slope, 1, -slope * about, 0]);
}
