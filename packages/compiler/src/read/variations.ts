/** Where the masters of a variable font are, and what its tables add at a place of the design space. */
import type { DesignAxis, FontInstance } from "@ductus/shared";
import { OutOfBounds, type View } from "../validate/context.js";
import { at as itemAt } from "./present.js";

/** A place in the design space: a value from -1 to 1 for every axis, in fvar order. */
export type Place = readonly number[];

/** The extent of a delta set on every axis: start, peak and end. */
export type Region = readonly (readonly [number, number, number])[];

const f2dot14 = (t: View, at: number) => t.i16(at) / 16384;
const fixed = (t: View, at: number) => t.i32(at) / 65536;

/** How much of a delta set counts at `place`. */
export function scalarAt(region: Region, place: Place): number {
  let scalar = 1;
  for (const [i, [start, peak, end]] of region.entries()) {
    if (peak === 0 || start > peak || peak > end || (start < 0 && end > 0)) continue;
    const v = place[i] ?? 0;
    if (v === peak) continue;
    if (v <= start || v >= end) return 0;
    scalar *= v < peak ? (v - start) / (peak - start) : (end - v) / (end - peak);
  }
  return scalar;
}

export interface FontAxes {
  axes: DesignAxis[];
  instances: FontInstance[];
  /** From a value of -1 to 1 to the one that the user of the font sees. */
  userValue(axis: number, normalized: number): number;
  /** One axis moves another (avar 2), which a project cannot hold. */
  hasLinkedAxes: boolean;
}

/** The pairs of an avar segment map as [from, to]. */
function segmentMaps(avar: View | undefined, count: number): [number, number][][] {
  const maps: [number, number][][] = [];
  if (!avar) return maps;
  for (let i = 0, at = 8; i < count; i++) {
    const pairs = avar.u16(at);
    at += 2;
    avar.checkCount(at, pairs, 4);
    maps.push(Array.from({ length: pairs }, (_, p) => [f2dot14(avar, at + p * 4), f2dot14(avar, at + p * 4 + 2)]));
    at += pairs * 4;
  }
  return maps;
}

/** The value that `map` turns into `value`. */
function beforeMap(map: [number, number][], value: number): number {
  for (const [i, [fromB, toB]] of map.entries()) {
    const before = map[i - 1];
    if (!before) continue;
    const [fromA, toA] = before;
    if (value >= toA && value <= toB && toB > toA) return fromA + ((value - toA) / (toB - toA)) * (fromB - fromA);
  }
  return value;
}

export function readAxes(
  fvar: View,
  avar: View | undefined,
  nameOf: (id: number) => string | undefined,
  localizedOf?: (id: number) => Record<string, string> | undefined
): FontAxes {
  const start = fvar.u16(4);
  const count = fvar.u16(8);
  const axisSize = fvar.u16(10);
  if (axisSize < 20) throw new OutOfBounds();
  fvar.checkCount(start, count, axisSize);
  const axes = Array.from({ length: count }, (_, i): DesignAxis => {
    const at = start + i * axisSize;
    const tag = String.fromCharCode(fvar.u8(at), fvar.u8(at + 1), fvar.u8(at + 2), fvar.u8(at + 3));
    const nameId = fvar.u16(at + 18);
    const localized = localizedOf?.(nameId);
    return {
      tag,
      name: nameOf(nameId) ?? tag,
      ...(localized && Object.keys(localized).length > 0 && { localizedNames: localized }),
      min: fixed(fvar, at + 4),
      default: fixed(fvar, at + 8),
      max: fixed(fvar, at + 12),
    };
  });
  const instancesAt = start + count * axisSize;
  const instanceCount = fvar.u16(12);
  const instanceSize = fvar.u16(14);
  if (instanceCount > 0 && instanceSize < 4 + count * 4) throw new OutOfBounds();
  fvar.checkCount(instancesAt, instanceCount, instanceSize);
  const instances = Array.from({ length: instanceCount }, (_, i): FontInstance => {
    const at = instancesAt + i * instanceSize;
    const nameId = fvar.u16(at);
    const localized = localizedOf?.(nameId);
    const postscriptName = instanceSize >= count * 4 + 6 ? nameOf(fvar.u16(at + 4 + count * 4)) : undefined;
    return {
      name: nameOf(nameId) ?? `Instance ${i + 1}`,
      ...(localized && Object.keys(localized).length > 0 && { localizedNames: localized }),
      ...(postscriptName && { postscriptName }),
      location: Object.fromEntries(axes.map(({ tag }, a) => [tag, fixed(fvar, at + 4 + a * 4)])),
    };
  });
  const maps = segmentMaps(avar, count);
  axes.forEach((axis, i) => {
    if (maps[i]?.some(([from, to]) => from !== to)) axis.map = maps[i];
  });
  return {
    axes,
    instances,
    hasLinkedAxes: (avar?.u16(0) ?? 1) > 1,
    userValue(axis, normalized) {
      const { min, default: standard, max } = itemAt(axes, axis);
      const v = beforeMap(maps[axis] ?? [], normalized);
      return Math.round((standard + (v < 0 ? v * (standard - min) : v * (max - standard))) * 100) / 100;
    },
  };
}

/** An ItemVariationStore. */
export class VariationStore {
  readonly regions: Region[];
  private readonly data: number[];

  constructor(private readonly t: View) {
    const list = t.u32(2);
    const axisCount = t.u16(list);
    const regionCount = t.u16(list + 2);
    t.checkCount(list + 4, regionCount * axisCount, 6);
    this.regions = Array.from({ length: regionCount }, (_, r) =>
      Array.from({ length: axisCount }, (_, a) => {
        const at = list + 4 + (r * axisCount + a) * 6;
        return [f2dot14(t, at), f2dot14(t, at + 2), f2dot14(t, at + 4)] as const;
      })
    );
    const dataCount = t.u16(6);
    t.checkCount(8, dataCount, 4);
    this.data = Array.from({ length: dataCount }, (_, i) => t.u32(8 + i * 4));
  }

  /** How much each region of VarData `outer` counts at `place`. */
  scalars(outer: number, place: Place): number[] {
    const at = this.data[outer];
    if (at === undefined || at === 0) return [];
    const count = this.t.u16(at + 4);
    this.t.checkCount(at + 6, count, 2);
    return Array.from({ length: count }, (_, i) => scalarAt(this.regions[this.t.u16(at + 6 + i * 2)] ?? [], place));
  }

  delta(outer: number, inner: number, place: Place): number {
    const at = this.data[outer];
    if (at === undefined || at === 0 || inner >= this.t.u16(at)) return 0;
    const wordCount = this.t.u16(at + 2) & 0x7fff;
    const isLong = (this.t.u16(at + 2) & 0x8000) !== 0;
    const scalars = this.scalars(outer, place);
    if (wordCount > scalars.length) return 0;
    const [wide, narrow] = isLong ? [4, 2] : [2, 1];
    const row = at + 6 + scalars.length * 2 + inner * (wordCount * wide + (scalars.length - wordCount) * narrow);
    return scalars.reduce((sum, scalar, i) => {
      if (scalar === 0) return sum;
      const cell = row + Math.min(i, wordCount) * wide + Math.max(0, i - wordCount) * narrow;
      const size = i < wordCount ? wide : narrow;
      const value = size === 4 ? this.t.i32(cell) : size === 2 ? this.t.i16(cell) : (this.t.u8(cell) << 24) >> 24;
      return sum + scalar * value;
    }, 0);
  }
}

/** What HVAR adds to the advance widths. */
export function advanceDeltas(hvar: View, map = hvar.u32(8)): (gid: number, place: Place) => number {
  const store = new VariationStore(hvar.part(hvar.u32(4), hvar.length - hvar.u32(4)));
  if (map === 0) return (gid, place) => store.delta(0, gid, place);
  const isLong = hvar.u8(map) === 1;
  const format = hvar.u8(map + 1);
  const count = isLong ? hvar.u32(map + 2) : hvar.u16(map + 2);
  const size = ((format >> 4) & 3) + 1;
  const innerBits = (format & 0x0f) + 1;
  return (gid, place) => {
    if (count === 0) return 0;
    const at = map + (isLong ? 6 : 4) + Math.min(gid, count - 1) * size;
    let entry = 0;
    for (let i = 0; i < size; i++) entry = entry * 256 + hvar.u8(at + i);
    const inner = entry % 2 ** innerBits;
    return store.delta((entry - inner) / 2 ** innerBits, inner, place);
  };
}

/** Font-wide metric deltas from MVAR, keyed by four-letter value tag. */
export function metricDeltas(mvar: View): (tag: string, place: Place) => number {
  if (!mvar.has(0, 12)) return () => 0;
  const recordSize = mvar.u16(6);
  const count = mvar.u16(8);
  const storeAt = mvar.u16(10);
  if (recordSize < 8 || storeAt === 0 || storeAt >= mvar.length) return () => 0;
  const store = new VariationStore(mvar.part(storeAt, mvar.length - storeAt));
  const records = new Map<string, readonly [number, number]>();
  for (let i = 0; i < count; i++) {
    const at = 12 + i * recordSize;
    if (!mvar.has(at, 8)) break;
    const tag = String.fromCharCode(mvar.u8(at), mvar.u8(at + 1), mvar.u8(at + 2), mvar.u8(at + 3));
    records.set(tag, [mvar.u16(at + 4), mvar.u16(at + 6)]);
  }
  return (tag, place) => {
    const entry = records.get(tag);
    return entry ? store.delta(entry[0], entry[1], place) : 0;
  };
}
