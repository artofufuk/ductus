/** Measuring and transforming whole contours. */
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { pointAt, segmentExtrema, segmentPoints } from "./bezier.js";

/** 2D affine matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f */
export type Matrix = [number, number, number, number, number, number];

export interface BoundingBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

export function cloneNode({ x, y, inX, inY, outX, outY, degree, smooth }: GlyphNode): GlyphNode {
  return { x, y, inX, inY, outX, outY, degree, ...(smooth !== undefined && { smooth }) };
}

export function cloneContour({ closed, nodes }: GlyphContour): GlyphContour {
  return { closed, nodes: nodes.map(cloneNode) };
}

/** A copy of `contours` whose points and handles are each moved by `move`. */
function mapPoints(contours: GlyphContour[], move: (x: number, y: number) => readonly [number, number]): GlyphContour[] {
  return contours.map(({ closed, nodes }) => ({
    closed,
    nodes: nodes.map((node) => {
      const [x, y] = move(node.x, node.y);
      const [inX, inY] = move(node.inX, node.inY);
      const [outX, outY] = move(node.outX, node.outY);
      return { ...cloneNode(node), x, y, inX, inY, outX, outY };
    }),
  }));
}

/** Transforms all contour points and handles by affine matrix [a, b, c, d, e, f]. */
export function transformContours(contours: GlyphContour[], [a, b, c, d, e, f]: Matrix): GlyphContour[] {
  return mapPoints(contours, (x, y) => [a * x + c * y + e, b * x + d * y + f]);
}

/** Rounds all node coordinates and handles to integer UPM values. */
export function roundContours(contours: GlyphContour[]): GlyphContour[] {
  // Adding 0 turns the -0 that Math.round() gives small negative values into 0.
  return mapPoints(contours, (x, y) => [Math.round(x) + 0, Math.round(y) + 0]);
}

/** Exact curve bounding box across all contours (including cubic/quadratic extrema). */
export function contoursBounds(contours: GlyphContour[]): BoundingBox | null {
  const box = { xMin: Infinity, yMin: Infinity, xMax: -Infinity, yMax: -Infinity };
  const include = (x: number, y: number) => {
    if (x < box.xMin) box.xMin = x;
    if (x > box.xMax) box.xMax = x;
    if (y < box.yMin) box.yMin = y;
    if (y > box.yMax) box.yMax = y;
  };
  for (const { nodes, closed } of contours) {
    nodes.forEach((node, i) => {
      include(node.x, node.y);
      if (node.degree === 1 || (!closed && i === nodes.length - 1)) return;
      const points = segmentPoints(node, nodes[(i + 1) % nodes.length]);
      for (const t of segmentExtrema(points)) include(...pointAt(points, t));
    });
  }
  return contours.some(({ nodes }) => nodes.length > 0) ? box : null;
}

/**
 * Exact signed area of a contour using Green's theorem on curves.
 * Positive (> 0) means counter-clockwise (outer in PostScript/UFO).
 * Negative (< 0) means clockwise (counter/hole in PostScript/UFO).
 */
export function contourArea({ nodes }: GlyphContour): number {
  if (nodes.length < 2) return 0;
  let area = 0;
  nodes.forEach((a, i) => {
    const b = nodes[(i + 1) % nodes.length];
    if (a.degree === 1) {
      area += 0.5 * (a.x * b.y - b.x * a.y);
    } else if (a.degree === 2) {
      // The same curve as a cubic.
      const c1x = a.x + (2 / 3) * (a.outX - a.x);
      const c1y = a.y + (2 / 3) * (a.outY - a.y);
      const c2x = b.x + (2 / 3) * (a.outX - b.x);
      const c2y = b.y + (2 / 3) * (a.outY - b.y);
      area += cubicSegmentArea(a.x, a.y, c1x, c1y, c2x, c2y, b.x, b.y);
    } else {
      area += cubicSegmentArea(a.x, a.y, a.outX, a.outY, b.inX, b.inY, b.x, b.y);
    }
  });
  return area;
}

/** Alias kept for backwards compatibility. */
export const signedContourArea = contourArea;

function cubicSegmentArea(
  ...[x0, y0, x1, y1, x2, y2, x3, y3]: [number, number, number, number, number, number, number, number]
): number {
  return (
    (6 * (x0 * y1 - x1 * y0) +
      3 * (x0 * y2 - x2 * y0) +
      (x0 * y3 - x3 * y0) +
      3 * (x1 * y2 - x2 * y1) +
      3 * (x1 * y3 - x3 * y1) +
      6 * (x2 * y3 - x3 * y2)) /
    20
  );
}

/**
 * Reverses a contour's winding direction while preserving exact curve geometry
 * and segment degree assignments.
 */
export function reverseContour(contour: GlyphContour): GlyphContour {
  const { nodes, closed } = contour;
  const n = nodes.length;
  if (n < 2) return cloneContour(contour);
  const reversed = nodes.map((node, i): GlyphNode => {
    // The segment that led into this node now leaves it, and the one that left it leads into it.
    const before = nodes[(i - 1 + n) % n];
    const degree = closed || i > 0 ? before.degree : 1;
    const incoming = closed || i < n - 1 ? node.degree : 1;
    // The one control point of a quadratic segment is the out-handle of its first node.
    const [outX, outY] =
      degree === 1 ? [node.x, node.y] : degree === 2 ? [before.outX, before.outY] : [node.inX, node.inY];
    const [inX, inY] = incoming === 1 ? [node.x, node.y] : [node.outX, node.outY];
    return { ...cloneNode(node), inX, inY, outX, outY, degree };
  });
  return { closed, nodes: reversed.reverse() };
}

/** Flatten a contour into a polyline for point-in-polygon testing. */
export function flattenContour({ nodes, closed }: GlyphContour, stepsPerCurve = 16): [number, number][] {
  return nodes.flatMap((a, i) => {
    const polyline: [number, number][] = [[a.x, a.y]];
    if (a.degree === 1 || (!closed && i === nodes.length - 1)) return polyline;
    const points = segmentPoints(a, nodes[(i + 1) % nodes.length]);
    for (let step = 1; step < stepsPerCurve; step++) {
      const [x, y] = pointAt(points, step / stepsPerCurve);
      polyline.push([x, y]);
    }
    return polyline;
  });
}
