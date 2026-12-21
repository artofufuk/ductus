import type { GlyphContour, GlyphNode } from "@ductus/shared";

interface Pt {
  x: number;
  y: number;
}

const MAX_SPLINE_PIECES = 64;

/**
 * Number of equal-parameter quadratic pieces needed for a cubic.
 *
 * The maximum error of one midpoint-matched quadratic is
 * |P3 - 3*P2 + 3*P1 - P0| / (12 * sqrt(3)), and splitting into n equal
 * parameter pieces divides the third difference by n^3. The result is the
 * smallest n (capped at 64) with error / n^3 <= tol, compared on squares
 * (432 = (12 * sqrt(3))^2) so that no root is taken. The native core
 * (packages/native-core/cpp/src/truetype.cpp) evaluates the same expression.
 */
function splinePieceCount(p0: Pt, p1: Pt, p2: Pt, p3: Pt, tol: number): number {
  const ex = p3.x - 3 * p2.x + 3 * p1.x - p0.x;
  const ey = p3.y - 3 * p2.y + 3 * p1.y - p0.y;
  const e2 = ex * ex + ey * ey;
  const limit = 432 * tol * tol;
  let n = 1;
  while (n < MAX_SPLINE_PIECES) {
    const n3 = n * n * n;
    if (e2 <= limit * n3 * n3) break;
    n++;
  }
  return n;
}

/**
 * Evaluate a cubic Bezier at parameter t in [0, 1].
 */
function evalCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

/**
 * Extract the sub-cubic on parameter interval [t0, t1] using de Casteljau subdivision.
 */
function subCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t0: number, t1: number): [Pt, Pt, Pt, Pt] {
  // First split at t1 to get [0, t1]
  const lerp = (a: Pt, b: Pt, t: number): Pt => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });

  const a0 = p0;
  const a1 = lerp(p0, p1, t1);
  const b1 = lerp(p1, p2, t1);
  const c1 = lerp(p2, p3, t1);
  const a2 = lerp(a1, b1, t1);
  const b2 = lerp(b1, c1, t1);
  const a3 = lerp(a2, b2, t1);

  if (t0 === 0) {
    return [a0, a1, a2, a3];
  }

  // Now split [0, t1] at u = t0 / t1 to get [u, 1]
  const u = t0 / t1;
  const d0 = lerp(a0, a1, u);
  const d1 = lerp(a1, a2, u);
  const d2 = lerp(a2, a3, u);
  const e0 = lerp(d0, d1, u);
  const e1 = lerp(d1, d2, u);
  const f0 = lerp(e0, e1, u);

  return [f0, e1, d2, a3];
}

/**
 * Split a cubic Bezier segment into n quadratic Bezier off-curve control points
 * whose implied midpoints form a C1-continuous TrueType spline within `tolerance`.
 */
export function approximateCubicWithQuadratics(
  p0: Pt,
  p1: Pt,
  p2: Pt,
  p3: Pt,
  tolerance: number,
  pieces?: number
): Pt[] {
  const n = pieces ?? splinePieceCount(p0, p1, p2, p3, Math.max(tolerance, 1e-4));

  const offCurves: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = i / n;
    const t1 = (i + 1) / n;
    const [sp0, sp1, sp2, sp3] = subCubic(p0, p1, p2, p3, t0, t1);
    offCurves.push({
      x: 0.75 * (sp1.x + sp2.x) - 0.25 * (sp0.x + sp3.x),
      y: 0.75 * (sp1.y + sp2.y) - 0.25 * (sp0.y + sp3.y),
    });
  }

  return offCurves;
}

/**
 * Convert all degree 3 (cubic) segments in a contour into chains of degree 2 (quadratic)
 * segments with maximum deviation <= tolerance.
 * Pure and immutable: returns a new GlyphContour without mutating input.
 */
export function cubicToQuadratic(contour: GlyphContour, tolerance: number): GlyphContour {
  return cubicToQuadraticWithPieces(contour, tolerance, null);
}

/**
 * Converts the same contour in several masters to quadratics with the same
 * structure: every cubic segment is split into the number of pieces its
 * worst master needs, so that each master stays within `tolerance` and the
 * results can be interpolated point by point (as fontTools cu2qu does for
 * variable fonts). The contours must have the same node count, the same
 * segment degrees and the same `closed` flag.
 */
export function cubicToQuadraticCompatible(contours: GlyphContour[], tolerance: number): GlyphContour[] {
  if (contours.length === 0) return [];
  const first = contours[0];
  const count = first.nodes.length;
  const segCount = first.closed ? count : count - 1;
  const pieces: number[] = [];
  for (let i = 0; i < segCount; i++) {
    let n = 1;
    if (first.nodes[i].degree === 3) {
      for (const c of contours) {
        const curr = c.nodes[i];
        const next = c.nodes[(i + 1) % count];
        n = Math.max(
          n,
          splinePieceCount(
            { x: curr.x, y: curr.y },
            { x: curr.outX, y: curr.outY },
            { x: next.inX, y: next.inY },
            { x: next.x, y: next.y },
            Math.max(tolerance, 1e-4)
          )
        );
      }
    }
    pieces.push(n);
  }
  return contours.map((c) => cubicToQuadraticWithPieces(c, tolerance, pieces));
}

function cubicToQuadraticWithPieces(contour: GlyphContour, tolerance: number, pieces: number[] | null): GlyphContour {
  const src = contour.nodes;
  const count = src.length;
  if (count === 0) {
    return { closed: contour.closed, nodes: [] };
  }
  if (count === 1) {
    return { closed: contour.closed, nodes: [{ ...src[0] }] };
  }

  const segCount = contour.closed ? count : count - 1;
  const outNodes: GlyphNode[] = [];

  for (let i = 0; i < segCount; i++) {
    const curr = src[i];
    const next = src[(i + 1) % count];

    if (curr.degree === 3) {
      const p0: Pt = { x: curr.x, y: curr.y };
      const p1: Pt = { x: curr.outX, y: curr.outY };
      const p2: Pt = { x: next.inX, y: next.inY };
      const p3: Pt = { x: next.x, y: next.y };

      const offCurves = approximateCubicWithQuadratics(p0, p1, p2, p3, tolerance, pieces?.[i]);
      const n = offCurves.length;

      // Start node of this cubic segment becomes degree 2 with out = offCurves[0]
      outNodes.push({
        x: curr.x,
        y: curr.y,
        inX: curr.inX,
        inY: curr.inY,
        outX: offCurves[0].x,
        outY: offCurves[0].y,
        degree: 2,
        smooth: curr.smooth,
      });

      // Interior implied on-curve midpoints between consecutive off-curve controls
      for (let k = 1; k < n; k++) {
        const prevQ = offCurves[k - 1];
        const nextQ = offCurves[k];
        const midX = 0.5 * (prevQ.x + nextQ.x);
        const midY = 0.5 * (prevQ.y + nextQ.y);
        outNodes.push({
          x: midX,
          y: midY,
          inX: prevQ.x,
          inY: prevQ.y,
          outX: nextQ.x,
          outY: nextQ.y,
          degree: 2,
          smooth: true,
        });
      }
    } else if (curr.degree === 2) {
      outNodes.push({
        x: curr.x,
        y: curr.y,
        inX: curr.inX,
        inY: curr.inY,
        outX: curr.outX,
        outY: curr.outY,
        degree: 2,
        smooth: curr.smooth,
      });
    } else {
      outNodes.push({
        x: curr.x,
        y: curr.y,
        inX: curr.inX,
        inY: curr.inY,
        outX: curr.x,
        outY: curr.y,
        degree: 1,
        smooth: curr.smooth,
      });
    }
  }

  // For open contours, append the final endpoint node
  if (!contour.closed) {
    const last = src[count - 1];
    outNodes.push({
      x: last.x,
      y: last.y,
      inX: last.inX,
      inY: last.inY,
      outX: last.x,
      outY: last.y,
      degree: 1,
      smooth: last.smooth,
    });
  }

  // Synchronize every node's inX/inY with the incoming segment's control point
  const outCount = outNodes.length;
  const syncSegs = contour.closed ? outCount : outCount - 1;
  for (let i = 0; i < syncSegs; i++) {
    const curr = outNodes[i];
    const next = outNodes[(i + 1) % outCount];
    if (curr.degree === 2) {
      next.inX = curr.outX;
      next.inY = curr.outY;
    } else {
      next.inX = next.x;
      next.inY = next.y;
    }
  }

  return {
    closed: contour.closed,
    nodes: outNodes,
  };
}

export interface TTPoint {
  x: number;
  y: number;
  onCurve: boolean;
}

/**
 * Convert a PostScript-direction GlyphContour into a TrueType-direction point ring
 * (outer CW, counters CCW) with implied on-curve midpoints omitted and integer coordinates.
 */
export function contourToTrueTypePoints(contour: GlyphContour, tolerance: number): TTPoint[] {
  if (!contour.closed || contour.nodes.length < 2) {
    return [];
  }

  const quad = cubicToQuadratic(contour, tolerance);
  const nodes = quad.nodes;
  const n = nodes.length;
  if (n < 2) return [];

  const ring: TTPoint[] = [];

  for (let i = 0; i < n; i++) {
    const prev = nodes[(i - 1 + n) % n];
    const curr = nodes[i];

    // Check if curr is an implied on-curve midpoint between two quadratic off-curve controls
    let isImpliedMidpoint = false;
    if (prev.degree === 2 && curr.degree === 2) {
      const midX = 0.5 * (prev.outX + curr.outX);
      const midY = 0.5 * (prev.outY + curr.outY);
      if (Math.abs(curr.x - midX) <= 1e-3 && Math.abs(curr.y - midY) <= 1e-3) {
        isImpliedMidpoint = true;
      }
    }

    if (!isImpliedMidpoint) {
      ring.push({ x: Math.round(curr.x), y: Math.round(curr.y), onCurve: true });
    }

    if (curr.degree === 2) {
      ring.push({ x: Math.round(curr.outX), y: Math.round(curr.outY), onCurve: false });
    }
  }

  if (ring.length < 2) return [];

  // Reverse direction from PostScript (outer CCW, counters CW) to TrueType (outer CW, counters CCW).
  // Reversing the cyclic point ring reverses the contour direction while keeping off-curve controls intact.
  const reversed: TTPoint[] = [ring[0]];
  for (let i = ring.length - 1; i >= 1; i--) {
    reversed.push(ring[i]);
  }

  // Collapse consecutive identical on-curve points (zero-length line segments)
  const cleaned: TTPoint[] = [];
  for (let i = 0; i < reversed.length; i++) {
    const pt = reversed[i];
    const prev = cleaned.length > 0 ? cleaned[cleaned.length - 1] : null;
    if (prev && prev.onCurve && pt.onCurve && prev.x === pt.x && prev.y === pt.y) {
      continue;
    }
    cleaned.push(pt);
  }
  if (
    cleaned.length > 1 &&
    cleaned[0].onCurve &&
    cleaned[cleaned.length - 1].onCurve &&
    cleaned[0].x === cleaned[cleaned.length - 1].x &&
    cleaned[0].y === cleaned[cleaned.length - 1].y
  ) {
    cleaned.pop();
  }

  return cleaned.length >= 2 ? cleaned : [];
}

// Re-export evalCubic for internal testing/verification if needed
export { evalCubic };
