import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { nestingDepths as nestingDepthsNative } from "@ductus/native-core";

/** 2D affine matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f */
export type Matrix = [number, number, number, number, number, number];

export interface BoundingBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

const EPS = 1e-9;

function cleanZero(v: number): number {
  return v === 0 ? 0 : v;
}

function cloneNode(n: GlyphNode): GlyphNode {
  return {
    x: n.x,
    y: n.y,
    inX: n.inX,
    inY: n.inY,
    outX: n.outX,
    outY: n.outY,
    degree: n.degree,
    ...(n.smooth !== undefined ? { smooth: n.smooth } : {})
  };
}

function cloneContour(c: GlyphContour): GlyphContour {
  return {
    closed: c.closed,
    nodes: c.nodes.map(cloneNode)
  };
}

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
export function cubicExtrema1D(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  minT = 0,
  maxT = 1
): number[] {
  // B'(t) = 3 * (a*t^2 + 2*b*t + c)
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = p0 - 2 * p1 + p2;
  const c = p1 - p0;
  const roots: number[] = [];

  if (Math.abs(a) < EPS) {
    if (Math.abs(b) > EPS) {
      const t = -c / (2 * b);
      if (t > minT && t < maxT) roots.push(t);
    }
    return roots;
  }

  const disc = b * b - a * c;
  if (disc < 0) return roots;
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / a;
  const t2 = (-b + sqrtDisc) / a;
  if (t1 > minT && t1 < maxT) roots.push(t1);
  if (t2 > minT && t2 < maxT && Math.abs(t2 - t1) > 1e-7) roots.push(t2);
  return roots;
}

/**
 * Solve dB/dt = 0 for a 1D quadratic Bezier (p0, p1, p2).
 * Returns interior root in (minT, maxT) if any.
 */
export function quadExtrema1D(
  p0: number,
  p1: number,
  p2: number,
  minT = 0,
  maxT = 1
): number[] {
  const denom = p0 - 2 * p1 + p2;
  if (Math.abs(denom) < EPS) return [];
  const t = (p0 - p1) / denom;
  return t > minT && t < maxT ? [t] : [];
}

/**
 * Exact signed area of a contour using Green's theorem on curves.
 * Positive (> 0) means counter-clockwise (outer in PostScript/UFO).
 * Negative (< 0) means clockwise (counter/hole in PostScript/UFO).
 */
export function contourArea(contour: GlyphContour): number {
  const { nodes } = contour;
  const n = nodes.length;
  if (n < 2) return 0;

  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];

    if (a.degree === 1) {
      area += 0.5 * (a.x * b.y - b.x * a.y);
    } else if (a.degree === 2) {
      // Elevate quadratic (a, q, b) to cubic
      const qx = a.outX;
      const qy = a.outY;
      const c1x = a.x + (2 / 3) * (qx - a.x);
      const c1y = a.y + (2 / 3) * (qy - a.y);
      const c2x = b.x + (2 / 3) * (qx - b.x);
      const c2y = b.y + (2 / 3) * (qy - b.y);
      area += cubicSegmentArea(a.x, a.y, c1x, c1y, c2x, c2y, b.x, b.y);
    } else {
      area += cubicSegmentArea(a.x, a.y, a.outX, a.outY, b.inX, b.inY, b.x, b.y);
    }
  }
  return area;
}

function cubicSegmentArea(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number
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

/** Alias kept for backwards compatibility. */
export const signedContourArea = contourArea;

/**
 * Reverses a contour's winding direction while preserving exact curve geometry
 * and segment degree assignments.
 */
export function reverseContour(contour: GlyphContour): GlyphContour {
  const { nodes, closed } = contour;
  const n = nodes.length;
  if (n === 0) return { closed, nodes: [] };
  if (n === 1) return cloneContour(contour);

  const reversed: GlyphNode[] = new Array(n);
  for (let k = 0; k < n; k++) {
    const origIdx = n - 1 - k;
    const orig = nodes[origIdx];
    const prevOrigIdx = (origIdx - 1 + n) % n;
    const prevOrig = nodes[prevOrigIdx];
    const segDegree = closed || origIdx > 0 ? prevOrig.degree : 1;

    let outX = orig.inX;
    let outY = orig.inY;
    if (segDegree === 1) {
      outX = orig.x;
      outY = orig.y;
    } else if (segDegree === 2) {
      // Quadratic single control point was stored on prevOrig.out
      outX = prevOrig.outX;
      outY = prevOrig.outY;
    }

    const nextOrig = nodes[(origIdx + 1) % n];
    const incomingOrigDegree = closed || origIdx < n - 1 ? orig.degree : 1;
    let inX = orig.outX;
    let inY = orig.outY;
    if (incomingOrigDegree === 1) {
      inX = orig.x;
      inY = orig.y;
    } else if (incomingOrigDegree === 2) {
      inX = orig.outX;
      inY = orig.outY;
    }
    void nextOrig;

    reversed[k] = {
      x: orig.x,
      y: orig.y,
      inX,
      inY,
      outX,
      outY,
      degree: segDegree,
      ...(orig.smooth !== undefined ? { smooth: orig.smooth } : {})
    };
  }

  return { closed, nodes: reversed };
}

/** Flatten a contour into a polyline for point-in-polygon testing. */
export function flattenContour(contour: GlyphContour, stepsPerCurve = 16): [number, number][] {
  const { nodes, closed } = contour;
  const n = nodes.length;
  if (n === 0) return [];
  const pts: [number, number][] = [];
  const segCount = closed ? n : n - 1;

  for (let i = 0; i < segCount; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    pts.push([a.x, a.y]);
    if (a.degree === 3) {
      for (let s = 1; s < stepsPerCurve; s++) {
        const t = s / stepsPerCurve;
        pts.push([
          evalCubic1D(a.x, a.outX, b.inX, b.x, t),
          evalCubic1D(a.y, a.outY, b.inY, b.y, t)
        ]);
      }
    } else if (a.degree === 2) {
      for (let s = 1; s < stepsPerCurve; s++) {
        const t = s / stepsPerCurve;
        pts.push([evalQuad1D(a.x, a.outX, b.x, t), evalQuad1D(a.y, a.outY, b.y, t)]);
      }
    }
  }
  if (!closed && n > 0) {
    const last = nodes[n - 1];
    pts.push([last.x, last.y]);
  }
  return pts;
}

/** Ray-casting point-in-polygon test. */
export function pointInPolygon(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersects =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * TypeScript reference for nesting depths and signed areas; the native core
 * (packages/native-core/cpp/src/geometry.cpp) mirrors it operation by operation.
 */
function nestingTS(contours: GlyphContour[]): { depths: number[]; areas: number[] } {
  const polys = contours.map((c) => (c.closed && c.nodes.length >= 2 ? flattenContour(c, 16) : []));
  const signedAreas = contours.map((c) => contourArea(c));
  const areas = signedAreas.map((a) => Math.abs(a));
  const boxes = contours.map((c) => contoursBounds([c]));

  const depths = contours.map((c, i) => {
    if (!c.closed || polys[i].length < 2) return 0;
    // Use first point of flattened polygon as test point
    const [px, py] = polys[i][0];
    let depth = 0;
    for (let j = 0; j < contours.length; j++) {
      if (i === j) continue;
      if (!contours[j].closed || polys[j].length < 3) continue;
      // Only a strictly larger contour can enclose this contour
      if (areas[j] <= areas[i] + 1e-6) continue;
      const bj = boxes[j];
      if (!bj || px < bj.xMin || px > bj.xMax || py < bj.yMin || py > bj.yMax) continue;
      if (pointInPolygon(px, py, polys[j])) {
        depth++;
      }
    }
    return depth;
  });
  return { depths, areas: signedAreas };
}

/** Nesting depths and signed areas, from the native core when it is loaded. */
function nesting(contours: GlyphContour[]): { depths: ArrayLike<number>; areas: ArrayLike<number> } {
  if (contours.length === 0) return { depths: [], areas: [] };
  return nestingDepthsNative(contours, 16) ?? nestingTS(contours);
}

/**
 * Computes nesting depth for each contour in a glyph.
 * Even depth = outer (should be CCW, area > 0); odd depth = counter (should be CW, area < 0).
 */
export function contourNestingDepths(contours: GlyphContour[]): number[] {
  return Array.from(nesting(contours).depths);
}

/** @internal TypeScript reference of contourNestingDepths(), for differential tests. */
export function contourNestingDepthsTS(contours: GlyphContour[]): number[] {
  return nestingTS(contours).depths;
}

/**
 * Corrects contour winding directions to PostScript convention
 * (even nesting depth = CCW / positive area, odd depth = CW / negative area).
 */
export function correctDirection(contours: GlyphContour[]): GlyphContour[] {
  const { depths, areas } = nesting(contours);
  return contours.map((contour, i) => {
    if (!contour.closed || contour.nodes.length < 2) return cloneContour(contour);
    const area = areas[i];
    if (Math.abs(area) < EPS) return cloneContour(contour);
    const shouldBeCCW = depths[i] % 2 === 0;
    const isCCW = area > 0;
    return shouldBeCCW === isCCW ? cloneContour(contour) : reverseContour(contour);
  });
}

/** De Casteljau split of a 2D cubic segment at parameter t in (0, 1). */
function splitCubic2D(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number,
  t: number
): {
  left: [number, number, number, number, number, number, number, number];
  right: [number, number, number, number, number, number, number, number];
} {
  const mt = 1 - t;
  const q0x = mt * p0x + t * p1x;
  const q0y = mt * p0y + t * p1y;
  const q1x = mt * p1x + t * p2x;
  const q1y = mt * p1y + t * p2y;
  const q2x = mt * p2x + t * p3x;
  const q2y = mt * p2y + t * p3y;

  const r0x = mt * q0x + t * q1x;
  const r0y = mt * q0y + t * q1y;
  const r1x = mt * q1x + t * q2x;
  const r1y = mt * q1y + t * q2y;

  const sx = mt * r0x + t * r1x;
  const sy = mt * r0y + t * r1y;

  return {
    left: [p0x, p0y, q0x, q0y, r0x, r0y, sx, sy],
    right: [sx, sy, r1x, r1y, q2x, q2y, p3x, p3y]
  };
}

/** De Casteljau split of a 2D quadratic segment at parameter t in (0, 1). */
function splitQuad2D(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  t: number
): {
  left: [number, number, number, number, number, number];
  right: [number, number, number, number, number, number];
} {
  const mt = 1 - t;
  const q0x = mt * p0x + t * p1x;
  const q0y = mt * p0y + t * p1y;
  const q1x = mt * p1x + t * p2x;
  const q1y = mt * p1y + t * p2y;
  const sx = mt * q0x + t * q1x;
  const sy = mt * q0y + t * q1y;
  return {
    left: [p0x, p0y, q0x, q0y, sx, sy],
    right: [sx, sy, q1x, q1y, p2x, p2y]
  };
}

/**
 * Splits cubic (and quadratic) segments at interior x/y extrema (t in (0.001, 0.999)).
 */
export function addExtremes(contours: GlyphContour[]): GlyphContour[] {
  return contours.map((contour) => {
    const { nodes, closed } = contour;
    const n = nodes.length;
    if (n < 2) return cloneContour(contour);

    const outNodes: GlyphNode[] = [];
    const segCount = closed ? n : n - 1;
    // Track updated in-handle for each original node index
    const incomingOverride = new Map<number, [number, number]>();

    for (let i = 0; i < segCount; i++) {
      const a = cloneNode(nodes[i]);
      const nextIdx = (i + 1) % n;
      const b = nodes[nextIdx];

      const prevIn = incomingOverride.get(i);
      if (prevIn) {
        a.inX = prevIn[0];
        a.inY = prevIn[1];
      }

      if (a.degree === 3) {
        const ts = [
          ...cubicExtrema1D(a.x, a.outX, b.inX, b.x, 0.001, 0.999),
          ...cubicExtrema1D(a.y, a.outY, b.inY, b.y, 0.001, 0.999)
        ].sort((u, v) => u - v);

        // Deduplicate roots closer than 1e-4
        const uniqueTs: number[] = [];
        for (const t of ts) {
          if (uniqueTs.length === 0 || t - uniqueTs[uniqueTs.length - 1] > 1e-4) {
            uniqueTs.push(t);
          }
        }

        if (uniqueTs.length === 0) {
          outNodes.push(a);
        } else {
          let seg: [number, number, number, number, number, number, number, number] = [
            a.x,
            a.y,
            a.outX,
            a.outY,
            b.inX,
            b.inY,
            b.x,
            b.y
          ];
          let prevT = 0;
          let currentStart = a;

          for (const t of uniqueTs) {
            const localT = (t - prevT) / (1 - prevT);
            const { left, right } = splitCubic2D(
              seg[0],
              seg[1],
              seg[2],
              seg[3],
              seg[4],
              seg[5],
              seg[6],
              seg[7],
              localT
            );
            currentStart.outX = left[2];
            currentStart.outY = left[3];
            outNodes.push(currentStart);

            currentStart = {
              x: left[6],
              y: left[7],
              inX: left[4],
              inY: left[5],
              outX: right[2],
              outY: right[3],
              degree: 3,
              smooth: true
            };
            seg = right;
            prevT = t;
          }

          currentStart.outX = seg[2];
          currentStart.outY = seg[3];
          outNodes.push(currentStart);
          incomingOverride.set(nextIdx, [seg[4], seg[5]]);
        }
      } else if (a.degree === 2) {
        const ts = [
          ...quadExtrema1D(a.x, a.outX, b.x, 0.001, 0.999),
          ...quadExtrema1D(a.y, a.outY, b.y, 0.001, 0.999)
        ].sort((u, v) => u - v);
        const uniqueTs: number[] = [];
        for (const t of ts) {
          if (uniqueTs.length === 0 || t - uniqueTs[uniqueTs.length - 1] > 1e-4) {
            uniqueTs.push(t);
          }
        }

        if (uniqueTs.length === 0) {
          outNodes.push(a);
        } else {
          let seg: [number, number, number, number, number, number] = [
            a.x,
            a.y,
            a.outX,
            a.outY,
            b.x,
            b.y
          ];
          let prevT = 0;
          let currentStart = a;

          for (const t of uniqueTs) {
            const localT = (t - prevT) / (1 - prevT);
            const { left, right } = splitQuad2D(
              seg[0],
              seg[1],
              seg[2],
              seg[3],
              seg[4],
              seg[5],
              localT
            );
            currentStart.outX = left[2];
            currentStart.outY = left[3];
            outNodes.push(currentStart);

            currentStart = {
              x: left[4],
              y: left[5],
              inX: left[2],
              inY: left[3],
              outX: right[2],
              outY: right[3],
              degree: 2,
              smooth: true
            };
            seg = right;
            prevT = t;
          }

          currentStart.outX = seg[2];
          currentStart.outY = seg[3];
          outNodes.push(currentStart);
          incomingOverride.set(nextIdx, [seg[2], seg[3]]);
        }
      } else {
        outNodes.push(a);
      }
    }

    if (!closed) {
      const last = cloneNode(nodes[n - 1]);
      const ov = incomingOverride.get(n - 1);
      if (ov) {
        last.inX = ov[0];
        last.inY = ov[1];
      }
      outNodes.push(last);
    } else if (outNodes.length > 0) {
      const ov0 = incomingOverride.get(0);
      if (ov0) {
        outNodes[0].inX = ov0[0];
        outNodes[0].inY = ov0[1];
      }
    }

    return { closed, nodes: outNodes };
  });
}

/** Rounds all node coordinates and handles to integer UPM values. */
export function roundContours(contours: GlyphContour[]): GlyphContour[] {
  return contours.map((c) => ({
    closed: c.closed,
    nodes: c.nodes.map((n) => ({
      x: cleanZero(Math.round(n.x)),
      y: cleanZero(Math.round(n.y)),
      inX: cleanZero(Math.round(n.inX)),
      inY: cleanZero(Math.round(n.inY)),
      outX: cleanZero(Math.round(n.outX)),
      outY: cleanZero(Math.round(n.outY)),
      degree: n.degree,
      ...(n.smooth !== undefined ? { smooth: n.smooth } : {})
    }))
  }));
}

/** Transforms all contour points and handles by affine matrix [a, b, c, d, e, f]. */
export function transformContours(contours: GlyphContour[], m: Matrix): GlyphContour[] {
  const [a, b, c, d, e, f] = m;
  const tx = (x: number, y: number) => a * x + c * y + e;
  const ty = (x: number, y: number) => b * x + d * y + f;
  return contours.map((contour) => ({
    closed: contour.closed,
    nodes: contour.nodes.map((n) => ({
      x: tx(n.x, n.y),
      y: ty(n.x, n.y),
      inX: tx(n.inX, n.inY),
      inY: ty(n.inX, n.inY),
      outX: tx(n.outX, n.outY),
      outY: ty(n.outX, n.outY),
      degree: n.degree,
      ...(n.smooth !== undefined ? { smooth: n.smooth } : {})
    }))
  }));
}

/** Exact curve bounding box across all contours (including cubic/quadratic extrema). */
export function contoursBounds(contours: GlyphContour[]): BoundingBox | null {
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  let hasPoint = false;

  const include = (x: number, y: number) => {
    hasPoint = true;
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  };

  for (const contour of contours) {
    const { nodes, closed } = contour;
    const n = nodes.length;
    if (n === 0) continue;

    for (let i = 0; i < n; i++) {
      include(nodes[i].x, nodes[i].y);
    }

    const segCount = closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = nodes[i];
      const b = nodes[(i + 1) % n];

      if (a.degree === 3) {
        for (const t of cubicExtrema1D(a.x, a.outX, b.inX, b.x, 0, 1)) {
          include(
            evalCubic1D(a.x, a.outX, b.inX, b.x, t),
            evalCubic1D(a.y, a.outY, b.inY, b.y, t)
          );
        }
        for (const t of cubicExtrema1D(a.y, a.outY, b.inY, b.y, 0, 1)) {
          include(
            evalCubic1D(a.x, a.outX, b.inX, b.x, t),
            evalCubic1D(a.y, a.outY, b.inY, b.y, t)
          );
        }
      } else if (a.degree === 2) {
        for (const t of quadExtrema1D(a.x, a.outX, b.x, 0, 1)) {
          include(evalQuad1D(a.x, a.outX, b.x, t), evalQuad1D(a.y, a.outY, b.y, t));
        }
        for (const t of quadExtrema1D(a.y, a.outY, b.y, 0, 1)) {
          include(evalQuad1D(a.x, a.outX, b.x, t), evalQuad1D(a.y, a.outY, b.y, t));
        }
      }
    }
  }

  return hasPoint ? { xMin, yMin, xMax, yMax } : null;
}

/** Splits the segment starting at nodeIndex at parameter t in (0, 1). */
export function splitSegment(contour: GlyphContour, nodeIndex: number, t: number): GlyphContour {
  const n = contour.nodes.length;
  if (n < 2 || nodeIndex < 0 || nodeIndex >= n) return cloneContour(contour);
  if (!contour.closed && nodeIndex === n - 1) return cloneContour(contour);
  const clampedT = Math.max(1e-6, Math.min(1 - 1e-6, t));

  const nodes = contour.nodes.map(cloneNode);
  const nextIdx = (nodeIndex + 1) % n;
  const a = nodes[nodeIndex];
  const b = nodes[nextIdx];

  let inserted: GlyphNode;
  if (a.degree === 1) {
    const mx = a.x + (b.x - a.x) * clampedT;
    const my = a.y + (b.y - a.y) * clampedT;
    inserted = {
      x: mx,
      y: my,
      inX: mx,
      inY: my,
      outX: mx,
      outY: my,
      degree: 1
    };
  } else if (a.degree === 2) {
    const { left, right } = splitQuad2D(a.x, a.y, a.outX, a.outY, b.x, b.y, clampedT);
    a.outX = left[2];
    a.outY = left[3];
    inserted = {
      x: left[4],
      y: left[5],
      inX: left[2],
      inY: left[3],
      outX: right[2],
      outY: right[3],
      degree: 2,
      smooth: true
    };
    b.inX = right[2];
    b.inY = right[3];
  } else {
    const { left, right } = splitCubic2D(
      a.x,
      a.y,
      a.outX,
      a.outY,
      b.inX,
      b.inY,
      b.x,
      b.y,
      clampedT
    );
    a.outX = left[2];
    a.outY = left[3];
    inserted = {
      x: left[6],
      y: left[7],
      inX: left[4],
      inY: left[5],
      outX: right[2],
      outY: right[3],
      degree: 3,
      smooth: true
    };
    b.inX = right[4];
    b.inY = right[5];
  }

  nodes.splice(nodeIndex + 1, 0, inserted);
  return { closed: contour.closed, nodes };
}

/**
 * Deletes the node at nodeIndex while preserving approximate curve shape
 * by merging the incoming and outgoing segments.
 */
export function deleteNode(contour: GlyphContour, nodeIndex: number): GlyphContour {
  const n = contour.nodes.length;
  if (nodeIndex < 0 || nodeIndex >= n) return cloneContour(contour);
  if (n <= 1) return { closed: contour.closed, nodes: [] };

  const nodes = contour.nodes.map(cloneNode);

  // For open contour endpoints, simply remove the endpoint
  if (!contour.closed && (nodeIndex === 0 || nodeIndex === n - 1)) {
    nodes.splice(nodeIndex, 1);
    if (nodes.length > 0) {
      nodes[0].inX = nodes[0].x;
      nodes[0].inY = nodes[0].y;
      const last = nodes[nodes.length - 1];
      last.outX = last.x;
      last.outY = last.y;
      last.degree = 1;
    }
    return { closed: false, nodes };
  }

  const prevIdx = (nodeIndex - 1 + n) % n;
  const nextIdx = (nodeIndex + 1) % n;
  const prev = nodes[prevIdx];
  const curr = nodes[nodeIndex];
  const next = nodes[nextIdx];

  if (prev.degree === 1 && curr.degree === 1) {
    prev.outX = prev.x;
    prev.outY = prev.y;
    prev.degree = 1;
    next.inX = next.x;
    next.inY = next.y;
  } else {
    // Convert both segments to cubic handles, then apply inverse de Casteljau scaling
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const t = d1 + d2 > EPS ? Math.max(0.1, Math.min(0.9, d1 / (d1 + d2))) : 0.5;

    let p1x: number;
    let p1y: number;
    if (prev.degree === 1) {
      p1x = prev.x + (curr.x - prev.x) / 3;
      p1y = prev.y + (curr.y - prev.y) / 3;
    } else if (prev.degree === 2) {
      p1x = prev.x + (2 / 3) * (prev.outX - prev.x);
      p1y = prev.y + (2 / 3) * (prev.outY - prev.y);
    } else {
      p1x = prev.outX;
      p1y = prev.outY;
    }

    let p2x: number;
    let p2y: number;
    if (curr.degree === 1) {
      p2x = next.x + (curr.x - next.x) / 3;
      p2y = next.y + (curr.y - next.y) / 3;
    } else if (curr.degree === 2) {
      p2x = next.x + (2 / 3) * (curr.outX - next.x);
      p2y = next.y + (2 / 3) * (curr.outY - next.y);
    } else {
      p2x = next.inX;
      p2y = next.inY;
    }

    prev.outX = prev.x + (p1x - prev.x) / t;
    prev.outY = prev.y + (p1y - prev.y) / t;
    prev.degree = 3;
    next.inX = next.x + (p2x - next.x) / (1 - t);
    next.inY = next.y + (p2y - next.y) / (1 - t);
  }

  nodes.splice(nodeIndex, 1);
  return { closed: contour.closed, nodes };
}

/** Rotates a contour's node array so that nodeIndex becomes index 0. */
export function setStartNode(contour: GlyphContour, nodeIndex: number): GlyphContour {
  const n = contour.nodes.length;
  if (n <= 1) return cloneContour(contour);
  const idx = ((nodeIndex % n) + n) % n;
  const rotated = [...contour.nodes.slice(idx), ...contour.nodes.slice(0, idx)].map(cloneNode);
  return { closed: contour.closed, nodes: rotated };
}
