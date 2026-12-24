/** Bézier arithmetic in one and two dimensions. */
import type { GlyphNode } from "@ductus/shared";

export type Point = readonly [x: number, y: number];

const EPS = 1e-9;

/** Evaluate 1D cubic Bezier at t in [0, 1]. */
export function evalCubic1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

/** Evaluate 1D quadratic Bezier at t in [0, 1]. */
export function evalQuad1D(p0: number, p1: number, p2: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
}

/**
 * Solve dB/dt = 0 for a 1D cubic Bezier (p0, p1, p2, p3).
 * Returns interior roots in (minT, maxT).
 */
export function cubicExtrema1D(p0: number, p1: number, p2: number, p3: number, minT = 0, maxT = 1): number[] {
  // B'(t) = 3 * (a*t^2 + 2*b*t + c)
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = p0 - 2 * p1 + p2;
  const c = p1 - p0;
  const inside = (t: number) => t > minT && t < maxT;
  if (Math.abs(a) < EPS) return Math.abs(b) > EPS ? [-c / (2 * b)].filter(inside) : [];

  const discriminant = b * b - a * c;
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  const t1 = (-b - root) / a;
  const t2 = (-b + root) / a;
  return (Math.abs(t2 - t1) > 1e-7 ? [t1, t2] : [t1]).filter(inside);
}

/**
 * Solve dB/dt = 0 for a 1D quadratic Bezier (p0, p1, p2).
 * Returns interior root in (minT, maxT) if any.
 */
export function quadExtrema1D(p0: number, p1: number, p2: number, minT = 0, maxT = 1): number[] {
  const denominator = p0 - 2 * p1 + p2;
  if (Math.abs(denominator) < EPS) return [];
  const t = (p0 - p1) / denominator;
  return t > minT && t < maxT ? [t] : [];
}

/** The control points of the segment from `a` to `b`: two for a line, three or four for a curve. */
export function segmentPoints(a: GlyphNode, b: GlyphNode): Point[] {
  if (a.degree === 1) return [[a.x, a.y], [b.x, b.y]];
  if (a.degree === 2) return [[a.x, a.y], [a.outX, a.outY], [b.x, b.y]];
  return [[a.x, a.y], [a.outX, a.outY], [b.inX, b.inY], [b.x, b.y]];
}

/** The point at `t` on the segment with these control points. */
export function pointAt(points: readonly Point[], t: number): Point {
  const [p0, p1, p2, p3] = points;
  if (p3) return [evalCubic1D(p0[0], p1[0], p2[0], p3[0], t), evalCubic1D(p0[1], p1[1], p2[1], p3[1], t)];
  if (p2) return [evalQuad1D(p0[0], p1[0], p2[0], t), evalQuad1D(p0[1], p1[1], p2[1], t)];
  return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
}

/** Where the segment turns along one axis: 0 for x, 1 for y. */
export function axisExtrema([p0, p1, p2, p3]: readonly Point[], axis: number, minT = 0, maxT = 1): number[] {
  if (!p2) return [];
  if (!p3) return quadExtrema1D(p0[axis], p1[axis], p2[axis], minT, maxT);
  return cubicExtrema1D(p0[axis], p1[axis], p2[axis], p3[axis], minT, maxT);
}

/** Where the segment turns in x, and then where it turns in y. */
export function segmentExtrema(points: readonly Point[], minT = 0, maxT = 1): number[] {
  return [...axisExtrema(points, 0, minT, maxT), ...axisExtrema(points, 1, minT, maxT)];
}

/** De Casteljau split of a segment at `t` in (0, 1) into two segments of the same degree. */
export function splitAt(points: readonly Point[], t: number): { left: Point[]; right: Point[] } {
  const mt = 1 - t;
  const left: Point[] = [];
  const right: Point[] = [];
  for (let level = points; ; ) {
    left.push(level[0]);
    right.unshift(level[level.length - 1]);
    if (level.length === 1) return { left, right };
    const from = level;
    level = from.slice(1).map(([x, y], i): Point => [mt * from[i][0] + t * x, mt * from[i][1] + t * y]);
  }
}
