/** ItemVariationStore, and the HVAR and MVAR tables that point into one. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { u16 } from "../otl/layout.js";
import type { RegionDelta, Support } from "./model.js";

/** The tent of an axis that a region does not depend on. */
const FULL_AXIS = [0, 0, 0] as const;

/** Items per VarData subtable. */
const VAR_DATA_ITEMS = 0xffff;

/** Where row `index` of a store is, as a VariationIndex: (outer << 16) | inner. */
export function variationIndex(index: number): number {
  return Math.floor(index / VAR_DATA_ITEMS) * 0x10000 + (index % VAR_DATA_ITEMS);
}

/** Identifies a region by its extent on every axis. */
export function regionKey(support: Support, axes: string[]): string {
  return axes.map((axis) => (support[axis] ?? FULL_AXIS).join(":")).join("|");
}

function encodeRegionList(regions: Support[], axes: string[]): Uint8Array {
  const w = new BinaryWriter(4 + regions.length * axes.length * 6);
  w.uint16(axes.length).uint16(u16(regions.length, "variation region count"));
  for (const region of regions) {
    for (const axis of axes) for (const v of region[axis] ?? FULL_AXIS) w.f2dot14(v);
  }
  return w.toUint8Array();
}

/** VarData in which every row has a delta for every region. */
function encodeVarData(rows: number[][], regionCount: number): Uint8Array {
  const long = rows.some((row) => row.some((v) => v < -32768 || v > 32767));
  const w = new BinaryWriter(6 + regionCount * 2 + rows.length * regionCount * (long ? 4 : 2));
  w.uint16(rows.length).uint16((long ? 0x8000 : 0) | regionCount).uint16(regionCount);
  for (let i = 0; i < regionCount; i++) w.uint16(i);
  for (const row of rows) for (const v of row) (long ? w.int32(v) : w.int16(v));
  return w.toUint8Array();
}

/** An ItemVariationStore without rows, as CFF2 has it: each part names the regions that its glyphs blend. */
export function encodeRegionStore(parts: readonly (readonly Support[])[], axes: string[]): Uint8Array {
  const regions = new Map<string, { index: number; support: Support }>();
  for (const support of parts.flat()) {
    const key = regionKey(support, axes);
    if (!regions.has(key)) regions.set(key, { index: regions.size, support });
  }
  const varData = parts.map((supports) => {
    const w = new BinaryWriter(6 + supports.length * 2).uint16(0).uint16(0).uint16(supports.length);
    for (const support of supports) w.uint16(regions.get(regionKey(support, axes))!.index);
    return w.toUint8Array();
  });
  return joinStore(encodeRegionList([...regions.values()].map(({ support }) => support), axes), varData);
}

function joinStore(regionList: Uint8Array, varData: readonly Uint8Array[]): Uint8Array {
  const headerSize = 8 + varData.length * 4;
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint32(headerSize).uint16(u16(varData.length, "VarData count"));
  let next = headerSize + regionList.length;
  for (const data of varData) {
    w.uint32(next);
    next += data.length;
  }
  return concatBytes([w.toUint8Array(), regionList, ...varData]);
}

/** An ItemVariationStore whose row i, found at variationIndex(i), holds the deltas of `rows[i]`. */
export function encodeItemVariationStore(rows: RegionDelta[][], axes: string[]): Uint8Array {
  const regions = new Map<string, { index: number; support: Support }>();
  for (const { support } of rows.flat()) {
    const key = regionKey(support, axes);
    if (!regions.has(key)) regions.set(key, { index: regions.size, support });
  }
  const matrix = rows.map((row) => {
    const values = new Array<number>(regions.size).fill(0);
    for (const { support, delta } of row) values[regions.get(regionKey(support, axes))!.index] += delta;
    return values;
  });
  const varData: Uint8Array[] = [];
  for (let i = 0; i === 0 || i < matrix.length; i += VAR_DATA_ITEMS) {
    varData.push(encodeVarData(matrix.slice(i, i + VAR_DATA_ITEMS), regions.size));
  }

  return joinStore(encodeRegionList([...regions.values()].map(({ support }) => support), axes), varData);
}

/** HVAR with the advance deltas of each glyph; glyph IDs are row numbers. */
export function encodeHvar(advances: RegionDelta[][], axes: string[]): Uint8Array {
  const headerSize = 20;
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(0).uint32(headerSize).zeros(12); // no advance, left or right side bearing mapping
  return concatBytes([w.toUint8Array(), encodeItemVariationStore(advances, axes)]);
}

/** VVAR: how advance heights change, by glyph, and for PostScript outlines the vertical origins. */
export function encodeVvar(heights: RegionDelta[][], origins: RegionDelta[][] | null, axes: string[]): Uint8Array {
  const headerSize = 24;
  const map = new BinaryWriter(4 + (origins?.length ?? 0) * 4);
  // The rows of the origins come after those of the heights
  if (origins) {
    map.uint8(0).uint8(0x3f).uint16(origins.length); // entries of four bytes, sixteen bits for each part
    origins.forEach((_, i) => map.uint32(variationIndex(heights.length + i)));
  }
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(0).uint32(headerSize + map.length).zeros(12).uint32(origins ? headerSize : 0);
  return concatBytes([w.toUint8Array(), map.toUint8Array(), encodeItemVariationStore([...heights, ...(origins ?? [])], axes)]);
}

/** MVAR value records, sorted by tag, each pointing at its row of the store. */
export function encodeMvar(records: { tag: string; deltas: RegionDelta[] }[], axes: string[]): Uint8Array {
  const sorted = [...records].sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const headerSize = 12 + sorted.length * 8;
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(0).uint16(0).uint16(8).uint16(sorted.length).uint16(headerSize);
  sorted.forEach(({ tag }, i) => w.tag(tag).uint32(variationIndex(i)));
  return concatBytes([w.toUint8Array(), encodeItemVariationStore(sorted.map(({ deltas }) => deltas), axes)]);
}
