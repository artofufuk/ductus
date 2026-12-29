/** The gvar table: how the points of each glyph move across the design space. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { iupKeep } from "./iup.js";
import type { Support } from "./model.js";

/** The deltas of one region of the design space. */
export interface TupleVariation {
  support: Support;
  /** Interleaved x and y deltas of every point. */
  deltas: number[];
  /** Points that carry deltas, or null for all points. */
  points: number[] | null;
  /** One value for each point in place of two, as cvar has them. */
  isSingle?: true;
}

const MAX_SHARED_TUPLES = 4095;
const MAX_GLYPH_TUPLES = 0x0fff;
const TUPLE = { embeddedPeak: 0x8000, intermediate: 0x4000, privatePoints: 0x2000 } as const;
const SHARED_POINTS = 0x8000;

const fitsInt8 = (v: number) => v >= -128 && v <= 127;
const fitsInt16 = (v: number) => v >= -32768 && v <= 32767;

/** Runs of packed deltas: their header bits and the bytes each delta takes. */
const RUN = { zeros: { header: 0x80, size: 0 }, bytes: { header: 0x00, size: 1 }, words: { header: 0x40, size: 2 } } as const;
const MAX_RUN = 64;

/** The end of the run of `kind` that starts at `start`, up to `MAX_RUN` deltas. */
function runEnd(deltas: number[], start: number, kind: keyof typeof RUN): number {
  const limit = Math.min(start + MAX_RUN, deltas.length);
  let at = start;
  for (; at < limit; at++) {
    const value = deltas[at];
    const next = deltas[at + 1];
    if (kind === "zeros" && value !== 0) break;
    if (kind === "bytes" && (!fitsInt8(value) || (value === 0 && next === 0))) break;
    if (kind === "words" && (value === 0 || !fitsInt16(value) || (fitsInt8(value) && next !== undefined && fitsInt8(next)))) break;
  }
  return at;
}

/**
 * Packed deltas, run for run as fontTools' TupleVariation.compileDeltaValues_
 * (optimizeSize) writes them: a single zero stays inside a byte run, two
 * zeros start a zero run, and a word run ends before two byte-sized values.
 * Each run stops at MAX_RUN so the next chunk re-picks the smallest encoding.
 */
function packDeltas(out: number[], deltas: number[]): void {
  for (let start = 0; start < deltas.length; ) {
    const value = deltas[start];
    if (!fitsInt16(value)) throw new RangeError(`a point moves by ${value} font units, more than gvar can store`);
    const kind = value === 0 ? "zeros" : fitsInt8(value) ? "bytes" : "words";
    const end = runEnd(deltas, start, kind);
    const { header, size } = RUN[kind];
    out.push(header | (end - start - 1));
    if (size === 1) for (let i = start; i < end; i++) out.push(deltas[i] & 0xff);
    if (size === 2) for (let i = start; i < end; i++) out.push((deltas[i] >> 8) & 0xff, deltas[i] & 0xff);
    start = end;
  }
}

/** Packed point numbers, as OpenType gvar stores them; null means all points. */
function packPoints(points: number[] | null): number[] {
  if (!points || points.length === 0) return [0];
  const out = points.length < 0x80 ? [points.length] : [(points.length >> 8) | 0x80, points.length & 0xff];
  const gaps = points.map((point, i) => point - (i > 0 ? points[i - 1] : 0));
  for (let start = 0; start < gaps.length; ) {
    const words = gaps[start] > 0xff;
    let end = start + 1;
    while (end < gaps.length && end - start < 0x80) {
      if (words) {
        // One byte-sized gap stays in a word run (cheaper than two extra headers);
        // two or more consecutive byte-sized gaps switch back to 1-byte runs.
        if (gaps[end] <= 0xff && end + 1 < gaps.length && gaps[end + 1] <= 0xff) break;
      } else if (gaps[end] > 0xff) {
        break;
      }
      end++;
    }
    out.push((end - start - 1) | (words ? 0x80 : 0));
    for (let i = start; i < end; i++) {
      if (words) out.push(gaps[i] >> 8);
      out.push(gaps[i] & 0xff);
    }
    start = end;
  }
  return out;
}

/** Packed x and then y deltas of the points a tuple carries. */
function packTuple({ deltas, points, isSingle }: TupleVariation): number[] {
  const subset = points && points.length > 0 ? points : null;
  if (isSingle) {
    const values: number[] = [];
    packDeltas(values, subset ? subset.map((p) => deltas[p]) : deltas);
    return values;
  }
  const carried = subset ?? Array.from({ length: deltas.length / 2 }, (_, i) => i);
  const out: number[] = [];
  packDeltas(out, carried.map((p) => deltas[p * 2]));
  packDeltas(out, carried.map((p) => deltas[p * 2 + 1]));
  return out;
}

/**
 * The tuple without the deltas that interpolation of untouched points
 * rebuilds, when that is smaller, as fontTools' TupleVariation.optimize does.
 * `coords` are the default master's.
 */
export function optimizeTuple(tuple: TupleVariation, coords: number[], endPts: number[]): TupleVariation {
  const keep = iupKeep(coords, tuple.deltas, endPts);
  const points = Array.from(keep.keys()).filter((i) => keep[i] === 1);
  if (points.length === 0 || points.length === keep.length) return tuple;
  const optimized: TupleVariation = { ...tuple, points };
  const size = (t: TupleVariation) => packPoints(t.points).length + packTuple(t).length;
  return size(optimized) < size(tuple) ? optimized : tuple;
}

const peakOf = (support: Support, axes: string[]) => axes.map((axis) => support[axis]?.[1] ?? 0);

/** Whether a region is not the one its peak implies: from the default to the peak and on. */
function isIntermediate(support: Support): boolean {
  return Object.values(support).some(([lower, peak, upper]) => lower !== Math.min(peak, 0) || upper !== Math.max(peak, 0));
}

/** Peaks that more than one tuple has, the most used first. */
function sharedPeaks(variations: TupleVariation[][], axes: string[]): number[][] {
  const uses = new Map<string, { peak: number[]; count: number }>();
  for (const { support } of variations.flat()) {
    const peak = peakOf(support, axes);
    const use = uses.get(peak.join()) ?? { peak, count: 0 };
    use.count++;
    uses.set(peak.join(), use);
  }
  const shared = [...uses.values()].filter(({ count }) => count > 1).sort((a, b) => b.count - a.count);
  return shared.slice(0, MAX_SHARED_TUPLES).map(({ peak }) => peak);
}

/** The packed point numbers of each tuple, and the ones worth writing once for the glyph (the first of equals, as in fontTools). */
function pointNumbers(tuples: TupleVariation[]): { own: number[][]; shared: number[] } {
  const own = tuples.map(({ points }) => packPoints(points));
  const uses = new Map<string, { bytes: number[]; count: number }>();
  for (const bytes of own) {
    const use = uses.get(bytes.join()) ?? { bytes, count: 0 };
    use.count++;
    uses.set(bytes.join(), use);
  }
  const saving = ({ bytes, count }: { bytes: number[]; count: number }) => bytes.length * (count - 1);
  const best = [...uses.values()].reduce((a, b) => (saving(b) > saving(a) ? b : a));
  return { own, shared: best.bytes };
}

/** The headers of the variations and their data, for gvar and cvar. */
function encodeTuples(tuples: TupleVariation[], axes: string[], sharedIndex: ReadonlyMap<string, number>): { headers: Uint8Array; data: Uint8Array } {
  if (tuples.length > MAX_GLYPH_TUPLES) throw new RangeError(`a glyph has ${tuples.length} variations, more than gvar allows`);
  const { own, shared } = pointNumbers(tuples);
  const headers = new BinaryWriter(64);
  const data: Uint8Array[] = [Uint8Array.from(shared)];
  tuples.forEach((tuple, i) => {
    const { support } = tuple;
    const peak = peakOf(support, axes);
    const sharedPeak = sharedIndex.get(peak.join());
    const privatePoints = own[i].join() !== shared.join();
    const body = Uint8Array.from([...(privatePoints ? own[i] : []), ...packTuple(tuple)]);
    if (body.length > 0xffff) throw new RangeError("a glyph variation is larger than 64 KB");
    data.push(body);
    const intermediate = isIntermediate(support);
    headers.uint16(body.length);
    headers.uint16((sharedPeak ?? TUPLE.embeddedPeak) | (intermediate ? TUPLE.intermediate : 0) | (privatePoints ? TUPLE.privatePoints : 0));
    if (sharedPeak === undefined) for (const p of peak) headers.f2dot14(p);
    if (intermediate) for (const end of [0, 2]) for (const axis of axes) headers.f2dot14(support[axis]?.[end] ?? 0);
  });
  return { headers: headers.toUint8Array(), data: concatBytes(data) };
}

function encodeGlyphVariations(tuples: TupleVariation[], axes: string[], sharedIndex: ReadonlyMap<string, number>): Uint8Array {
  if (tuples.length === 0) return new Uint8Array(0);
  const { headers, data } = encodeTuples(tuples, axes, sharedIndex);
  const w = new BinaryWriter(4);
  w.uint16(SHARED_POINTS | tuples.length).uint16(4 + headers.length).bytes(headers).bytes(data);
  if (w.length % 2) w.uint8(0);
  return w.toUint8Array();
}

/** The cvar table: how the control values of the hints change, one list of deltas for each region. */
export function encodeCvar(variations: { support: Support; deltas: number[] }[], axes: string[]): Uint8Array {
  const { headers, data } = encodeTuples(variations.map((own) => ({ ...own, points: null, isSingle: true })), axes, new Map());
  return new BinaryWriter(8 + headers.length + data.length).uint16(1).uint16(0).uint16(SHARED_POINTS | variations.length).uint16(8 + headers.length).bytes(headers).bytes(data).toUint8Array();
}

/** `variations` lists the tuples of each glyph, in glyph ID order. */
export function encodeGvar(variations: TupleVariation[][], axes: string[]): Uint8Array {
  const shared = sharedPeaks(variations, axes);
  const sharedIndex = new Map(shared.map((peak, i) => [peak.join(), i]));
  const glyphs = variations.map((tuples) => encodeGlyphVariations(tuples, axes, sharedIndex));

  const sharedOffset = 20 + (glyphs.length + 1) * 4;
  const w = new BinaryWriter(sharedOffset + shared.length * axes.length * 2);
  w.uint16(1).uint16(0).uint16(axes.length).uint16(shared.length).uint32(sharedOffset);
  w.uint16(glyphs.length).uint16(1); // flags: 32-bit offsets
  w.uint32(sharedOffset + shared.length * axes.length * 2);
  let offset = 0;
  w.uint32(offset);
  for (const glyph of glyphs) w.uint32((offset += glyph.length));
  for (const peak of shared) for (const p of peak) w.f2dot14(p);
  return concatBytes([w.toUint8Array(), ...glyphs]);
}
