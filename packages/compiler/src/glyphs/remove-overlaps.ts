/**
 * Exact cubic-Bezier nonzero-winding overlap removal.
 *
 * Contours are grouped by paint (`fill`, `gradient`, `blend`) so different
 * color layers are never merged. Non-overlapping glyphs (including glyphs with
 * opposite-winding counters) take a fast path that returns their original
 * contours unchanged.
 */
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { paintKey } from "../gradient.js";

interface BBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

interface Cubic {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  isLine: boolean;
  bbox: BBox;
}

const EPS_T = 1e-7;
const EPS_PT = 1e-4;
const EPS_COINC = 1e-3;
const EPS_ZERO = 1e-5;
/** How far from the node that two neighboring segments share a hit still counts as that node. */
const EPS_JOIN = 1e-2;
const RAY_COS = 0.999999992379;
const RAY_SIN = 0.000123456789;

function pointOnCubic(c: Cubic, t: number): [number, number] {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const d = 3 * mt * t2;
  const e = t2 * t;
  return [a * c.x0 + b * c.x1 + d * c.x2 + e * c.x3, a * c.y0 + b * c.y1 + d * c.y2 + e * c.y3];
}

function derivOnCubic(c: Cubic, t: number): [number, number] {
  const mt = 1 - t;
  return [
    3 * (mt * mt * (c.x1 - c.x0) + 2 * mt * t * (c.x2 - c.x1) + t * t * (c.x3 - c.x2)),
    3 * (mt * mt * (c.y1 - c.y0) + 2 * mt * t * (c.y2 - c.y1) + t * t * (c.y3 - c.y2)),
  ];
}

function secondDerivAt0(c: Cubic): [number, number] {
  return [6 * (c.x2 - 2 * c.x1 + c.x0), 6 * (c.y2 - 2 * c.y1 + c.y0)];
}

function cubicDerivRoots1D(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = 3 * (-p0 + 3 * p1 - 3 * p2 + p3);
  const b = 6 * (p0 - 2 * p1 + p2);
  const c = 3 * (p1 - p0);
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) < 1e-12) return [];
    const t = -c / b;
    return t > 0 && t < 1 ? [t] : [];
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return [];
  const s = Math.sqrt(disc);
  const out: number[] = [];
  const t1 = (-b - s) / (2 * a);
  const t2 = (-b + s) / (2 * a);
  if (t1 > 0 && t1 < 1) out.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-10) out.push(t2);
  return out;
}

function eval1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function computeBBox(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, isLine: boolean): BBox {
  let xMin = Math.min(x0, x3);
  let xMax = Math.max(x0, x3);
  let yMin = Math.min(y0, y3);
  let yMax = Math.max(y0, y3);
  if (!isLine) {
    for (const t of cubicDerivRoots1D(x0, x1, x2, x3)) {
      const x = eval1D(x0, x1, x2, x3, t);
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
    }
    for (const t of cubicDerivRoots1D(y0, y1, y2, y3)) {
      const y = eval1D(y0, y1, y2, y3, t);
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  return { xMin, yMin, xMax, yMax };
}

function makeCubic(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, isLine: boolean): Cubic {
  return {
    x0,
    y0,
    x1: isLine ? x0 + (x3 - x0) / 3 : x1,
    y1: isLine ? y0 + (y3 - y0) / 3 : y1,
    x2: isLine ? x0 + ((x3 - x0) * 2) / 3 : x2,
    y2: isLine ? y0 + ((y3 - y0) * 2) / 3 : y2,
    x3,
    y3,
    isLine,
    bbox: computeBBox(x0, y0, x1, y1, x2, y2, x3, y3, isLine),
  };
}

function splitCubic(c: Cubic, t: number): [Cubic, Cubic] {
  const mt = 1 - t;
  const x01 = mt * c.x0 + t * c.x1;
  const y01 = mt * c.y0 + t * c.y1;
  const x12 = mt * c.x1 + t * c.x2;
  const y12 = mt * c.y1 + t * c.y2;
  const x23 = mt * c.x2 + t * c.x3;
  const y23 = mt * c.y2 + t * c.y3;
  const x012 = mt * x01 + t * x12;
  const y012 = mt * y01 + t * y12;
  const x123 = mt * x12 + t * x23;
  const y123 = mt * y12 + t * y23;
  const x0123 = mt * x012 + t * x123;
  const y0123 = mt * y012 + t * y123;
  return [
    makeCubic(c.x0, c.y0, x01, y01, x012, y012, x0123, y0123, c.isLine),
    makeCubic(x0123, y0123, x123, y123, x23, y23, c.x3, c.y3, c.isLine),
  ];
}

function sliceCubic(c: Cubic, t0: number, t1: number): Cubic {
  if (t0 <= 0 && t1 >= 1) return c;
  const [, right] = t0 > 0 ? splitCubic(c, t0) : [c, c];
  if (t1 >= 1) return right;
  const localT1 = (t1 - t0) / (1 - t0);
  return splitCubic(right, localT1)[0];
}

function reverseCubic(c: Cubic): Cubic {
  return {
    x0: c.x3,
    y0: c.y3,
    x1: c.x2,
    y1: c.y2,
    x2: c.x1,
    y2: c.y1,
    x3: c.x0,
    y3: c.y0,
    isLine: c.isLine,
    bbox: c.bbox,
  };
}

function bboxOverlaps(a: BBox, b: BBox, pad = 1e-5): boolean {
  return a.xMax + pad >= b.xMin && b.xMax + pad >= a.xMin && a.yMax + pad >= b.yMin && b.yMax + pad >= a.yMin;
}

function mergeBBox(a: BBox, b: BBox): BBox {
  return {
    xMin: Math.min(a.xMin, b.xMin),
    yMin: Math.min(a.yMin, b.yMin),
    xMax: Math.max(a.xMax, b.xMax),
    yMax: Math.max(a.yMax, b.yMax),
  };
}

function isCollinearLine(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): boolean {
  const dx = x3 - x0;
  const dy = y3 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return Math.hypot(x1 - x0, y1 - y0) < 1e-6 && Math.hypot(x2 - x0, y2 - y0) < 1e-6;
  const d1 = Math.abs((x1 - x0) * dy - (y1 - y0) * dx) / len;
  const d2 = Math.abs((x2 - x0) * dy - (y2 - y0) * dx) / len;
  if (d1 > 1e-7 || d2 > 1e-7) return false;
  const s1 = ((x1 - x0) * dx + (y1 - y0) * dy) / (len * len);
  const s2 = ((x2 - x0) * dx + (y2 - y0) * dy) / (len * len);
  return s1 >= -1e-7 && s1 <= 1 + 1e-7 && s2 >= -1e-7 && s2 <= 1 + 1e-7;
}

function contourToCubics(contour: GlyphContour): Cubic[] {
  const { nodes } = contour;
  const n = nodes.length;
  const out: Cubic[] = [];
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    const deg = a.degree === 3 ? 3 : a.degree === 2 ? 2 : 1;
    let x1: number;
    let y1: number;
    let x2: number;
    let y2: number;
    let isLine = false;
    if (deg === 1) {
      isLine = true;
      x1 = a.x;
      y1 = a.y;
      x2 = b.x;
      y2 = b.y;
    } else if (deg === 2) {
      x1 = a.x + (2 / 3) * (a.outX - a.x);
      y1 = a.y + (2 / 3) * (a.outY - a.y);
      x2 = b.x + (2 / 3) * (a.outX - b.x);
      y2 = b.y + (2 / 3) * (a.outY - b.y);
      isLine = isCollinearLine(a.x, a.y, x1, y1, x2, y2, b.x, b.y);
    } else {
      x1 = a.outX;
      y1 = a.outY;
      x2 = b.inX;
      y2 = b.inY;
      isLine = isCollinearLine(a.x, a.y, x1, y1, x2, y2, b.x, b.y);
    }
    const seg = makeCubic(a.x, a.y, x1, y1, x2, y2, b.x, b.y, isLine);
    if (segUpperLength(seg) > EPS_ZERO) out.push(seg);
  }
  return out;
}

function segUpperLength(c: Cubic): number {
  if (c.isLine) return Math.hypot(c.x3 - c.x0, c.y3 - c.y0);
  return Math.hypot(c.x1 - c.x0, c.y1 - c.y0) + Math.hypot(c.x2 - c.x1, c.y2 - c.y1) + Math.hypot(c.x3 - c.x2, c.y3 - c.y2);
}

/** Exact real roots of a*t^3 + b*t^2 + c*t + d = 0 in [0, 1]. */
function solveCubicRoots(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 3 * (p0 - 2 * p1 + p2);
  const c = 3 * (p1 - p0);
  const d = p0;
  const roots: number[] = [];
  const push = (t: number) => {
    if (t >= -1e-9 && t <= 1 + 1e-9) {
      const clamped = Math.max(0, Math.min(1, t));
      if (!roots.some((r) => Math.abs(r - clamped) < 1e-9)) roots.push(clamped);
    }
  };

  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) < 1e-12) {
      if (Math.abs(c) > 1e-12) push(-d / c);
    } else {
      const disc = c * c - 4 * b * d;
      if (disc >= -1e-12) {
        const s = Math.sqrt(Math.max(0, disc));
        push((-c - s) / (2 * b));
        push((-c + s) / (2 * b));
      }
    }
  } else {
    const invA = 1 / a;
    const B = b * invA;
    const C = c * invA;
    const D = d * invA;
    const p = C - (B * B) / 3;
    const q = (2 * B * B * B) / 27 - (B * C) / 3 + D;
    const disc = (q * q) / 4 + (p * p * p) / 27;
    const shift = -B / 3;
    if (disc > 1e-12) {
      const s = Math.sqrt(disc);
      push(Math.cbrt(-q / 2 + s) + Math.cbrt(-q / 2 - s) + shift);
    } else if (disc < -1e-12) {
      const r = Math.sqrt((-p * p * p) / 27);
      const phi = Math.acos(Math.max(-1, Math.min(1, -q / (2 * r))));
      const m = 2 * Math.cbrt(r);
      push(m * Math.cos(phi / 3) + shift);
      push(m * Math.cos((phi + 2 * Math.PI) / 3) + shift);
      push(m * Math.cos((phi + 4 * Math.PI) / 3) + shift);
    } else {
      const u = Math.cbrt(-q / 2);
      push(2 * u + shift);
      push(-u + shift);
    }
  }

  // Refine each root with a few Newton steps to hit machine precision.
  for (let i = 0; i < roots.length; i++) {
    let t = roots[i];
    for (let iter = 0; iter < 5; iter++) {
      const f = eval1D(p0, p1, p2, p3, t);
      const mt = 1 - t;
      const df = 3 * (mt * mt * (p1 - p0) + 2 * mt * t * (p2 - p1) + t * t * (p3 - p2));
      if (Math.abs(df) < 1e-14) break;
      const next = Math.max(0, Math.min(1, t - f / df));
      if (Math.abs(next - t) < 1e-13) break;
      t = next;
    }
    roots[i] = t;
  }
  return roots.sort((x, y) => x - y);
}

/** Single-cubic loop self-intersection parameters `[t1, t2]` if present. */
function cubicSelfIntersection(c: Cubic): [number, number] | null {
  if (c.isLine) return null;
  const ax = -c.x0 + 3 * c.x1 - 3 * c.x2 + c.x3;
  const ay = -c.y0 + 3 * c.y1 - 3 * c.y2 + c.y3;
  const bx = 3 * (c.x0 - 2 * c.x1 + c.x2);
  const by = 3 * (c.y0 - 2 * c.y1 + c.y2);
  const cx = 3 * (c.x1 - c.x0);
  const cy = 3 * (c.y1 - c.y0);
  const denom = bx * ay - by * ax;
  if (Math.abs(denom) < 1e-10) return null;
  const s = -(cx * ay - cy * ax) / denom; // s = t1 + t2
  const p = (s * bx + cx) * (Math.abs(ax) >= Math.abs(ay) ? 1 : 0) + (s * by + cy) * (Math.abs(ax) >= Math.abs(ay) ? 0 : 1);
  const aLead = Math.abs(ax) >= Math.abs(ay) ? ax : ay;
  if (Math.abs(aLead) < 1e-10) return null;
  const prod = s * s + p / aLead; // t1 * t2
  const disc = s * s - 4 * prod;
  if (disc <= 1e-10) return null;
  const sq = Math.sqrt(disc);
  const t1 = (s - sq) / 2;
  const t2 = (s + sq) / 2;
  if (t1 > EPS_T && t2 < 1 - EPS_T && t2 - t1 > EPS_T) {
    const [x1, y1] = pointOnCubic(c, t1);
    const [x2, y2] = pointOnCubic(c, t2);
    if (Math.hypot(x1 - x2, y1 - y2) < 1e-3) return [t1, t2];
  }
  return null;
}

/** Projects a point onto a line segment, returning parameter s and perpendicular distance. */
function projectPointOnLine(px: number, py: number, l: Cubic): { s: number; dist: number } {
  const dx = l.x3 - l.x0;
  const dy = l.y3 - l.y0;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return { s: 0, dist: Math.hypot(px - l.x0, py - l.y0) };
  const s = ((px - l.x0) * dx + (py - l.y0) * dy) / len2;
  const qx = l.x0 + s * dx;
  const qy = l.y0 + s * dy;
  return { s, dist: Math.hypot(px - qx, py - qy) };
}

function lineLineIntersections(a: Cubic, b: Cubic): [number, number][] {
  const dx1 = a.x3 - a.x0;
  const dy1 = a.y3 - a.y0;
  const dx2 = b.x3 - b.x0;
  const dy2 = b.y3 - b.y0;
  const len1 = Math.hypot(dx1, dy1);
  const len2 = Math.hypot(dx2, dy2);
  if (len1 < 1e-9 || len2 < 1e-9) return [];
  const cross = dx1 * dy2 - dy1 * dx2;
  const out: [number, number][] = [];
  if (Math.abs(cross) <= 1e-8 * len1 * len2) {
    // Collinear overlap: project each segment's endpoints onto the other.
    const d0 = projectPointOnLine(b.x0, b.y0, a);
    const d1 = projectPointOnLine(b.x3, b.y3, a);
    if (d0.dist <= EPS_PT && d1.dist <= EPS_PT) {
      if (d0.s >= -1e-6 && d0.s <= 1 + 1e-6) out.push([Math.max(0, Math.min(1, d0.s)), 0]);
      if (d1.s >= -1e-6 && d1.s <= 1 + 1e-6) out.push([Math.max(0, Math.min(1, d1.s)), 1]);
      const e0 = projectPointOnLine(a.x0, a.y0, b);
      const e1 = projectPointOnLine(a.x3, a.y3, b);
      if (e0.s >= -1e-6 && e0.s <= 1 + 1e-6) out.push([0, Math.max(0, Math.min(1, e0.s))]);
      if (e1.s >= -1e-6 && e1.s <= 1 + 1e-6) out.push([1, Math.max(0, Math.min(1, e1.s))]);
    }
    return out;
  }
  const rx = b.x0 - a.x0;
  const ry = b.y0 - a.y0;
  const t = (rx * dy2 - ry * dx2) / cross;
  const u = (rx * dy1 - ry * dx1) / cross;
  const tolT = EPS_PT / len1;
  const tolU = EPS_PT / len2;
  if (t >= -tolT && t <= 1 + tolT && u >= -tolU && u <= 1 + tolU) {
    out.push([Math.max(0, Math.min(1, t)), Math.max(0, Math.min(1, u))]);
  }
  return out;
}

function lineCubicIntersections(line: Cubic, curve: Cubic): [number, number][] {
  const dx = line.x3 - line.x0;
  const dy = line.y3 - line.y0;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return [];
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const toY = (x: number, y: number) => (x - line.x0) * nx + (y - line.y0) * ny;
  const toX = (x: number, y: number) => (x - line.x0) * ux + (y - line.y0) * uy;
  const p0 = toY(curve.x0, curve.y0);
  const p1 = toY(curve.x1, curve.y1);
  const p2 = toY(curve.x2, curve.y2);
  const p3 = toY(curve.x3, curve.y3);
  const candidates = solveCubicRoots(p0, p1, p2, p3);
  // Also include y-extrema near the line for exact tangencies.
  for (const ext of cubicDerivRoots1D(p0, p1, p2, p3)) {
    if (Math.abs(eval1D(p0, p1, p2, p3, ext)) < 5e-4) candidates.push(ext);
  }
  const out: [number, number][] = [];
  const push = (s: number, t: number) => {
    const cs = Math.max(0, Math.min(1, s));
    const ct = Math.max(0, Math.min(1, t));
    if (!out.some(([os, ot]) => Math.abs(os - cs) < 1e-5 && Math.abs(ot - ct) < 1e-5)) out.push([cs, ct]);
  };
  for (const t of candidates) {
    const [px, py] = pointOnCubic(curve, t);
    const s = toX(px, py) / len;
    if (s >= -EPS_PT / len && s <= 1 + EPS_PT / len) push(s, t);
  }
  // Check curve endpoints against line for vertex-on-edge hits.
  for (const t of [0, 1]) {
    const [px, py] = pointOnCubic(curve, t);
    const proj = projectPointOnLine(px, py, line);
    if (proj.dist <= 5e-4 && proj.s >= -EPS_PT / len && proj.s <= 1 + EPS_PT / len) push(proj.s, t);
  }
  return out;
}

function closestParamOnCubic(c: Cubic, px: number, py: number): { t: number; dist: number } {
  const samples = 16;
  let bestT = 0;
  let bestD = Infinity;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const [x, y] = pointOnCubic(c, t);
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) {
      bestD = d;
      bestT = t;
    }
  }
  let lo = Math.max(0, bestT - 1 / samples);
  let hi = Math.min(1, bestT + 1 / samples);
  for (let iter = 0; iter < 24; iter++) {
    const m1 = lo + (hi - lo) * 0.381966;
    const m2 = lo + (hi - lo) * 0.618034;
    const [x1, y1] = pointOnCubic(c, m1);
    const [x2, y2] = pointOnCubic(c, m2);
    const d1 = (x1 - px) * (x1 - px) + (y1 - py) * (y1 - py);
    const d2 = (x2 - px) * (x2 - px) + (y2 - py) * (y2 - py);
    if (d1 < d2) hi = m2;
    else lo = m1;
  }
  const t = (lo + hi) * 0.5;
  const [x, y] = pointOnCubic(c, t);
  return { t, dist: Math.hypot(x - px, y - py) };
}

function newtonPolish(a: Cubic, b: Cubic, u0: number, v0: number): [number, number] | null {
  let u = u0;
  let v = v0;
  for (let iter = 0; iter < 12; iter++) {
    const [ax, ay] = pointOnCubic(a, u);
    const [bx, by] = pointOnCubic(b, v);
    const fx = ax - bx;
    const fy = ay - by;
    if (Math.hypot(fx, fy) < 1e-10) {
      return u >= -1e-6 && u <= 1 + 1e-6 && v >= -1e-6 && v <= 1 + 1e-6
        ? [Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))]
        : null;
    }
    const [dax, day] = derivOnCubic(a, u);
    const [dbx, dby] = derivOnCubic(b, v);
    const det = dax * -dby - day * -dbx;
    if (Math.abs(det) < 1e-12) return null;
    const du = (-fx * -dby - -fy * -dbx) / det;
    const dv = (dax * -fy - day * -fx) / det;
    u += du;
    v += dv;
    if (u < -0.1 || u > 1.1 || v < -0.1 || v > 1.1) return null;
    if (Math.abs(du) < 1e-12 && Math.abs(dv) < 1e-12) {
      const [fx2, fy2] = [pointOnCubic(a, Math.max(0, Math.min(1, u))), pointOnCubic(b, Math.max(0, Math.min(1, v)))];
      return Math.hypot(fx2[0] - fy2[0], fx2[1] - fy2[1]) < 1e-6
        ? [Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))]
        : null;
    }
  }
  return null;
}

const isInBox = (box: BBox, x: number, y: number, margin: number) => x >= box.xMin - margin && x <= box.xMax + margin && y >= box.yMin - margin && y <= box.yMax + margin;

function cubicCubicIntersections(a: Cubic, b: Cubic): [number, number][] {
  const hits: [number, number][] = [];
  const push = (u: number, v: number) => {
    const cu = Math.max(0, Math.min(1, u));
    const cv = Math.max(0, Math.min(1, v));
    if (!hits.some(([hu, hv]) => Math.abs(hu - cu) < 1e-4 && Math.abs(hv - cv) < 1e-4)) {
      hits.push([cu, cv]);
    }
  };

  // Detect endpoint-on-curve touches and coincident overlaps cleanly.
  for (const u of [0, 1]) {
    const [px, py] = pointOnCubic(a, u);
    if (!isInBox(b.bbox, px, py, 5e-4)) continue;
    const hit = closestParamOnCubic(b, px, py);
    if (hit.dist < 5e-4) push(u, hit.t);
  }
  for (const v of [0, 1]) {
    const [px, py] = pointOnCubic(b, v);
    if (!isInBox(a.bbox, px, py, 5e-4)) continue;
    const hit = closestParamOnCubic(a, px, py);
    if (hit.dist < 5e-4) push(hit.t, v);
  }
  // If both endpoints match, check if curves are coincident (skip exponential subdivision).
  if (hits.length >= 2) {
    const u0 = hits[0][0];
    const u1 = hits[1][0];
    const v0 = hits[0][1];
    const v1 = hits[1][1];
    const [mx, my] = pointOnCubic(a, (u0 + u1) * 0.5);
    const [nx, ny] = pointOnCubic(b, (v0 + v1) * 0.5);
    if (Math.hypot(mx - nx, my - ny) < EPS_COINC) {
      const [mx2, my2] = pointOnCubic(a, u0 * 0.75 + u1 * 0.25);
      const [nx2, ny2] = pointOnCubic(b, v0 * 0.75 + v1 * 0.25);
      if (Math.hypot(mx2 - nx2, my2 - ny2) < EPS_COINC) return hits;
    }
  }

  const stack: { ac: Cubic; u0: number; u1: number; bc: Cubic; v0: number; v1: number; depth: number }[] = [
    { ac: a, u0: 0, u1: 1, bc: b, v0: 0, v1: 1, depth: 0 },
  ];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (!bboxOverlaps(cur.ac.bbox, cur.bc.bbox, 5e-5)) continue;
    const aw = cur.ac.bbox.xMax - cur.ac.bbox.xMin + (cur.ac.bbox.yMax - cur.ac.bbox.yMin);
    const bw = cur.bc.bbox.xMax - cur.bc.bbox.xMin + (cur.bc.bbox.yMax - cur.bc.bbox.yMin);
    if ((aw < 5e-4 && bw < 5e-4) || cur.depth >= 24) {
      const um = (cur.u0 + cur.u1) * 0.5;
      const vm = (cur.v0 + cur.v1) * 0.5;
      const polished = newtonPolish(a, b, um, vm);
      if (polished) {
        push(polished[0], polished[1]);
      } else {
        const [ax, ay] = pointOnCubic(a, um);
        const [bx, by] = pointOnCubic(b, vm);
        if (Math.hypot(ax - bx, ay - by) < 1e-3) push(um, vm);
      }
      continue;
    }
    if (aw >= bw) {
      const [al, ar] = splitCubic(cur.ac, 0.5);
      const um = (cur.u0 + cur.u1) * 0.5;
      stack.push({ ac: ar, u0: um, u1: cur.u1, bc: cur.bc, v0: cur.v0, v1: cur.v1, depth: cur.depth + 1 });
      stack.push({ ac: al, u0: cur.u0, u1: um, bc: cur.bc, v0: cur.v0, v1: cur.v1, depth: cur.depth + 1 });
    } else {
      const [bl, br] = splitCubic(cur.bc, 0.5);
      const vm = (cur.v0 + cur.v1) * 0.5;
      stack.push({ ac: cur.ac, u0: cur.u0, u1: cur.u1, bc: br, v0: vm, v1: cur.v1, depth: cur.depth + 1 });
      stack.push({ ac: cur.ac, u0: cur.u0, u1: cur.u1, bc: bl, v0: cur.v0, v1: vm, depth: cur.depth + 1 });
    }
  }
  return hits;
}

function segmentIntersections(a: Cubic, b: Cubic): [number, number][] {
  if (!bboxOverlaps(a.bbox, b.bbox, 5e-4)) return [];
  if (a.isLine && b.isLine) return lineLineIntersections(a, b);
  if (a.isLine) return lineCubicIntersections(a, b);
  if (b.isLine) return lineCubicIntersections(b, a).map(([v, u]) => [u, v]);
  return cubicCubicIntersections(a, b);
}

/** Pre-split monotone cubic segments in a slightly tilted ray frame for exact winding queries. */
interface MonotonePiece {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  yMin: number;
  yMax: number;
  xMax: number;
  isLine: boolean;
  up: boolean;
}

function buildWindingPieces(contours: readonly Cubic[][]): MonotonePiece[] {
  const pieces: MonotonePiece[] = [];
  const rotX = (x: number, y: number) => x * RAY_COS + y * RAY_SIN;
  const rotY = (x: number, y: number) => -x * RAY_SIN + y * RAY_COS;
  for (const contour of contours) {
    for (const c of contour) {
      const rx0 = rotX(c.x0, c.y0);
      const ry0 = rotY(c.x0, c.y0);
      const rx1 = rotX(c.x1, c.y1);
      const ry1 = rotY(c.x1, c.y1);
      const rx2 = rotX(c.x2, c.y2);
      const ry2 = rotY(c.x2, c.y2);
      const rx3 = rotX(c.x3, c.y3);
      const ry3 = rotY(c.x3, c.y3);
      const rc = makeCubic(rx0, ry0, rx1, ry1, rx2, ry2, rx3, ry3, c.isLine);
      const splits = rc.isLine ? [] : cubicDerivRoots1D(rc.y0, rc.y1, rc.y2, rc.y3);
      const ts = [0, ...splits, 1];
      for (let i = 0; i + 1 < ts.length; i++) {
        const sub = sliceCubic(rc, ts[i], ts[i + 1]);
        const yMin = Math.min(sub.y0, sub.y3);
        const yMax = Math.max(sub.y0, sub.y3);
        if (yMax - yMin < 1e-12) continue;
        pieces.push({
          x0: sub.x0,
          y0: sub.y0,
          x1: sub.x1,
          y1: sub.y1,
          x2: sub.x2,
          y2: sub.y2,
          x3: sub.x3,
          y3: sub.y3,
          yMin,
          yMax,
          xMax: Math.max(sub.x0, sub.x1, sub.x2, sub.x3),
          isLine: sub.isLine,
          up: sub.y3 > sub.y0,
        });
      }
    }
  }
  return pieces;
}

function windingAt(pieces: readonly MonotonePiece[], px: number, py: number): number {
  const rx = px * RAY_COS + py * RAY_SIN;
  const ry = -px * RAY_SIN + py * RAY_COS;
  let w = 0;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.xMax <= rx || ry < p.yMin || ry >= p.yMax) continue;
    let x: number;
    if (p.isLine) {
      const t = (ry - p.y0) / (p.y3 - p.y0);
      x = p.x0 + t * (p.x3 - p.x0);
    } else {
      // Binary search since piece is strictly y-monotone.
      let lo = 0;
      let hi = 1;
      for (let iter = 0; iter < 30; iter++) {
        const mid = (lo + hi) * 0.5;
        const y = eval1D(p.y0, p.y1, p.y2, p.y3, mid);
        if ((y < ry) === p.up) lo = mid;
        else hi = mid;
      }
      x = eval1D(p.x0, p.x1, p.x2, p.x3, (lo + hi) * 0.5);
    }
    if (x > rx) w += p.up ? 1 : -1;
  }
  return w;
}

function signedAreaOfCubics(segs: readonly Cubic[]): number {
  let area = 0;
  for (const c of segs) {
    if (c.isLine) {
      area += (c.x0 * c.y3 - c.x3 * c.y0) * 0.5;
    } else {
      // Exact Green's theorem integral for cubic Bezier segment.
      area +=
        ((c.x0 * (-6 * c.y0 - 3 * c.y1 - c.y2 + 10 * c.y3) +
          c.x1 * (3 * c.y0 + 3 * c.y2 + 6 * c.y3) +
          c.x2 * (c.y0 - 3 * c.y1 + 3 * c.y3) +
          c.x3 * (-10 * c.y0 - 6 * c.y1 - 3 * c.y2 + 6 * c.y3)) *
          1) /
        20;
    }
  }
  return area;
}

/**
 * Whether two segments meet anywhere but at the nodes that they share. The
 * place is compared, not the parameter: the search along two curves ends close
 * to the shared node, and seldom at 0 or 1 to the last digit.
 */
function isProperOverlapPair(a: Cubic, b: Cubic, follows: boolean, precedes: boolean): boolean {
  const shared: [number, number][] = [...(follows ? [[a.x3, a.y3] as [number, number]] : []), ...(precedes ? [[a.x0, a.y0] as [number, number]] : [])];
  return segmentIntersections(a, b).some(([u]) => {
    const [x, y] = pointOnCubic(a, u);
    return !shared.some(([sx, sy]) => Math.hypot(x - sx, y - sy) < EPS_JOIN);
  });
}

function layerNeedsBoolean(contours: readonly Cubic[][]): boolean {
  const boxes = contours.map((segs) => segs.reduce((acc, s) => mergeBBox(acc, s.bbox), segs[0].bbox));
  // 1. Self-intersections within any contour.
  for (let c = 0; c < contours.length; c++) {
    const segs = contours[c];
    for (let i = 0; i < segs.length; i++) {
      if (cubicSelfIntersection(segs[i])) return true;
      for (let j = i + 1; j < segs.length; j++) {
        const precedes = i === 0 && j === segs.length - 1;
        if (bboxOverlaps(segs[i].bbox, segs[j].bbox, 5e-4) && isProperOverlapPair(segs[i], segs[j], j === i + 1, precedes)) return true;
      }
    }
  }
  // 2. Pairwise intersections / touches between contours.
  for (let a = 0; a < contours.length; a++) {
    for (let b = a + 1; b < contours.length; b++) {
      if (!bboxOverlaps(boxes[a], boxes[b], 5e-4)) continue;
      for (const sa of contours[a]) {
        for (const sb of contours[b]) {
          if (bboxOverlaps(sa.bbox, sb.bbox, 5e-4) && segmentIntersections(sa, sb).length > 0) return true;
        }
      }
    }
  }
  // 3. Same-winding containment (outer inside outer, or counter inside counter).
  if (contours.length > 1) {
    const areas = contours.map(signedAreaOfCubics);
    const windingPieces = contours.map((segs) => buildWindingPieces([segs]));
    for (let i = 0; i < contours.length; i++) {
      const testPt: [number, number] = [contours[i][0].x0, contours[i][0].y0];
      for (let j = 0; j < contours.length; j++) {
        if (i === j || !bboxOverlaps(boxes[i], boxes[j], 0)) continue;
        const w = windingAt(windingPieces[j], testPt[0], testPt[1]);
        if (w !== 0 && Math.sign(areas[i]) === Math.sign(areas[j])) return true;
      }
    }
  }
  return false;
}

/** One number for both: a font has no place that is farther than a few million cells from the origin. */
const cellKey = (cx: number, cy: number) => cx * 2 ** 27 + cy;

class VertexPool {
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  private readonly grid = new Map<number, number[]>();
  private readonly cellSize = EPS_PT * 2;

  intern(x: number, y: number): number {
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = this.grid.get(cellKey(cx + dx, cy + dy));
        if (!list) continue;
        for (const id of list) {
          if (Math.hypot(this.xs[id] - x, this.ys[id] - y) <= EPS_PT) return id;
        }
      }
    }
    const id = this.xs.length;
    this.xs.push(x);
    this.ys.push(y);
    const key = cellKey(cx, cy);
    let list = this.grid.get(key);
    if (!list) {
      list = [];
      this.grid.set(key, list);
    }
    list.push(id);
    return id;
  }
}

interface DirectedEdge {
  cubic: Cubic;
  from: number;
  to: number;
  multiplicity: number;
}

function sameCurveSampled(a: Cubic, b: Cubic): boolean {
  for (const t of [0.25, 0.5, 0.75]) {
    const [ax, ay] = pointOnCubic(a, t);
    const [bx, by] = pointOnCubic(b, t);
    if (Math.hypot(ax - bx, ay - by) > EPS_COINC) return false;
  }
  return true;
}

/** Five times the longest step to the side of an edge. */
const NEAR = 0.05;

function distPointToCubicApprox(px: number, py: number, c: Cubic): number {
  const b = c.bbox;
  const dx = Math.max(b.xMin - px, 0, px - b.xMax);
  const dy = Math.max(b.yMin - py, 0, py - b.yMax);
  // Only what is nearer than that counts, and most edges of a letter are not
  if (dx > NEAR || dy > NEAR) return NEAR;
  return closestParamOnCubic(c, px, py).dist;
}

function unitTangentAtStart(c: Cubic): [number, number] {
  let [tx, ty] = derivOnCubic(c, 0);
  let len = Math.hypot(tx, ty);
  if (len < 1e-8) {
    [tx, ty] = derivOnCubic(c, 0.05);
    len = Math.hypot(tx, ty);
  }
  if (len < 1e-8) {
    tx = c.x3 - c.x0;
    ty = c.y3 - c.y0;
    len = Math.hypot(tx, ty);
  }
  return len < 1e-12 ? [1, 0] : [tx / len, ty / len];
}

function signedCurvatureAtStart(c: Cubic): number {
  if (c.isLine) return 0;
  const [dx, dy] = derivOnCubic(c, 0);
  const [ddx, ddy] = secondDerivAt0(c);
  const speed = Math.hypot(dx, dy);
  if (speed < 1e-8) return 0;
  return (dx * ddy - dy * ddx) / (speed * speed * speed);
}

/** The outline of all contours together, or null where the edges that are left do not close. */
function unionLayer(contours: GlyphContour[], cubicsByContour: Cubic[][]): GlyphContour[] | null {
  const allSegs: Cubic[] = [];
  for (const segs of cubicsByContour) for (const s of segs) allSegs.push(s);
  const splits: number[][] = allSegs.map(() => [0, 1]);
  const addSplit = (idx: number, t: number) => {
    if (t > EPS_T && t < 1 - EPS_T) splits[idx].push(t);
  };

  for (let i = 0; i < allSegs.length; i++) {
    const loop = cubicSelfIntersection(allSegs[i]);
    if (loop) {
      addSplit(i, loop[0]);
      addSplit(i, loop[1]);
    }
    for (let j = i + 1; j < allSegs.length; j++) {
      if (!bboxOverlaps(allSegs[i].bbox, allSegs[j].bbox, 5e-4)) continue;
      for (const [u, v] of segmentIntersections(allSegs[i], allSegs[j])) {
        addSplit(i, u);
        addSplit(j, v);
      }
    }
  }

  // Split, snap vertices, and deduplicate coincident edges summing multiplicity.
  const vertices = new VertexPool();
  const byPair = new Map<string, DirectedEdge[]>();
  const addEdge = (raw: Cubic) => {
    if (segUpperLength(raw) < EPS_ZERO) return;
    const from = vertices.intern(raw.x0, raw.y0);
    const to = vertices.intern(raw.x3, raw.y3);
    const snapped = makeCubic(
      vertices.xs[from],
      vertices.ys[from],
      raw.x1,
      raw.y1,
      raw.x2,
      raw.y2,
      vertices.xs[to],
      vertices.ys[to],
      raw.isLine
    );
    if (from === to && segUpperLength(snapped) < EPS_COINC) return;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const key = `${lo},${hi}`;
    const bucket = byPair.get(key) ?? [];
    for (const existing of bucket) {
      if (existing.from === from && existing.to === to && sameCurveSampled(existing.cubic, snapped)) {
        existing.multiplicity += 1;
        return;
      }
      if (existing.from === to && existing.to === from && sameCurveSampled(existing.cubic, reverseCubic(snapped))) {
        existing.multiplicity -= 1;
        return;
      }
    }
    bucket.push({ cubic: snapped, from, to, multiplicity: 1 });
    byPair.set(key, bucket);
  };

  for (let i = 0; i < allSegs.length; i++) {
    const ts = splits[i].sort((a, b) => a - b);
    const uniqueTs: number[] = [ts[0]];
    for (let k = 1; k < ts.length; k++) {
      if (ts[k] - uniqueTs[uniqueTs.length - 1] > EPS_T) uniqueTs.push(ts[k]);
    }
    for (let k = 0; k + 1 < uniqueTs.length; k++) {
      addEdge(sliceCubic(allSegs[i], uniqueTs[k], uniqueTs[k + 1]));
    }
  }

  const canonicalEdges: DirectedEdge[] = [];
  for (const bucket of byPair.values()) {
    for (const edge of bucket) canonicalEdges.push(edge);
  }

  // Classify each canonical edge using exact nonzero winding on left and right sides.
  const windingPieces = buildWindingPieces(cubicsByContour);
  const kept: DirectedEdge[] = [];
  for (let i = 0; i < canonicalEdges.length; i++) {
    const edge = canonicalEdges[i];
    if (edge.multiplicity === 0) continue;
    const [mx, my] = pointOnCubic(edge.cubic, 0.5);
    let [tx, ty] = derivOnCubic(edge.cubic, 0.5);
    let tLen = Math.hypot(tx, ty);
    if (tLen < 1e-8) {
      tx = edge.cubic.x3 - edge.cubic.x0;
      ty = edge.cubic.y3 - edge.cubic.y0;
      tLen = Math.hypot(tx, ty);
    }
    if (tLen < 1e-8) continue;
    const nx = -ty / tLen;
    const ny = tx / tLen;

    let minDist = Infinity;
    for (let j = 0; j < canonicalEdges.length; j++) {
      if (i === j) continue;
      const d = distPointToCubicApprox(mx, my, canonicalEdges[j].cubic);
      if (d < minDist) minDist = d;
    }
    const eps = Math.max(1e-6, Math.min(1e-2, (Number.isFinite(minDist) ? minDist : 1) * 0.2));
    const wLeft = windingAt(windingPieces, mx + eps * nx, my + eps * ny);
    const wRight = windingAt(windingPieces, mx - eps * nx, my - eps * ny);
    if (wLeft !== 0 && wRight === 0) {
      kept.push(edge);
    } else if (wRight !== 0 && wLeft === 0) {
      kept.push({ cubic: reverseCubic(edge.cubic), from: edge.to, to: edge.from, multiplicity: 1 });
    }
  }

  if (kept.length === 0) return [];

  // Trace closed loops choosing the sharpest turn so edges never cross at shared vertices.
  const outgoing = new Map<number, number[]>();
  kept.forEach((edge, idx) => {
    let list = outgoing.get(edge.from);
    if (!list) {
      list = [];
      outgoing.set(edge.from, list);
    }
    list.push(idx);
  });
  const used = new Uint8Array(kept.length);
  const paintSample = contours[0];
  const paintProps: Pick<GlyphContour, "fill" | "gradient" | "blend"> = {
    ...(paintSample.fill !== undefined && { fill: paintSample.fill }),
    ...(paintSample.gradient && { gradient: paintSample.gradient }),
    ...(paintSample.blend && { blend: paintSample.blend }),
  };

  const result: GlyphContour[] = [];
  for (let start = 0; start < kept.length; start++) {
    if (used[start]) continue;
    const chain: Cubic[] = [];
    let curIdx = start;
    const startVertex = kept[start].from;
    let isClosed = false;
    for (let step = 0; step <= kept.length; step++) {
      if (used[curIdx]) break;
      used[curIdx] = 1;
      const edge = kept[curIdx];
      chain.push(edge.cubic);
      if (edge.to === startVertex) {
        isClosed = true;
        break;
      }
      const candidates = (outgoing.get(edge.to) ?? []).filter((idx) => !used[idx]);
      if (candidates.length === 0) break;
      if (candidates.length === 1) {
        curIdx = candidates[0];
        continue;
      }
      // Compute reverse direction of incoming edge at edge.to.
      const rev = reverseCubic(edge.cubic);
      const [bx, by] = unitTangentAtStart(rev);
      let bestIdx = candidates[0];
      let bestAngle = Infinity;
      let bestCurv = -Infinity;
      for (const cand of candidates) {
        const [ox, oy] = unitTangentAtStart(kept[cand].cubic);
        // CW angle from backDir to outDir in (0, 2*PI] keeps the interior on the left.
        let angle = Math.atan2(by * ox - bx * oy, bx * ox + by * oy);
        if (angle <= 1e-9) angle += 2 * Math.PI;
        const curv = signedCurvatureAtStart(kept[cand].cubic);
        if (angle < bestAngle - 1e-7 || (Math.abs(angle - bestAngle) <= 1e-7 && curv > bestCurv)) {
          bestAngle = angle;
          bestCurv = curv;
          bestIdx = cand;
        }
      }
      curIdx = bestIdx;
    }
    // An edge was judged wrong, as happens where contours almost touch: closing the gap with a line would cut the letter
    if (!isClosed) return null;

    if (chain.length < 2 || Math.abs(signedAreaOfCubics(chain)) < 1e-3) continue;
    const nodes: GlyphNode[] = chain.map((seg, i) => {
      const prev = chain[(i - 1 + chain.length) % chain.length];
      return {
        x: seg.x0,
        y: seg.y0,
        inX: prev.isLine ? seg.x0 : prev.x2,
        inY: prev.isLine ? seg.y0 : prev.y2,
        outX: seg.isLine ? seg.x0 : seg.x1,
        outY: seg.isLine ? seg.y0 : seg.y1,
        degree: seg.isLine ? 1 : 3,
      };
    });
    result.push({ closed: true, nodes, ...paintProps });
  }
  return result;
}

/**
 * Returns true when any contours in the same paint layer intersect, touch,
 * self-intersect, or nest with the same winding direction.
 */
export function contoursOverlap(contours: readonly GlyphContour[]): boolean {
  const groups = new Map<string, Cubic[][]>();
  for (const c of contours) {
    if (!c.closed || c.nodes.length < 2) continue;
    const cubics = contourToCubics(c);
    if (cubics.length === 0) continue;
    const key = paintKey(c);
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(cubics);
  }
  for (const list of groups.values()) {
    if (layerNeedsBoolean(list)) return true;
  }
  return false;
}

/**
 * Removes overlaps inside each paint layer using exact cubic-Bezier boolean
 * union under the nonzero winding rule. Contours without overlaps are returned
 * unchanged, and so are those of a layer whose union cannot be told for sure:
 * overlapping contours draw the right shape, a wrong union does not.
 */
export function removeOverlaps(contours: GlyphContour[], onKept?: () => void): GlyphContour[] {
  if (contours.length === 0) return contours;
  // Partition by paint key while preserving overall z-order.
  const order: string[] = [];
  const groups = new Map<string, { raw: GlyphContour[]; cubics: Cubic[][] }>();
  const passthrough: { index: number; contour: GlyphContour }[] = [];

  for (let i = 0; i < contours.length; i++) {
    const contour = contours[i];
    if (!contour.closed || contour.nodes.length < 2) {
      passthrough.push({ index: i, contour });
      continue;
    }
    const cubics = contourToCubics(contour);
    if (cubics.length === 0) continue;
    const key = paintKey(contour);
    let group = groups.get(key);
    if (!group) {
      group = { raw: [], cubics: [] };
      groups.set(key, group);
      order.push(key);
    }
    group.raw.push(contour);
    group.cubics.push(cubics);
  }

  // Fast path: if no paint group needs boolean work, return original array verbatim.
  let anyChanged = false;
  for (const key of order) {
    if (layerNeedsBoolean(groups.get(key)!.cubics)) {
      anyChanged = true;
      break;
    }
  }
  if (!anyChanged) return contours;

  const out: GlyphContour[] = [];
  for (const key of order) {
    const group = groups.get(key)!;
    if (!layerNeedsBoolean(group.cubics)) {
      out.push(...group.raw);
    } else {
      const union = unionLayer(group.raw, group.cubics);
      if (!union) onKept?.();
      out.push(...(union ?? group.raw));
    }
  }
  for (const { contour } of passthrough) out.push(contour);
  return out;
}
