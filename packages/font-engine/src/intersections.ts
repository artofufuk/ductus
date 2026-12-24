import type { GlyphContour } from "@ductus/shared";
import { MAX_INTERSECTIONS, selfIntersections as selfIntersectionsNative } from "@ductus/native-core";
import { flattenContour } from "./outline/index.js";

export interface ContourSelfIntersection {
  /** Index of the contour that crosses itself. */
  contourIndex: number;
  /** Node whose outgoing segment holds the first crossing edge. */
  nodeA: number;
  /** Node whose outgoing segment holds the second crossing edge (>= nodeA). */
  nodeB: number;
  /** Approximate crossing point. */
  x: number;
  y: number;
}

export interface SelfIntersectionReport {
  intersections: ContourSelfIntersection[];
  /** True when more node pairs crossed than `limit` allowed to report. */
  truncated: boolean;
}

/** Default flattening density, in polyline points per curve segment. */
export const INTERSECTION_STEPS = 16;

const MAX_COORDINATE = 1e7;

/** Every value finite and within the native core's DT_MAX_COORDINATE. */
function hasValidCoordinates(contour: GlyphContour): boolean {
  for (const n of contour.nodes) {
    for (const v of [n.x, n.y, n.inX, n.inY, n.outX, n.outY, n.degree]) {
      if (!Number.isFinite(v) || Math.abs(v) > MAX_COORDINATE) return false;
    }
  }
  return true;
}

interface Hit {
  contour: number;
  nodeA: number;
  nodeB: number;
  segA: number;
  segB: number;
  x: number;
  y: number;
}

function keyLess(a: Hit, b: Hit): boolean {
  if (a.contour !== b.contour) return a.contour < b.contour;
  if (a.nodeA !== b.nodeA) return a.nodeA < b.nodeA;
  return a.nodeB < b.nodeB;
}

function segLess(a: Hit, b: Hit): boolean {
  return a.segA !== b.segA ? a.segA < b.segA : a.segB < b.segB;
}

/** True when points start .. start + count - 1 (mod m) are monotone in x or in y. */
function monotoneChain(xy: number[], m: number, start: number, count: number): boolean {
  let xUp = true;
  let xDown = true;
  let yUp = true;
  let yDown = true;
  let prev = start % m;
  for (let t = 1; t < count; t++) {
    const at = (start + t) % m;
    const dx = xy[at * 2] - xy[prev * 2];
    const dy = xy[at * 2 + 1] - xy[prev * 2 + 1];
    if (dx < 0) xUp = false;
    if (dx > 0) xDown = false;
    if (dy < 0) yUp = false;
    if (dy > 0) yDown = false;
    if (!(xUp || xDown || yUp || yDown)) return false;
    prev = at;
  }
  return true;
}

/** Proper crossings between edges of node segment i and node segment j (i <= j). */
function testSegments(
  xy: number[],
  m: number,
  firstEdge: number[],
  contour: number,
  i: number,
  j: number,
  offer: (hit: Hit) => void
): void {
  for (let k = firstEdge[i]; k < firstEdge[i + 1]; k++) {
    const k1 = k + 1 === m ? 0 : k + 1;
    const ax = xy[k * 2];
    const ay = xy[k * 2 + 1];
    const bx = xy[k1 * 2];
    const by = xy[k1 * 2 + 1];
    const abLo = ay < by ? ay : by;
    const abHi = ay < by ? by : ay;
    const abxLo = ax < bx ? ax : bx;
    const abxHi = ax < bx ? bx : ax;
    for (let l = i === j ? k + 1 : firstEdge[j]; l < firstEdge[j + 1]; l++) {
      if (l - k === 1 || (k === 0 && l === m - 1)) continue;
      const l1 = l + 1 === m ? 0 : l + 1;
      const cx = xy[l * 2];
      const cy = xy[l * 2 + 1];
      const dx = xy[l1 * 2];
      const dy = xy[l1 * 2 + 1];
      const cdLo = cy < dy ? cy : dy;
      const cdHi = cy < dy ? dy : cy;
      if (abHi < cdLo || cdHi < abLo) continue;
      const cdxLo = cx < dx ? cx : dx;
      const cdxHi = cx < dx ? dx : cx;
      if (abxHi < cdxLo || cdxHi < abxLo) continue;
      const o1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const o2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
      const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
      const o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
      const crossAB = (o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0);
      const crossCD = (o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0);
      if (!crossAB || !crossCD) continue;
      const tAB = o3 / (o3 - o4);
      offer({ contour, nodeA: i, nodeB: j, segA: k, segB: l, x: ax + (bx - ax) * tAB, y: ay + (by - ay) * tAB });
    }
  }
}

/**
 * TypeScript reference of the native dt_self_intersections(): proper crossings
 * between non-adjacent edges of each closed contour's polyline (contours with
 * NaN, infinite or out-of-range values are skipped), one record per node pair
 * (the crossing of its first pair of edges), smallest (contour, nodeA, nodeB)
 * first. Node segments are compared only where their polyline is not monotone
 * (a monotone chain cannot cross itself) or, for non-neighbours, where their
 * bounding boxes overlap. Kept in step with packages/native-core/cpp/src/geometry.cpp.
 */
export function findSelfIntersectionsTS(
  contours: GlyphContour[],
  steps = INTERSECTION_STEPS,
  limit = MAX_INTERSECTIONS
): SelfIntersectionReport {
  const byKey = new Map<string, Hit>();
  const offer = (hit: Hit) => {
    const key = `${hit.contour}:${hit.nodeA}:${hit.nodeB}`;
    const prev = byKey.get(key);
    if (!prev || segLess(hit, prev)) byKey.set(key, hit);
  };

  for (let c = 0; c < contours.length; c++) {
    const contour = contours[c];
    const n = contour.nodes.length;
    if (!contour.closed || n < 2 || !hasValidCoordinates(contour)) continue;
    const pts = flattenContour(contour, steps);
    const m = pts.length;
    if (m < 3) continue;
    const xy: number[] = new Array(m * 2);
    for (let k = 0; k < m; k++) {
      xy[k * 2] = pts[k][0];
      xy[k * 2 + 1] = pts[k][1];
    }

    // Node i owns edges firstEdge[i] .. firstEdge[i + 1] - 1 (edge k joins
    // point k to point k + 1 mod m): one for a line, `steps` for a curve.
    const firstEdge: number[] = new Array(n + 1);
    let edge = 0;
    for (let i = 0; i < n; i++) {
      firstEdge[i] = edge;
      const degree = contour.nodes[i].degree;
      edge += degree === 3 || degree === 2 ? steps : 1;
    }
    firstEdge[n] = edge;

    const box: number[] = new Array(n * 4);
    for (let i = 0; i < n; i++) {
      const from = firstEdge[i];
      let x0 = xy[from * 2];
      let y0 = xy[from * 2 + 1];
      let x1 = x0;
      let y1 = y0;
      for (let p = from + 1; p <= firstEdge[i + 1]; p++) {
        const at = p === m ? 0 : p;
        const x = xy[at * 2];
        const y = xy[at * 2 + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      box[i * 4] = x0;
      box[i * 4 + 1] = y0;
      box[i * 4 + 2] = x1;
      box[i * 4 + 3] = y1;
    }

    for (let i = 0; i < n; i++) {
      const len = firstEdge[i + 1] - firstEdge[i];
      if (len >= 3 && !monotoneChain(xy, m, firstEdge[i], len + 1)) {
        testSegments(xy, m, firstEdge, c, i, i, offer);
      }
    }
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      if (n === 2 && i === 1) break;
      const len = firstEdge[i + 1] - firstEdge[i] + firstEdge[j + 1] - firstEdge[j];
      if (monotoneChain(xy, m, firstEdge[i], len + 1)) continue;
      testSegments(xy, m, firstEdge, c, Math.min(i, j), Math.max(i, j), offer);
    }

    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => {
      const ma = box[a * 4];
      const mb = box[b * 4];
      return ma !== mb ? (ma < mb ? -1 : 1) : a - b;
    });
    let active: number[] = [];
    for (const s of order) {
      active = active.filter((a) => !(box[a * 4 + 2] < box[s * 4]));
      for (const t of active) {
        const i = Math.min(s, t);
        const j = Math.max(s, t);
        if (j - i === 1 || (i === 0 && j === n - 1)) continue;
        if (box[i * 4 + 3] < box[j * 4 + 1] || box[j * 4 + 3] < box[i * 4 + 1]) continue;
        testSegments(xy, m, firstEdge, c, i, j, offer);
      }
      active.push(s);
    }
  }

  const cap = Math.max(0, Math.min(MAX_INTERSECTIONS, Math.floor(limit)));
  const all = [...byKey.values()].sort((a, b) => (keyLess(a, b) ? -1 : keyLess(b, a) ? 1 : 0));
  return {
    intersections: all.slice(0, cap).map((h) => ({
      contourIndex: h.contour,
      nodeA: h.nodeA,
      nodeB: h.nodeB,
      x: h.x,
      y: h.y,
    })),
    truncated: all.length > cap,
  };
}

/**
 * Finds the places where closed contours cross themselves (twisted or looped
 * outlines). Overlaps between different contours are not reported. Runs in the
 * native core when it is loaded and falls back to the identical TypeScript
 * implementation otherwise.
 */
export function findSelfIntersections(
  contours: GlyphContour[],
  steps = INTERSECTION_STEPS,
  limit = MAX_INTERSECTIONS
): SelfIntersectionReport {
  const native = selfIntersectionsNative(contours, steps, limit);
  if (native) {
    return {
      intersections: native.hits.map((h) => ({ ...h })),
      truncated: native.truncated,
    };
  }
  return findSelfIntersectionsTS(contours, steps, limit);
}
