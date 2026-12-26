/** Measuring and transforming whole contours. */
import { moveGradient } from "@ductus/compiler";
import type { FontProject, GlyphContour, GlyphNode } from "@ductus/shared";
import { pointAt, segmentExtrema, segmentPoints, type Point } from "./bezier.js";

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

/** The fill of a contour, for one that takes its place. */
export function fillOf({ fill, gradient, blend }: GlyphContour): Pick<GlyphContour, "fill" | "gradient" | "blend"> {
  return { ...(fill !== undefined && { fill }), ...(gradient && { gradient }), ...(blend && { blend }) };
}

export function cloneContour(contour: GlyphContour): GlyphContour {
  return { closed: contour.closed, nodes: contour.nodes.map(cloneNode), ...fillOf(contour) };
}

/** A copy of `contours` whose points and handles are each moved by `move`. */
function mapPoints(contours: GlyphContour[], move: (x: number, y: number) => readonly [number, number]): GlyphContour[] {
  return contours.map((contour) => ({
    closed: contour.closed,
    ...fillOf(contour),
    ...(contour.gradient && { gradient: moveGradient(contour.gradient, move) }),
    nodes: contour.nodes.map((node) => {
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
      if (!closed && i === nodes.length - 1) return;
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
  return nodes.reduce((area, node, i) => area + areaUnder(segmentPoints(node, nodes[(i + 1) % nodes.length])), 0);
}

function areaUnder(points: Point[]): number {
  const [p0, p1, p2, p3] = points;
  const cross = (a: Point, b: Point) => a[0] * b[1] - b[0] * a[1];
  if (!p2) return 0.5 * cross(p0, p1);
  if (!p3) {
    const towards = (end: Point): Point => [end[0] + (2 / 3) * (p1[0] - end[0]), end[1] + (2 / 3) * (p1[1] - end[1])];
    return areaUnder([p0, towards(p0), towards(p2), p2]); // the same curve as a cubic
  }
  return (6 * cross(p0, p1) + 3 * cross(p0, p2) + cross(p0, p3) + 3 * cross(p1, p2) + 3 * cross(p1, p3) + 6 * cross(p2, p3)) / 20;
}

/** Alias kept for backwards compatibility. */
export const signedContourArea = contourArea;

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
  return { closed, nodes: reversed.reverse(), ...fillOf(contour) };
}

/** Flatten a contour into a polyline for point-in-polygon testing. */
export function flattenContour({ nodes, closed }: GlyphContour, stepsPerCurve = 16): [number, number][] {
  return nodes.flatMap((a, i) => {
    const polyline: [number, number][] = [[a.x, a.y]];
    if (!closed && i === nodes.length - 1) return polyline;
    const points = segmentPoints(a, nodes[(i + 1) % nodes.length]);
    if (points.length === 2) return polyline;
    for (let step = 1; step < stepsPerCurve; step++) {
      const [x, y] = pointAt(points, step / stepsPerCurve);
      polyline.push([x, y]);
    }
    return polyline;
  });
}

/**
 * Whether the drawings are meant as a color font: some glyph has parts in
 * different colors. A single one is more likely a sketch in blue, and white on
 * black a counter that somebody drew instead of cutting it out.
 */
export function isColorFont({ glyphs }: Pick<FontProject, "glyphs">): boolean {
  return Object.values(glyphs).some(({ contours }) => contours.some(({ gradient }) => gradient) || new Set(contours.map(({ fill }) => fill ?? "").filter((fill) => fill.toLowerCase() !== "#ffffff")).size > 1);
}
