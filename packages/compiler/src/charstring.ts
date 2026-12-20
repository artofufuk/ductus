/**
 * Type 2 charstrings (CFF outlines). TypeScript reference of the native
 * dt_build_charstring() in packages/native-core/cpp/src/cff.cpp; both produce
 * the same bytes, which the differential tests check.
 */
import type { GlyphContour } from "@ductus/shared";
import { buildCharstring as buildCharstringNative } from "@ductus/native-core";

const OP_RLINETO = 5;
const OP_RRCURVETO = 8;
const OP_ENDCHAR = 14;
const OP_RMOVETO = 21;
const MAX_LINE_PAIRS = 24;
const MAX_CURVES = 8;
const MAX_COORDINATE = 1e7;
const EPS = 1e-9;

export const CHARSTRING_BAD_CONTOUR_DROPPED = 1;
export const CHARSTRING_INT16_OVERFLOW = 2;

export interface CharstringBuild {
  bytes: Uint8Array;
  bbox: { xMin: number; yMin: number; xMax: number; yMax: number } | null;
  contourCount: number;
  pointCount: number;
  status: number;
  firstBadContour: number;
}

function evalCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = p0 - 2 * p1 + p2;
  const c = p1 - p0;
  const roots: number[] = [];
  if (Math.abs(a) < EPS) {
    if (Math.abs(b) > EPS) {
      const t = -c / (2 * b);
      if (t > 0 && t < 1) roots.push(t);
    }
    return roots;
  }
  const disc = b * b - a * c;
  if (disc < 0) return roots;
  const s = Math.sqrt(disc);
  const t1 = (-b - s) / a;
  const t2 = (-b + s) / a;
  if (t1 > 0 && t1 < 1) roots.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-7) roots.push(t2);
  return roots;
}

function validCoordinates(contour: GlyphContour): boolean {
  for (const n of contour.nodes) {
    for (const v of [n.x, n.y, n.inX, n.inY, n.outX, n.outY, n.degree]) {
      if (!Number.isFinite(v) || Math.abs(v) > MAX_COORDINATE) return false;
    }
  }
  return true;
}

/** TypeScript reference implementation of dt_build_charstring(). */
export function buildCharstringTS(contours: GlyphContour[], width: number): CharstringBuild {
  const out: number[] = [];
  let clamped = false;
  let status = 0;
  let firstBadContour = -1;

  const number = (value: number) => {
    let v = value;
    if (v < -32768 || v > 32767) {
      clamped = true;
      v = v < 0 ? -32768 : 32767;
    }
    if (v >= -107 && v <= 107) {
      out.push(v + 139);
    } else if (v >= 108 && v <= 1131) {
      const w = v - 108;
      out.push((w >> 8) + 247, w & 0xff);
    } else if (v >= -1131 && v <= -108) {
      const w = -v - 108;
      out.push((w >> 8) + 251, w & 0xff);
    } else {
      out.push(28, (v >> 8) & 0xff, v & 0xff);
    }
  };

  let any = false;
  let xMin = 0;
  let yMin = 0;
  let xMax = 0;
  let yMax = 0;
  const include = (x: number, y: number) => {
    if (!any) {
      xMin = xMax = x;
      yMin = yMax = y;
      any = true;
      return;
    }
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  };

  const w = width | 0;
  let widthPending = w !== 0;
  let cx = 0;
  let cy = 0;
  let pendingOp = 0;
  let pendingCount = 0;
  const flush = () => {
    if (pendingOp !== 0) out.push(pendingOp);
    pendingOp = 0;
    pendingCount = 0;
  };
  const begin = (op: number, limit: number) => {
    if (pendingOp !== op || pendingCount >= limit) {
      flush();
      pendingOp = op;
    }
    pendingCount++;
  };
  const delta = (x: number, y: number) => {
    number(x - cx);
    number(y - cy);
    cx = x;
    cy = y;
  };

  let emitted = 0;
  let points = 0;
  for (let c = 0; c < contours.length; c++) {
    const contour = contours[c];
    const nodes = contour.nodes;
    const n = nodes.length;
    if (!contour.closed || n < 2) continue;
    if (!validCoordinates(contour)) {
      status |= CHARSTRING_BAD_CONTOUR_DROPPED;
      if (firstBadContour < 0) firstBadContour = c;
      continue;
    }
    flush();
    const sx = Math.round(nodes[0].x);
    const sy = Math.round(nodes[0].y);
    if (widthPending) {
      number(w);
      widthPending = false;
    }
    delta(sx, sy);
    out.push(OP_RMOVETO);
    include(sx, sy);
    emitted++;
    points++;

    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      const b = nodes[(i + 1) % n];
      const last = i === n - 1;
      const degree = a.degree === 3 ? 3 : a.degree === 2 ? 2 : 1;
      const bx = Math.round(b.x);
      const by = Math.round(b.y);
      if (degree === 1) {
        if (last || (bx === cx && by === cy)) continue;
        begin(OP_RLINETO, MAX_LINE_PAIRS);
        delta(bx, by);
        include(bx, by);
        points++;
        continue;
      }
      let c1x: number;
      let c1y: number;
      let c2x: number;
      let c2y: number;
      if (degree === 3) {
        c1x = a.outX;
        c1y = a.outY;
        c2x = b.inX;
        c2y = b.inY;
      } else {
        const qx = a.outX;
        const qy = a.outY;
        c1x = a.x + (2 / 3) * (qx - a.x);
        c1y = a.y + (2 / 3) * (qy - a.y);
        c2x = b.x + (2 / 3) * (qx - b.x);
        c2y = b.y + (2 / 3) * (qy - b.y);
      }
      const r1x = Math.round(c1x);
      const r1y = Math.round(c1y);
      const r2x = Math.round(c2x);
      const r2y = Math.round(c2y);
      const x0 = cx;
      const y0 = cy;
      begin(OP_RRCURVETO, MAX_CURVES);
      delta(r1x, r1y);
      delta(r2x, r2y);
      delta(bx, by);
      include(bx, by);
      for (const t of cubicExtrema(x0, r1x, r2x, bx)) {
        include(evalCubic(x0, r1x, r2x, bx, t), evalCubic(y0, r1y, r2y, by, t));
      }
      for (const t of cubicExtrema(y0, r1y, r2y, by)) {
        include(evalCubic(x0, r1x, r2x, bx, t), evalCubic(y0, r1y, r2y, by, t));
      }
      points++;
    }
  }
  flush();
  if (widthPending) number(w);
  out.push(OP_ENDCHAR);
  if (clamped) status |= CHARSTRING_INT16_OVERFLOW;
  return {
    bytes: Uint8Array.from(out),
    bbox: any
      ? { xMin: Math.floor(xMin), yMin: Math.floor(yMin), xMax: -Math.floor(-xMax), yMax: -Math.floor(-yMax) }
      : null,
    contourCount: emitted,
    pointCount: points,
    status,
    firstBadContour,
  };
}

/** Charstring through the native core when loaded, else the TypeScript reference. */
export function buildCharstring(contours: GlyphContour[], width: number): CharstringBuild {
  return buildCharstringNative(contours, width) ?? buildCharstringTS(contours, width);
}
