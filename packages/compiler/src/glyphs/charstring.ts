/**
 * Type 2 charstrings (CFF outlines). TypeScript reference of the native
 * dt_build_charstring() in packages/native-core/cpp/src/cff.cpp; both produce
 * the same bytes, which the differential tests check.
 */
import type { GlyphContour } from "@ductus/shared";
import { buildCharstring as buildCharstringNative } from "@ductus/native-core";
import { nodeKey, type CharstringHints } from "../hinting/postscript.js";
import { hasValidCoordinates, OUTLINE_STATUS, type BBox } from "./outline.js";

const OP_HSTEM = 1;
const OP_VSTEM = 3;
const OP_HSTEMHM = 18;
const OP_HINTMASK = 19;
const OP_VSTEMHM = 23;
const OP_RLINETO = 5;
const OP_RRCURVETO = 8;
const OP_ENDCHAR = 14;
const OP_RMOVETO = 21;
const MAX_LINE_PAIRS = 24;
const MAX_CURVES = 8;
const EPS = 1e-9;

export interface CharstringBuild {
  bytes: Uint8Array;
  bbox: BBox | null;
  contourCount: number;
  pointCount: number;
  /** OUTLINE_STATUS bits. */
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

/** TypeScript reference implementation of dt_build_charstring(), which has no `hints`. */
export function buildCharstringTS(contours: GlyphContour[], width: number, hints: CharstringHints | null = null): CharstringBuild {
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

  if (hints) {
    if (widthPending) {
      number(w);
      widthPending = false;
    }
    const stems = (list: CharstringHints["horizontal"], op: number) => {
      if (list.length === 0) return;
      let last = 0;
      for (const { at, width: thickness } of list) {
        number(at - last);
        number(thickness);
        last = at + thickness;
      }
      out.push(op);
    };
    stems(hints.horizontal, hints.masks ? OP_HSTEMHM : OP_HSTEM);
    stems(hints.vertical, hints.masks ? OP_VSTEMHM : OP_VSTEM);
  }
  const hintCount = hints ? hints.horizontal.length + hints.vertical.length : 0;
  /** Changes the hints before what leads to a node. */
  const mask = (contour: number, node: number) => {
    const own = hints?.masks?.get(nodeKey(contour, node));
    if (!own) return;
    flush();
    const bytes = new Array<number>(Math.ceil(hintCount / 8)).fill(0);
    for (const i of own) bytes[i >> 3] |= 0x80 >> (i & 7);
    out.push(OP_HINTMASK, ...bytes);
  };

  let emitted = 0;
  let points = 0;
  for (let c = 0; c < contours.length; c++) {
    const contour = contours[c];
    const nodes = contour.nodes;
    const n = nodes.length;
    if (!contour.closed || n < 2) continue;
    if (!hasValidCoordinates(contour)) {
      status |= OUTLINE_STATUS.BadContourDropped;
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
    mask(c, 0);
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
      if (!last) mask(c, i + 1);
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
  if (clamped) status |= OUTLINE_STATUS.Int16Overflow;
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

/** Charstring through the native core when loaded, else the TypeScript reference; hints are written by the latter. */
export function buildCharstring(contours: GlyphContour[], width: number, hints: CharstringHints | null = null): CharstringBuild {
  if (hints) return buildCharstringTS(contours, width, hints);
  return buildCharstringNative(contours, width) ?? buildCharstringTS(contours, width);
}
