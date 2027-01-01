/** GPOS pair positioning: glyph pairs (format 1) and class pairs (format 2). */
import { BinaryWriter, concatBytes } from "../binary.js";
import { encodeClassDef, encodeCoverage, type CoverageEncoder } from "./coverage.js";
import { offsetsFrom, splitBySize, u16 } from "./layout.js";
import { valueBytes, valueFormat, writeValue, X_ADVANCE, X_ADVANCE_DEVICE, X_PLACEMENT_DEVICE, Y_ADVANCE, Y_ADVANCE_DEVICE, Y_PLACEMENT_DEVICE, type ValueRecord, type ValueVariation } from "./values.js";

/**
 * A value of a pair as feaLib makes it: null when none is given or it is
 * <NULL>; otherwise the fields that are not zero, or the x advance alone when
 * all are zero. A subtable's value format is the union of its values' formats,
 * and a second value format other than 0 makes the shaper skip the second
 * glyph. `vary` is the VariationIndex of an x advance that differs between
 * masters; its format has X_ADVANCE_DEVICE, and X_PLACEMENT_DEVICE as well
 * where the placement goes along with it, from right to left.
 */
export type PairValue = { format: number; v: ValueRecord; vary?: number | ValueVariation | undefined } | null;

export function pairValue(v: ValueRecord, vertical = false, vary?: ValueVariation): PairValue {
  return { format: valueFormat(v, vary) || (vertical ? Y_ADVANCE : X_ADVANCE), v, ...(vary && { vary }) };
}

/** The values of a pair's first and second glyph. */
export interface PairValues {
  v1: PairValue;
  v2: PairValue;
}

export interface GlyphPair extends PairValues {
  first: number;
  second: number;
}

/** A value for every pair of a glyph in `left` and one in `right`, both sorted. */
export interface ClassPair extends PairValues {
  left: number[];
  right: number[];
}

/** The value formats of a subtable's first and second glyphs. */
interface Formats {
  f1: number;
  f2: number;
}

const pairBytes = ({ f1, f2 }: Formats) => valueBytes(f1) + valueBytes(f2);

/** VariationIndex tables behind a table that points at them; equal ones are stored once. */
class DeviceTables {
  private readonly offsets = new Map<number, number>();
  private readonly w = new BinaryWriter(64);

  /** `start` is where these tables begin, from the start of the table that points at them. */
  constructor(private readonly start: number) {}

  offset(index: number): number {
    const known = this.offsets.get(index);
    if (known !== undefined) return known;
    const at = u16(this.start + this.w.length, "VariationIndex offset");
    this.w.uint16(index >>> 16).uint16(index & 0xffff).uint16(0x8000);
    this.offsets.set(index, at);
    return at;
  }

  get bytes(): Uint8Array {
    return this.w.toUint8Array();
  }
}
/** Bytes of a VariationIndex table. */
const DEVICE_BYTES = 6;

const DEVICE_FIELDS = [X_PLACEMENT_DEVICE, Y_PLACEMENT_DEVICE, X_ADVANCE_DEVICE, Y_ADVANCE_DEVICE] as const;

function writePairValues(w: BinaryWriter, { f1, f2 }: Formats, values: PairValues | undefined, devices: DeviceTables): void {
  const writeDevices = (f: number, pv: PairValue | undefined) => {
    DEVICE_FIELDS.forEach((field, idx) => {
      if (!(f & field)) return;
      const vary = pv?.vary;
      const index =
        vary === undefined
          ? undefined
          : typeof vary === "number"
            ? (pv!.format & field) ? vary : undefined
            : vary[idx as 0 | 1 | 2 | 3];
      w.uint16(index === undefined ? 0 : devices.offset(index));
    });
  };
  writeValue(w, f1, values?.v1?.v);
  writeDevices(f1, values?.v1);
  writeValue(w, f2, values?.v2?.v);
  writeDevices(f2, values?.v2);
}

function formatsOf(pairs: Iterable<PairValues>): Formats {
  let f1 = 0;
  let f2 = 0;
  for (const { v1, v2 } of pairs) {
    f1 |= v1?.format ?? 0;
    f2 |= v2?.format ?? 0;
  }
  return { f1, f2 };
}

function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/**
 * PairPos format 1 subtables, one run per pair of value formats (as feaLib's
 * buildPairPosGlyphs groups them), each split to keep offsets within 16 bits.
 * Subtables of a lookup are tried in order until one has the pair, so the
 * split does not change the result.
 */
export function encodeGlyphPairs(pairs: Iterable<GlyphPair>, coverage: CoverageEncoder = encodeCoverage): Uint8Array[] {
  const runs = [...groupBy(pairs, (p) => `${p.v1?.format ?? 0},${p.v2?.format ?? 0}`).values()]
    .map((run) => ({ run, formats: formatsOf(run) }))
    .sort((a, b) => a.formats.f1 - b.formats.f1 || a.formats.f2 - b.formats.f2);
  return runs.flatMap(({ run, formats }) => encodePairSets(run, formats, coverage));
}

function encodePairSets(pairs: GlyphPair[], formats: Formats, coverage: CoverageEncoder): Uint8Array[] {
  const sets = [...groupBy(pairs, (p) => p.first)]
    .sort((a, b) => a[0] - b[0])
    .map(([first, set]) => {
      const size = 2 + set.length * (2 + pairBytes(formats));
      const devices = new DeviceTables(size);
      const w = new BinaryWriter(size);
      w.uint16(u16(set.length, "PairSet pair count"));
      for (const pair of set.sort((a, b) => a.second - b.second)) {
        w.uint16(pair.second);
        writePairValues(w, formats, pair, devices);
      }
      return { first, table: concatBytes([w.toUint8Array(), devices.bytes]) };
    });
  // Per first glyph: an offset, a coverage entry and its PairSet.
  return splitBySize(sets, ({ table }) => 4 + table.length, 14).map((group) => {
    const covered = coverage(group.map(({ first }) => first));
    const tables = group.map(({ table }) => table);
    const headerSize = 10 + group.length * 2;
    const w = new BinaryWriter(headerSize);
    w.uint16(1).uint16(headerSize).uint16(formats.f1).uint16(formats.f2).uint16(group.length);
    for (const offset of offsetsFrom(headerSize + covered.length, tables, "PairSet offset")) w.uint16(offset);
    return concatBytes([w.toUint8Array(), covered, ...tables]);
  });
}

/** A class matrix: the class of each first and second glyph, from 1, and the values where two classes meet. */
export interface ClassMatrix extends Formats {
  class1: ReadonlyMap<number, number>;
  class2: ReadonlyMap<number, number>;
  /** Number of second classes, class 0 (glyphs in no class) included. */
  class2Count: number;
  cell(class1: number, class2: number): PairValues | undefined;
}

/**
 * PairPos format 2. Large matrices are split by rows of the first class
 * definition: each subtable covers the glyphs of some left classes, renumbered
 * from 1, against every right class.
 */
export function encodeClassMatrix(matrix: ClassMatrix, coverage: CoverageEncoder = encodeCoverage): Uint8Array[] {
  const { class1, class2, class2Count } = matrix;
  if (class1.size === 0 || class2Count <= 1) return [];
  const rows = [...groupBy(class1, ([, cls]) => cls)].map(([cls, members]) => ({ cls, glyphs: members.map(([gid]) => gid) }));
  rows.sort((a, b) => a.cls - b.cls);
  const classDef2 = encodeClassDef(class2);
  const rowBytes = class2Count * pairBytes(matrix);
  // Per left class: its matrix row, and a coverage entry plus a ClassDef range
  // for each of its glyphs. ClassDef2 goes last, so only its start must fit.
  const deviceBytes = matrix.f1 & (X_ADVANCE_DEVICE | Y_ADVANCE_DEVICE) ? class2Count * DEVICE_BYTES : 0;
  return splitBySize(rows, ({ glyphs }) => rowBytes + deviceBytes + glyphs.length * 8, 16 + 8 + rowBytes).map((group) => {
    const local = new Map(group.flatMap(({ glyphs }, i) => glyphs.map((gid) => [gid, i + 1] as const)));
    const parts = [coverage([...local.keys()]), encodeClassDef(local), classDef2];
    const class1Count = group.length + 1;
    const headerSize = 16 + class1Count * rowBytes;
    const devices = new DeviceTables(headerSize);
    const cells = new BinaryWriter(headerSize);
    // Row 0, for covered glyphs in no left class, does not occur: all zeros.
    cells.zeros(rowBytes);
    for (const { cls } of group) {
      for (let c2 = 0; c2 < class2Count; c2++) writePairValues(cells, matrix, matrix.cell(cls, c2), devices);
    }
    const [coverageAt, classDef1At, classDef2At] = offsetsFrom(headerSize + devices.bytes.length, parts, "PairPos class table offset");
    const w = new BinaryWriter(16);
    w.uint16(2).uint16(coverageAt).uint16(matrix.f1).uint16(matrix.f2).uint16(classDef1At).uint16(classDef2At);
    w.uint16(u16(class1Count, "class1Count")).uint16(u16(class2Count, "class2Count"));
    return concatBytes([w.toUint8Array(), cells.toUint8Array(), devices.bytes, ...parts]);
  });
}

/** Partition of the glyphs in `sets`: glyphs that belong to the same sets share a class, numbered from 1. */
function classify(sets: number[][]): Map<number, number> {
  const memberOf = new Map<number, number[]>();
  sets.forEach((set, i) => {
    for (const gid of set) {
      const list = memberOf.get(gid);
      if (list) list.push(i);
      else memberOf.set(gid, [i]);
    }
  });
  const classIds = new Map<string, number>();
  const classes = new Map<number, number>();
  for (const [gid, list] of [...memberOf].sort((a, b) => a[0] - b[0])) {
    const key = list.join(",");
    const cls = classIds.get(key) ?? classIds.size + 1;
    classIds.set(key, cls);
    classes.set(gid, cls);
  }
  return classes;
}

interface Cell extends PairValues {
  c1: number;
  c2: number;
}

/** The classes that `rules` split the glyphs into, and for each pair of classes the first rule that covers it. */
function refine(rules: ClassPair[]) {
  const class1 = classify(rules.map((r) => r.left));
  const class2 = classify(rules.map((r) => r.right));
  const cells = new Map<string, Cell>();
  const classesOf = (glyphs: number[], classes: Map<number, number>) => new Set(glyphs.map((gid) => classes.get(gid)!));
  for (const { left, right, v1, v2 } of rules) {
    const rightClasses = classesOf(right, class2);
    for (const c1 of classesOf(left, class1)) {
      for (const c2 of rightClasses) {
        const key = `${c1},${c2}`;
        if (!cells.has(key)) cells.set(key, { c1, c2, v1, v2 });
      }
    }
  }
  return { class1, class2, cells };
}

/** One class subtable for `rules` (feaLib's buildPairPosClassesSubtable). */
function encodeClassRules(rules: ClassPair[], format2?: number): Uint8Array[] {
  const { class1, class2, cells } = refine(rules);
  const { f1, f2 } = formatsOf(rules);
  return encodeClassMatrix({
    class1,
    class2,
    class2Count: new Set(class2.values()).size + 1,
    cell: (c1, c2) => cells.get(`${c1},${c2}`),
    f1,
    f2: format2 ?? f2,
  });
}

const setKey = (glyphs: number[]) => glyphs.join(",");

/** Class rules whose left sets, and whose right sets, are each equal or disjoint, so that they are classes. */
class Batch {
  private readonly leftSets = new Set<string>();
  private readonly rightSets = new Set<string>();
  readonly leftGlyphs = new Set<number>();
  private readonly rightGlyphs = new Set<number>();
  private readonly byPair = new Map<string, ClassPair>();

  get rules(): ClassPair[] {
    return [...this.byPair.values()];
  }

  accepts({ left, right }: ClassPair): boolean {
    return (
      (this.leftSets.has(setKey(left)) || left.every((g) => !this.leftGlyphs.has(g))) &&
      (this.rightSets.has(setKey(right)) || right.every((g) => !this.rightGlyphs.has(g)))
    );
  }

  /** A repeated pair of classes takes the later value, in the earlier place. */
  add(pair: ClassPair): void {
    const left = setKey(pair.left);
    const right = setKey(pair.right);
    this.leftSets.add(left);
    this.rightSets.add(right);
    for (const g of pair.left) this.leftGlyphs.add(g);
    for (const g of pair.right) this.rightGlyphs.add(g);
    this.byPair.set(`${left}|${right}`, pair);
  }
}

/** Consecutive rules, a new batch starting where a rule overlaps a different class. */
function batchRules(rules: readonly ClassPair[]): Batch[] {
  const batches: Batch[] = [];
  for (const rule of rules) {
    let batch = batches[batches.length - 1];
    if (!batch || !batch.accepts(rule)) {
      batch = new Batch();
      batches.push(batch);
    }
    batch.add(rule);
  }
  return batches;
}

/** Batches connected by shared first glyphs, in order of their first batch. */
function connectedBatches(batches: Batch[]): Batch[][] {
  const parent = batches.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const owner = new Map<number, number>();
  batches.forEach((batch, i) => {
    for (const gid of batch.leftGlyphs) {
      const other = owner.get(gid) ?? i;
      owner.set(gid, other);
      const a = root(i);
      const b = root(other);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  });
  return [...groupBy(batches.entries(), ([i]) => root(i)).values()].map((group) => group.map(([, batch]) => batch));
}

function membersByClass(classes: Map<number, number>): Map<number, number[]> {
  const members = groupBy(classes, ([, cls]) => cls);
  return new Map([...members].map(([cls, list]) => [cls, list.map(([gid]) => gid)]));
}

/**
 * Batches whose first glyphs overlap, repartitioned into refined classes as
 * feaLib's buildOverlappingSubtables_ does: a batch's empty cells would hide
 * the rules of the next. The first rule for a class pair wins, and each first
 * glyph keeps the second value format of the first batch it was in, since a
 * second format other than 0 consumes the second glyph.
 */
function encodeOverlapping(batches: Batch[]): Uint8Array[] {
  const { class1, class2, cells } = refine(batches.flatMap((b) => b.rules));
  const members1 = membersByClass(class1);
  const members2 = membersByClass(class2);
  const secondFormat = new Map<number, number>();
  for (const batch of batches) {
    const { f2 } = formatsOf(batch.rules);
    for (const gid of batch.leftGlyphs) if (!secondFormat.has(gid)) secondFormat.set(gid, f2);
  }

  const exceptions: GlyphPair[] = [];
  const oneSided: ClassPair[] = [];
  const twoSided: ClassPair[] = [];
  let twoSidedFormat = 0;
  for (const { c1, c2, v1, v2 } of cells.values()) {
    const left = members1.get(c1)!;
    const right = members2.get(c2)!;
    const format = secondFormat.get(left[0]) ?? 0;
    if (format) {
      twoSided.push({ left, right, v1, v2 });
      twoSidedFormat |= format | (v2?.format ?? 0);
      continue;
    }
    oneSided.push({ left, right, v1, v2: null });
    if (v2) for (const first of left) for (const second of right) exceptions.push({ first, second, v1, v2 });
  }
  return [
    ...encodeGlyphPairs(exceptions),
    ...(oneSided.length > 0 ? encodeClassRules(oneSided, 0) : []),
    ...(twoSided.length > 0 ? encodeClassRules(twoSided, twoSidedFormat) : []),
  ];
}

/**
 * The subtables of a pair positioning lookup: glyph pairs first, then class
 * pairs as fontTools feaLib 4.69 builds them. What stands between two
 * `subtable;` statements stays apart: a letter that a subtable begins with is
 * not looked for in those after it, and that is what the statement is for.
 */
export function encodePairs(glyphPairs: Iterable<GlyphPair>, classPairs: ClassPair[], subtableBreaks?: readonly number[]): Uint8Array[] {
  const places = [0, ...(subtableBreaks ?? []), classPairs.length];
  const groups = places.slice(1).flatMap((end, i) => connectedBatches(batchRules(classPairs.slice(places[i], end))));
  return [
    ...encodeGlyphPairs(glyphPairs),
    ...groups.flatMap((group) => (group.length === 1 ? encodeClassRules(group[0].rules) : encodeOverlapping(group))),
  ];
}
