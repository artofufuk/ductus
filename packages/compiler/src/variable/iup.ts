/**
 * Leaving out deltas that interpolation of untouched points (IUP) rebuilds: a
 * port of fontTools.varLib.iup for integer coordinates and deltas. The native
 * core runs the same algorithm (dt_iup_optimize in
 * packages/native-core/cpp/src/variation.cpp) with the same arithmetic; this
 * TypeScript reference runs when the native core is not loaded.
 */
import { iupOptimize as iupOptimizeNative } from "@ductus/native-core";

const MAX_LOOKBACK = 8;

/** A contour seen through an index map: logical i is point base + (i + shift) % count. */
interface IupView {
  coords: ArrayLike<number>;
  deltas: ArrayLike<number>;
  base: number;
  count: number;
  length: number;
  shift: number;
}

const viewPoint = (v: IupView, i: number) => v.base + ((i + v.shift) % v.count);
const viewC = (v: IupView, i: number, axis: number) => v.coords[viewPoint(v, i) * 2 + axis];
const viewD = (v: IupView, i: number, axis: number) => v.deltas[viewPoint(v, i) * 2 + axis];

/** fontTools iup_segment for one axis, set up once for a pair of reference points. */
function iupAxis(a: number, b: number, da: number, db: number) {
  if (a === b) {
    const d = da === db ? da : 0;
    return (_x: number) => d;
  }
  let [x1, x2, d1, d2] = [a, b, da, db];
  if (x1 > x2) [x1, x2, d1, d2] = [x2, x1, d2, d1];
  const scale = (d2 - d1) / (x2 - x1);
  return (x: number) => (x <= x1 ? d1 : x >= x2 ? d2 : d1 + (x - x1) * scale);
}

/** Whether the deltas at logical j and i rebuild every point between them; j can be -1 (the last point). */
function canIupBetween(v: IupView, j: number, i: number, tolerance: number): boolean {
  const a = (j + v.length) % v.length;
  const ax = iupAxis(viewC(v, a, 0), viewC(v, i, 0), viewD(v, a, 0), viewD(v, i, 0));
  const ay = iupAxis(viewC(v, a, 1), viewC(v, i, 1), viewD(v, a, 1), viewD(v, i, 1));
  for (let k = j + 1; k < i; k++) {
    const dx = viewD(v, k, 0) - ax(viewC(v, k, 0));
    const dy = viewD(v, k, 1) - ay(viewC(v, k, 1));
    if (Math.sqrt(dx * dx + dy * dy) > tolerance) return false;
  }
  return true;
}

/** fontTools _iup_contour_bound_forced_set. */
function iupForced(v: IupView, tolerance: number): Uint8Array {
  const n = v.count;
  const forced = new Uint8Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const l = (i - 1 + n) % n;
    const r = (i + 1) % n;
    for (const axis of [0, 1]) {
      const cj = viewC(v, i, axis);
      const dj = viewD(v, i, axis);
      let c1: number, c2: number, d1: number, d2: number;
      if (viewC(v, l, axis) <= viewC(v, r, axis)) {
        [c1, c2, d1, d2] = [viewC(v, l, axis), viewC(v, r, axis), viewD(v, l, axis), viewD(v, r, axis)];
      } else {
        [c1, c2, d1, d2] = [viewC(v, r, axis), viewC(v, l, axis), viewD(v, r, axis), viewD(v, l, axis)];
      }
      let force = false;
      if (c1 === c2) {
        if (Math.abs(d1 - d2) > tolerance && Math.abs(dj) > tolerance) force = true;
      } else if (c1 <= cj && cj <= c2) {
        const lo = d1 < d2 ? d1 : d2;
        const hi = d1 < d2 ? d2 : d1;
        if (!(lo - tolerance <= dj && dj <= hi + tolerance)) force = true;
      } else if (d1 !== d2) {
        if (cj < c1) {
          if (Math.abs(dj) > tolerance && Math.abs(dj - d1) > tolerance && (dj - tolerance < d1) !== (d1 < d2)) force = true;
        } else if (Math.abs(dj) > tolerance && Math.abs(dj - d2) > tolerance && (d2 < dj + tolerance) !== (d1 < d2)) {
          force = true;
        }
      }
      if (force) {
        forced[i] = 1;
        break;
      }
    }
  }
  return forced;
}

/** fontTools _iup_contour_optimize_dp; costs[i + 1] and chain[i + 1] (previous + 1) belong to point i. */
function iupDp(v: IupView, forced: Uint8Array | null, lookbackIn: number, tolerance: number) {
  const n = v.length;
  const lookback = Math.min(lookbackIn, MAX_LOOKBACK);
  const costs = new Int32Array(n + 1);
  const chain = new Int32Array(n + 1);
  chain[0] = -1;
  for (let i = 0; i < n; i++) {
    let best = costs[i] + 1;
    costs[i + 1] = best;
    chain[i + 1] = i;
    if (i - 1 >= 0 && forced && forced[i - 1]) continue;
    for (let j = i - 2; j > Math.max(i - lookback, -2); j--) {
      const cost = costs[j + 1] + 1;
      if (cost < best && canIupBetween(v, j, i, tolerance)) {
        best = cost;
        costs[i + 1] = cost;
        chain[i + 1] = j + 1;
      }
      if (j >= 0 && forced && forced[j]) break;
    }
  }
  return { costs, chain };
}

function iupContour(coords: ArrayLike<number>, deltas: ArrayLike<number>, base: number, n: number, tolerance: number, keep: Uint8Array): void {
  let allZero = true;
  let allSame = true;
  for (let i = 0; i < n; i++) {
    const x = deltas[(base + i) * 2];
    const y = deltas[(base + i) * 2 + 1];
    if (x !== 0 || y !== 0) allZero = false;
    if (x !== deltas[base * 2] || y !== deltas[base * 2 + 1]) allSame = false;
  }
  if (allZero) return;
  if (n === 1 || allSame) {
    keep[base] = 1;
    return;
  }
  const plain: IupView = { coords, deltas, base, count: n, length: n, shift: 0 };
  const forced = iupForced(plain, tolerance);
  const lastForced = forced.lastIndexOf(1);
  if (lastForced >= 0) {
    // Rotate so that the last forced point ends the contour.
    const k = n - 1 - lastForced;
    const shift = (n - k) % n;
    const rotated: IupView = { ...plain, shift };
    const rotatedForced = new Uint8Array(n);
    for (let i = 0; i < n; i++) rotatedForced[i] = forced[(i + shift) % n];
    const { chain } = iupDp(rotated, rotatedForced, n, tolerance);
    for (let i = n - 1; i >= 0; i = chain[i + 1] - 1) keep[viewPoint(rotated, i)] = 1;
    return;
  }
  // No forced point: run over the contour twice and keep the cheapest closed
  // solution (later starts win ties, as in fontTools).
  const doubled: IupView = { ...plain, length: 2 * n };
  const { costs, chain } = iupDp(doubled, null, n, tolerance);
  let bestCost = n + 1;
  let bestStart = -1;
  for (let start = n - 1; start < 2 * n; start++) {
    let i = start;
    while (i > start - n) i = chain[i + 1] - 1;
    if (i === start - n) {
      const cost = costs[start + 1] - costs[start - n + 1];
      if (cost <= bestCost) {
        bestCost = cost;
        bestStart = start;
      }
    }
  }
  for (let i = bestStart; i > bestStart - n; i = chain[i + 1] - 1) keep[base + (i % n)] = 1;
}

/**
 * Which deltas a gvar tuple must store: 1 per point that interpolation of
 * untouched points cannot rebuild within `tolerance` (fontTools
 * iup_delta_optimize). `coords` and `deltas` are interleaved x, y with the
 * four phantom points last; `endPts` ends each contour before them.
 */
export function iupKeep(coords: ArrayLike<number>, deltas: ArrayLike<number>, endPts: number[], tolerance = 0.5): Uint8Array {
  const pointCount = coords.length / 2;
  const native = iupOptimizeNative(coords, deltas, endPts, tolerance);
  if (native) return native;
  const keep = new Uint8Array(pointCount);
  let start = 0;
  for (const end of [...endPts, pointCount - 4, pointCount - 3, pointCount - 2, pointCount - 1]) {
    iupContour(coords, deltas, start, end - start + 1, tolerance, keep);
    start = end + 1;
  }
  return keep;
}
