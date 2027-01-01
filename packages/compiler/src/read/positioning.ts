/** Kerning and anchors from GPOS, or from the older kern table, as the data that ../positioning builds them from. */
import type { GlyphAnchor, KerningClasses, KerningPair } from "@ductus/shared";
import type { View } from "../validate/context.js";
import { at as itemAt } from "./present.js";
import { list16, readClasses, readCoverage, type LayoutTable, type Lookup } from "./layout.js";

export interface Kerning {
  kerning: KerningPair[];
  kerningClasses: KerningClasses;
}

const LOOKUP = { pair: 2, cursive: 3, markToBase: 4, markToLigature: 5, markToMark: 6 } as const;
/** Fonts of Indic scripts have the same kerning as dist, which programs do not let people switch off. */
const KERNING_TAGS = ["kern", "dist"];
/** Bits of a value format before the x advance, which is where kerning stands. */
const BEFORE_ADVANCE = 0x0003;
const ADVANCE = 0x0004;
const ADVANCE_DEVICE = 0x0040;
const BEFORE_Y_ADVANCE = 0x0007;
const Y_ADVANCE = 0x0008;
const Y_ADVANCE_DEVICE = 0x0080;

/** Lookup flags: glyphs that are not there for the lookup. */
const [IGNORE_BASES, IGNORE_LIGATURES, IGNORE_MARKS] = [0x0002, 0x0004, 0x0008];
/** Class pairs of one subtable, which has room for 32,768: more only fit where they are said to have no size. */
const MAX_KERN_CHECKS = 250_000;
/** Pairs of one lookup, over all of its subtables. */
const MAX_LOOKUP_CHECKS = 4_000_000;

const bits = (format: number) => {
  let count = 0;
  for (let rest = format; rest > 0; rest >>= 1) count += rest & 1;
  return count;
};

/**
 * Whether a pair lookup only moves letters closer or apart: by the advance of
 * the first, and its placement by as much where a script runs from right to left.
 */
export function isKerning({ type, flag, subtables }: Lookup): boolean {
  // Kerning here is between neighbors, or letters with marks between them
  if (type !== LOOKUP.pair || (flag & (IGNORE_BASES | IGNORE_LIGATURES)) !== 0) return false;
  let checked = 0;
  return subtables.every((t) => {
    const [first, second] = [t.u16(4), t.u16(6)];
    const [firstSize, secondSize] = [bits(first) * 2, bits(second) * 2];
    if ((second & 0xf) === 0 && (first & 0xf & ~ADVANCE) === 0) return true;
    const fields = [0, 1, 2, 3].filter((bit) => first & (1 << bit));
    const isPlain = (at: number) => {
      if (++checked > MAX_LOOKUP_CHECKS) return false;
      const value = [0, 0, 0, 0];
      fields.forEach((field, i) => (value[field] = t.i16(at + i * 2)));
      const own = bits(second & 0xf);
      for (let i = 0; i < own; i++) if (t.i16(at + firstSize + i * 2) !== 0) return false;
      return value[1] === 0 && value[3] === 0 && (value[0] === 0 || value[0] === value[2]);
    };
    const size = firstSize + secondSize;
    if (t.u16(0) === 1) {
      const sets = list16(t, 10, t.u16(8));
      for (const set of sets) {
        const pairCount = t.u16(set);
        if (!t.has(set + 2, pairCount * (2 + size))) return false;
        for (let p = 0; p < pairCount; p++) {
          if (!isPlain(set + 4 + p * (2 + size))) return false;
        }
      }
      return true;
    }
    const [leftCount, rightCount] = [t.u16(12), t.u16(14)];
    const total = leftCount * rightCount;
    if (size === 0) return true;
    if (total > MAX_KERN_CHECKS || !t.has(16, total * size)) return false;
    for (let i = 0; i < total; i++) {
      if (!isPlain(16 + i * size)) return false;
    }
    return true;
  });
}

/** Whether a pair lookup only adjusts vertical advance (YAdvance) for `vkrn`. */
export function isVerticalKerning({ type, flag, subtables }: Lookup): boolean {
  if (type !== LOOKUP.pair || (flag & (IGNORE_BASES | IGNORE_LIGATURES)) !== 0) return false;
  return subtables.every((t) => {
    const [first, second] = [t.u16(4), t.u16(6)];
    return (second & 0xf) === 0 && (first & 0xf & ~Y_ADVANCE) === 0;
  });
}

/** Whether vertical kerning differs between the masters of the font. */
export function verticalKerningVaries(gpos: LayoutTable): boolean {
  const used = new Set(gpos.uses.filter((use) => use.tag === "vkrn").flatMap((use) => use.lookups));
  return [...used].some((index) => {
    const lk = gpos.lookups[index];
    return Boolean(lk && isVerticalKerning(lk) && lk.subtables.some((t) => (t.u16(4) & Y_ADVANCE_DEVICE) !== 0));
  });
}

/** Reads vertical kerning pairs from `vkrn` lookups in GPOS. */
export function readVerticalKerning(gpos: LayoutTable, nameOf: (gid: number) => string, isMark: (gid: number) => boolean, deltaAt?: DeltaAt): Kerning {
  const glyphPairs = new Map<string, { left: number; right: number; lookup: number; value: number }>();
  const matrices: Matrix[] = [];
  const addPair = (left: number, right: number, value: number, lookup = 0) => {
    const key = `${lookup} ${left} ${right}`;
    const decided = matrices.some((matrix) => matrix.lookup === lookup && matrix.covered.has(left));
    if (!glyphPairs.has(key) && !decided) glyphPairs.set(key, { left, right, lookup, value });
  };
  const used = new Set(gpos.uses.filter((use) => use.tag === "vkrn").flatMap((use) => use.lookups));
  const vertLookups = [...used].sort((a, b) => a - b).flatMap((index) => {
    const lk = gpos.lookups[index];
    return lk && isVerticalKerning(lk) ? [lk] : [];
  });
  for (const [lookup, { flag, subtables }] of vertLookups.entries()) {
    const isUnseen = (gid: number) => (flag & IGNORE_MARKS) !== 0 && isMark(gid);
    for (const t of subtables) {
      const coverage = readCoverage(t, t.u16(2));
      const [first, second] = [t.u16(4), t.u16(6)];
      const advanceAt = bits(first & BEFORE_Y_ADVANCE) * 2;
      const deviceAt = bits(first & (Y_ADVANCE_DEVICE - 1)) * 2;
      const valueAt = (at: number, table: number) => {
        const value = first & Y_ADVANCE ? t.i16(at + advanceAt) : 0;
        const device = deltaAt && first & Y_ADVANCE_DEVICE ? t.u16(at + deviceAt) : 0;
        if (device === 0 || !t.has(table + device, 6) || t.u16(table + device + 4) !== 0x8000) return value;
        return Math.round(value + deltaAt!(t.u16(table + device), t.u16(table + device + 2)));
      };
      const [firstSize, secondSize] = [bits(first) * 2, bits(second) * 2];
      if (t.u16(0) === 1) {
        list16(t, 10, t.u16(8)).forEach((set, i) => {
          const left = coverage[i];
          if (left === undefined || isUnseen(left)) return;
          const size = 2 + firstSize + secondSize;
          const count = t.u16(set);
          t.checkCount(set + 2, count, size);
          for (let p = 0; p < count; p++) {
            const right = t.u16(set + 2 + p * size);
            if (!isUnseen(right)) addPair(left, right, valueAt(set + 4 + p * size, set), lookup);
          }
        });
      } else if (t.u16(0) === 2) {
        const leftCount = t.u16(12);
        const rightCount = t.u16(14);
        const size = firstSize + secondSize;
        if (leftCount * rightCount > MAX_KERN_CHECKS || (size > 0 && !t.has(16, leftCount * rightCount * size))) continue;
        matrices.push({
          lookup,
          covered: new Set(coverage.filter((gid) => !isUnseen(gid))),
          left: readClasses(t, t.u16(8)),
          right: new Map([...readClasses(t, t.u16(10))].filter(([gid]) => !isUnseen(gid))),
          value: (left, right) => (left < leftCount && right < rightCount ? valueAt(16 + (left * rightCount + right) * size, 0) : 0),
        });
      }
    }
  }
  const { pairs, kerningClasses } = classKerning(matrices, nameOf);
  const fromClasses = (left: number, right: number, except: ReadonlySet<number>) => {
    const done = new Set(except);
    return matrices.reduce((sum, matrix) => {
      if (done.has(matrix.lookup) || !matrix.covered.has(left)) return sum;
      done.add(matrix.lookup);
      return sum + matrix.value(matrix.left.get(left) ?? 0, matrix.right.get(right) ?? 0);
    }, 0);
  };
  const byPair = new Map<string, { left: number; right: number; value: number; lookups: Set<number> }>();
  for (const { left, right, lookup, value } of glyphPairs.values()) {
    const pair = byPair.get(`${left} ${right}`) ?? { left, right, value: 0, lookups: new Set() };
    pair.value += value;
    pair.lookups.add(lookup);
    byPair.set(`${left} ${right}`, pair);
  }
  const own = [...byPair.values()].flatMap(({ left, right, value, lookups }): KerningPair[] => {
    const total = value + fromClasses(left, right, lookups);
    if (total === 0 && fromClasses(left, right, new Set()) === 0) return [];
    return [{ left: nameOf(left), right: nameOf(right), value: total, exception: true }];
  });
  return { kerning: [...pairs, ...own], kerningClasses };
}

/** The lookups of a feature, in lookup order. */
function lookupsOf({ lookups, uses }: LayoutTable, tags: readonly string[], type: number): Lookup[] {
  const used = new Set(uses.filter((use) => tags.includes(use.tag)).flatMap((use) => use.lookups));
  return [...used].sort((a, b) => a - b).flatMap((index) => (lookups[index]?.type === type && (type !== LOOKUP.pair || isKerning(lookups[index])) ? [lookups[index]] : []));
}

/** A class pair subtable: the class of each glyph, and a value for each pair of them. */
interface Matrix {
  /** The lookup that it is in: of one lookup only the first subtable that covers a glyph counts, those of several add up. */
  lookup: number;
  covered: Set<number>;
  left: Map<number, number>;
  right: Map<number, number>;
  value(left: number, right: number): number;
}

/** What the variations of the font add to a value, at one place of the design space. */
export type DeltaAt = (outer: number, inner: number) => number;

/** Whether kerning differs between the masters of the font. */
export function kerningVaries(gpos: LayoutTable): boolean {
  return lookupsOf(gpos, KERNING_TAGS, LOOKUP.pair).some(({ subtables }) => subtables.some((t) => (t.u16(4) & ADVANCE_DEVICE) !== 0));
}

export function readKerning(gpos: LayoutTable, kern: View | undefined, nameOf: (gid: number) => string, isMark: (gid: number) => boolean, deltaAt?: DeltaAt): Kerning {
  const glyphPairs = new Map<string, { left: number; right: number; lookup: number; value: number }>();
  const matrices: Matrix[] = [];
  const addPair = (left: number, right: number, value: number, lookup = 0) => {
    const key = `${lookup} ${left} ${right}`;
    // Of one lookup the first subtable that has the pair counts, unless one with classes covers the glyph before
    const decided = matrices.some((matrix) => matrix.lookup === lookup && matrix.covered.has(left));
    if (!glyphPairs.has(key) && !decided) glyphPairs.set(key, { left, right, lookup, value });
  };

  for (const [lookup, { flag, subtables }] of lookupsOf(gpos, KERNING_TAGS, LOOKUP.pair).entries()) {
    /** A pair with a mark says nothing where the lookup does not see any. */
    const isUnseen = (gid: number) => (flag & IGNORE_MARKS) !== 0 && isMark(gid);
    for (const t of subtables) {
      const coverage = readCoverage(t, t.u16(2));
      const [first, second] = [t.u16(4), t.u16(6)];
      const advanceAt = bits(first & BEFORE_ADVANCE) * 2;
      const deviceAt = bits(first & (ADVANCE_DEVICE - 1)) * 2;
      /** `table` is where the offset of a device table counts from. */
      const valueAt = (at: number, table: number) => {
        const value = first & ADVANCE ? t.i16(at + advanceAt) : 0;
        const device = deltaAt && first & ADVANCE_DEVICE ? t.u16(at + deviceAt) : 0;
        if (device === 0 || !t.has(table + device, 6) || t.u16(table + device + 4) !== 0x8000) return value;
        return Math.round(value + deltaAt!(t.u16(table + device), t.u16(table + device + 2)));
      };
      const [firstSize, secondSize] = [bits(first) * 2, bits(second) * 2];
      if (t.u16(0) === 1) {
        list16(t, 10, t.u16(8)).forEach((set, i) => {
          const left = coverage[i];
          // Nothing leads to a set without a glyph
          if (left === undefined || isUnseen(left)) return;
          const size = 2 + firstSize + secondSize;
          const count = t.u16(set);
          t.checkCount(set + 2, count, size);
          for (let p = 0; p < count; p++) {
            const right = t.u16(set + 2 + p * size);
            if (!isUnseen(right)) addPair(left, right, valueAt(set + 4 + p * size, set), lookup);
          }
        });
      } else if (t.u16(0) === 2) {
        const leftCount = t.u16(12);
        const rightCount = t.u16(14);
        const size = firstSize + secondSize;
        if (leftCount * rightCount > MAX_KERN_CHECKS || (size > 0 && !t.has(16, leftCount * rightCount * size))) continue;
        matrices.push({
          lookup,
          covered: new Set(coverage.filter((gid) => !isUnseen(gid))),
          left: readClasses(t, t.u16(8)),
          right: new Map([...readClasses(t, t.u16(10))].filter(([gid]) => !isUnseen(gid))),
          value: (left, right) => (left < leftCount && right < rightCount ? valueAt(16 + (left * rightCount + right) * size, 0) : 0),
        });
      }
    }
  }
  if (glyphPairs.size === 0 && matrices.length === 0 && kern) readKernTable(kern, addPair);

  const { pairs, kerningClasses } = classKerning(matrices, nameOf);
  /** What the class subtables of the other lookups add to a pair of glyphs. */
  const fromClasses = (left: number, right: number, except: ReadonlySet<number>) => {
    const done = new Set(except);
    return matrices.reduce((sum, matrix) => {
      if (done.has(matrix.lookup) || !matrix.covered.has(left)) return sum;
      done.add(matrix.lookup);
      return sum + matrix.value(matrix.left.get(left) ?? 0, matrix.right.get(right) ?? 0);
    }, 0);
  };
  const byPair = new Map<string, { left: number; right: number; value: number; lookups: Set<number> }>();
  for (const { left, right, lookup, value } of glyphPairs.values()) {
    const pair = byPair.get(`${left} ${right}`) ?? { left, right, value: 0, lookups: new Set() };
    pair.value += value;
    pair.lookups.add(lookup);
    byPair.set(`${left} ${right}`, pair);
  }
  const own = [...byPair.values()].flatMap(({ left, right, value, lookups }): KerningPair[] => {
    const total = value + fromClasses(left, right, lookups);
    // A pair of zero only means something as an exception to a class pair
    if (total === 0 && fromClasses(left, right, new Set()) === 0) return [];
    return [{ left: nameOf(left), right: nameOf(right), value: total, exception: true }];
  });
  return { kerning: [...pairs, ...own], kerningClasses };
}

/**
 * Class pairs of several subtables as one set of classes. Glyphs that every
 * lookup treats alike make a class here: on the left those that the same
 * subtables decide on, with the same class in each; on the right those that
 * have the same class in all of them.
 */
function classKerning(matrices: Matrix[], nameOf: (gid: number) => string): { pairs: KerningPair[]; kerningClasses: KerningClasses } {
  const lefts = new Map<string, { rows: { matrix: number; cls: number }[]; glyphs: number[] }>();
  for (const gid of new Set(matrices.flatMap(({ covered }) => [...covered]))) {
    const seen = new Set<number>();
    const rows = matrices.flatMap(({ lookup, covered, left }, matrix) => {
      if (seen.has(lookup) || !covered.has(gid)) return [];
      seen.add(lookup);
      return [{ matrix, cls: left.get(gid) ?? 0 }];
    });
    const key = rows.map(({ matrix, cls }) => `${matrix}:${cls}`).join();
    const group = lefts.get(key) ?? { rows, glyphs: [] };
    group.glyphs.push(gid);
    lefts.set(key, group);
  }
  const rights = new Map<string, { classes: number[]; glyphs: number[] }>();
  for (const gid of new Set(matrices.flatMap(({ right }) => [...right.keys()]))) {
    const classes = matrices.map(({ right }) => right.get(gid) ?? 0);
    const group = rights.get(classes.join()) ?? { classes, glyphs: [] };
    group.glyphs.push(gid);
    rights.set(classes.join(), group);
  }

  const kerningClasses: KerningClasses = { left: {}, right: {} };
  /** Names a class after its plainest glyph. */
  const nameClass = (side: "left" | "right", glyphs: number[]) => {
    const members = glyphs.map(nameOf);
    const [plainest] = [...members].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
    const base = `@MMK_${side === "left" ? "L" : "R"}_${plainest}`;
    let name = base;
    for (let n = 2; name in kerningClasses[side]; n++) name = `${base}_${n}`;
    kerningClasses[side][name] = members;
    return name;
  };
  // Named before the values are looked at, so that every master gets the same names
  const leftNames = [...lefts.values()].map(({ glyphs }) => nameClass("left", glyphs));
  const rightNames = [...rights.values()].map(({ glyphs }) => nameClass("right", glyphs));
  const pairs: KerningPair[] = [];
  for (const [l, { rows }] of [...lefts.values()].entries()) {
    for (const [r, { classes }] of [...rights.values()].entries()) {
      const value = rows.reduce((sum, { matrix, cls }) => sum + itemAt(matrices, matrix).value(cls, itemAt(classes, matrix)), 0);
      if (value === 0) continue;
      pairs.push({ left: itemAt(leftNames, l), right: itemAt(rightNames, r), value, exception: false });
    }
  }
  const used = new Set(pairs.flatMap(({ left, right }) => [left, right]));
  for (const side of [kerningClasses.left, kerningClasses.right]) {
    for (const name of Object.keys(side)) if (!used.has(name)) delete side[name];
  }
  return { pairs, kerningClasses };
}

/** Horizontal pairs of a kern table, in Microsoft's format 0. */
function readKernTable(t: View, add: (left: number, right: number, value: number) => void): void {
  if (!t.has(0, 4) || t.u16(0) !== 0) return;
  const tables = t.u16(2);
  for (let i = 0, at = 4; i < tables && t.has(at, 14); i++) {
    const length = t.u16(at + 2);
    if (length < 14) break;
    const coverage = t.u16(at + 4);
    if (coverage >> 8 === 0 && (coverage & 7) === 1) {
      const count = t.u16(at + 6);
      for (let p = 0; p < count && t.has(at + 14 + p * 6, 6); p++) {
        const pair = at + 14 + p * 6;
        add(t.u16(pair), t.u16(pair + 2), t.i16(pair + 4));
      }
    }
    at += length;
  }
}

/** Characters of marks that go below or into a letter; the others go on top. */
const isBelow = (cp: number) =>
  (cp >= 0x316 && cp <= 0x319) || (cp >= 0x31c && cp <= 0x320) || (cp >= 0x323 && cp <= 0x326) || (cp >= 0x329 && cp <= 0x333) || cp === 0x339 || (cp >= 0x33a && cp <= 0x33c);
const isAttached = (cp: number) => cp === 0x327 || cp === 0x328 || cp === 0x321 || cp === 0x322;

/**
 * Determines which `mark` (type 4/5) and `mkmk` (type 6) lookups can be
 * represented losslessly as flat editable anchors across all declared
 * language systems, without conflicting flags, mark filtering sets, or
 * overlapping `(base, mark)` offsets. Any lookup excluded here is emitted
 * verbatim as FEA by `readPositionRules()`.
 */
export function flatMarkLookups(gpos: LayoutTable): Set<number> {
  const flat = new Set<number>();
  const allSystems = new Set(gpos.uses.map((u) => `${u.script}/${u.language}`));
  const checkTag = (tag: "mark" | "mkmk", allowedTypes: number[]) => {
    const uses = gpos.uses.filter((u) => u.tag === tag);
    const systemsByLookup = new Map<number, Set<string>>();
    for (const use of uses) {
      const sysKey = `${use.script}/${use.language}`;
      for (const idx of use.lookups) {
        const lookup = gpos.lookups[idx];
        if (!lookup || !allowedTypes.includes(lookup.type)) continue;
        let set = systemsByLookup.get(idx);
        if (!set) {
          set = new Set();
          systemsByLookup.set(idx, set);
        }
        set.add(sysKey);
      }
    }
    const indices = [...systemsByLookup.keys()].sort((a, b) => a - b);
    const pairOffsets = new Map<string, string>();
    const conflicted = new Set<number>();
    const pairOwner = new Map<string, number>();
    const filterSets = new Set<number>();
    if (tag === "mkmk") {
      for (const idx of indices) {
        const lookup = gpos.lookups[idx];
        if (lookup && (lookup.flag & 0x10)) filterSets.add(lookup.markSet);
      }
    }

    for (const idx of indices) {
      const lookup = gpos.lookups[idx];
      if (!lookup) continue;
      const systems = systemsByLookup.get(idx)!;
      // Must apply uniformly to every language system declared in the table.
      const uniform = allSystems.size <= 1 || [...allSystems].every((sys) => systems.has(sys));
      // Allowed lookup flags: 0 for mark; 0 or USE_MARK_FILTERING_SET (0x10) for mkmk (single shared filtering set).
      const flagOk = tag === "mark" ? lookup.flag === 0 : (lookup.flag & ~0x10) === 0 && filterSets.size <= 1;
      if (!uniform || !flagOk) {
        conflicted.add(idx);
        continue;
      }
      for (const sub of lookup.subtables) {
        if (lookup.type === LOOKUP.markToLigature) {
          for (const { marks, ligatures } of ligatureAttachmentsOf(sub)) {
            for (const [markGid, [, ,]] of marks) {
              const markEntry = marks.find(([g]) => g === markGid)![1];
              for (const { gid: baseGid, component, at } of ligatures) {
                const key = `L:${baseGid}:${component}:${markGid}`;
                const delta = `${at[0] - markEntry[0]},${at[1] - markEntry[1]}`;
                const prev = pairOffsets.get(key);
                if (prev !== undefined && prev !== delta) {
                  conflicted.add(idx);
                  conflicted.add(pairOwner.get(key)!);
                } else {
                  pairOffsets.set(key, delta);
                  pairOwner.set(key, idx);
                }
              }
            }
          }
        } else {
          for (const { marks, bases } of attachmentsOf(sub)) {
            for (const [markGid, mAt] of marks) {
              for (const [baseGid, bAt] of bases) {
                const key = `${baseGid}:${markGid}`;
                const delta = `${bAt[0] - mAt[0]},${bAt[1] - mAt[1]}`;
                const prev = pairOffsets.get(key);
                if (prev !== undefined && prev !== delta) {
                  conflicted.add(idx);
                  conflicted.add(pairOwner.get(key)!);
                } else {
                  pairOffsets.set(key, delta);
                  pairOwner.set(key, idx);
                }
              }
            }
          }
        }
      }
    }
    for (const idx of indices) {
      if (!conflicted.has(idx)) flat.add(idx);
    }
  };
  checkTag("mark", [LOOKUP.markToBase, LOOKUP.markToLigature]);
  checkTag("mkmk", [LOOKUP.markToMark]);
  return flat;
}

/** Anchors by glyph ID, named after where the marks of their class go: `top` on a base and `_top` on a mark. */
export function readAnchors(
  gpos: LayoutTable,
  codepointOf: (gid: number) => number | undefined,
  flatLookups: ReadonlySet<number> = flatMarkLookups(gpos)
): Map<number, ReadAnchor[]> {
  const anchors = new Map<number, ReadAnchor[]>();
  const place = (gid: number, name: string) => anchors.get(gid)?.find((anchor) => anchor.name === name);
  const add = (gid: number, name: string, [x, y, vary]: Place) => {
    if (place(gid, name)) return;
    let list = anchors.get(gid);
    if (!list) {
      list = [];
      anchors.set(gid, list);
    }
    list.push({ name, x, y, ...(vary && { vary }) });
  };
  /** Marks by the name of their class. */
  const classes = new Map<string, Set<number>>();
  /** Marks that a glyph has a place for already. */
  const attached = new Map<number, Set<number>>();
  const attach = (allMarks: Placed[], allBases: Placed[]) => {
    // A later lookup moves a mark again, so what it says stands; it has been read before
    const groups = new Map<string, { marks: Placed[]; bases: Placed[] }>();
    for (const base of allBases) {
      const done = attached.get(base[0]);
      const marks = done ? allMarks.filter(([mark]) => !done.has(mark)) : allMarks;
      if (marks.length === 0) continue;
      const key = marks.length === allMarks.length ? "" : marks.map(([mark]) => mark).join();
      const group = groups.get(key) ?? { marks, bases: [] };
      group.bases.push(base);
      groups.set(key, group);
    }
    for (const { marks, bases } of groups.values()) attachGroup(marks, bases);
  };
  const attachGroup = (marks: Placed[], bases: Placed[]) => {
    for (const [base] of bases) attached.set(base, new Set([...(attached.get(base) ?? []), ...marks.map(([mark]) => mark)]));
    const cps = marks.flatMap(([gid]) => codepointOf(gid) ?? []);
    const count = (test: (cp: number) => boolean) => cps.filter(test).length;
    const base = cps.length === 0 ? "mark" : count(isAttached) * 2 > cps.length ? "ogonek" : count(isBelow) * 2 > cps.length ? "bottom" : "top";
    const agrees = (name: string) =>
      [...marks.map(([gid, at]) => [gid, `_${name}`, at] as const), ...bases.map(([gid, at]) => [gid, name, at] as const)].every(([gid, own, [x, y, vary]]) => {
        const known = place(gid, own);
        return !known || (known.x === x && known.y === y && String(known.vary) === String(vary ?? undefined));
      });
    // Several subtables may be about the same marks. A name is shared only if that puts no other mark on a glyph
    const marksHere = marks.map(([gid]) => gid);
    const here = new Set(marksHere);
    const fits = (name: string) => {
      const known = classes.get(name);
      if (!known) return true;
      if (!marksHere.every((gid) => known.has(gid)) || !agrees(name)) return false;
      // The base would take the other marks of the class too, which must have no place of their own on it
      const others = known.size > marksHere.length ? [...known].filter((gid) => !here.has(gid)) : [];
      return bases.every(([gid]) => !others.some((mark) => wanted.get(gid)?.has(mark)));
    };
    let name = [...classes.keys()].find((own) => own.startsWith(base) && fits(own)) ?? base;
    for (let n = 1; !fits(name); n++) name = `${base}${n <= 26 ? String.fromCharCode(64 + n) : `X${n}`}`; // topA, topB
    if (!classes.has(name)) classes.set(name, new Set(marksHere));
    for (const [gid, at] of marks) add(gid, `_${name}`, at);
    for (const [gid, at] of bases) add(gid, name, at);
  };

  const keepFlat = (tag: string, type: number) =>
    [...new Set(gpos.uses.filter((u) => u.tag === tag).flatMap((u) => u.lookups))]
      .sort((a, b) => a - b)
      .flatMap((idx) => {
        const lookup = gpos.lookups[idx];
        return flatLookups.has(idx) && lookup && lookup.type === type ? [lookup] : [];
      });
  const attachments = ([["mark", LOOKUP.markToBase], ["mkmk", LOOKUP.markToMark]] as const).flatMap(([tag, type]) =>
    keepFlat(tag, type).reverse().flatMap(({ subtables }) => subtables.flatMap(attachmentsOf))
  );
  /** All marks that any lookup puts on a glyph. */
  const wanted = new Map<number, Set<number>>();
  for (const { marks, bases } of attachments) {
    for (const [base] of bases) {
      const own = wanted.get(base) ?? new Set<number>();
      for (const [mark] of marks) own.add(mark);
      wanted.set(base, own);
    }
  }
  for (const { marks, bases } of attachments) attach(marks, bases);
  // Decode MarkLigPos (GPOS Type 5) into numbered ligature anchors (`top_1`, `top_2`, ...).
  const ligAttachments = keepFlat("mark", LOOKUP.markToLigature).reverse().flatMap(({ subtables }) => subtables.flatMap(ligatureAttachmentsOf));
  for (const { marks, ligatures } of ligAttachments) {
    const cps = marks.flatMap(([gid]) => codepointOf(gid) ?? []);
    const count = (test: (cp: number) => boolean) => cps.filter(test).length;
    const base = cps.length === 0 ? "mark" : count(isAttached) * 2 > cps.length ? "ogonek" : count(isBelow) * 2 > cps.length ? "bottom" : "top";
    const here = new Set<number>(marks.map(([gid]) => gid));
    const existing = [...classes.entries()].find(([own, known]) => own.startsWith(base) && [...here].every((gid) => known.has(gid)));
    let name = existing?.[0] ?? base;
    if (!existing) {
      for (let n = 1; classes.has(name); n++) name = `${base}${n <= 26 ? String.fromCharCode(64 + n) : `X${n}`}`;
      classes.set(name, here);
    }
    for (const [gid, at] of marks) add(gid, `_${name}`, at);
    for (const { gid, component, at } of ligatures) add(gid, `${name}_${component + 1}`, at);
  }
  return anchors;
}

/** Rows of the variation store that move x and y between the masters. */
type Movement = [x: VariationRow | null, y: VariationRow | null];
type VariationRow = [outer: number, inner: number];
type Place = readonly [x: number, y: number, vary: Movement | null];
type Placed = [gid: number, at: Place];

export interface ReadAnchor extends GlyphAnchor {
  vary?: Movement;
}

/** An anchor as the default master has it, or where `deltaAt` moves it. */
export function anchorAt({ name, x, y, vary }: ReadAnchor, deltaAt?: DeltaAt): GlyphAnchor {
  const moved = (value: number, row: VariationRow | null | undefined) => (deltaAt && row ? Math.round(value + deltaAt(...row)) : value);
  return { name, x: moved(x, vary?.[0]), y: moved(y, vary?.[1]) };
}

/** The marks and bases of each mark class of a subtable. */
function attachmentsOf(t: View): { marks: Placed[]; bases: Placed[] }[] {
  const [marks, bases] = [readCoverage(t, t.u16(2)), readCoverage(t, t.u16(4))];
  const classCount = t.u16(6);
  const [marksAt, basesAt] = [t.u16(8), t.u16(10)];
  const variation = (at: number, field: number): VariationRow | null => {
    const device = t.u16(at + 6 + field * 2);
    return device !== 0 && t.has(at + device, 6) && t.u16(at + device + 4) === 0x8000 ? [t.u16(at + device), t.u16(at + device + 2)] : null;
  };
  const placeAt = (at: number): Place => {
    const vary: Movement | null = t.u16(at) === 3 ? [variation(at, 0), variation(at, 1)] : null;
    return [t.i16(at + 2), t.i16(at + 4), vary?.some(Boolean) ? vary : null];
  };
  return Array.from({ length: classCount }, (_, cls) => ({
    marks: marks.flatMap((gid, i): Placed[] => (t.u16(marksAt + 2 + i * 4) === cls ? [[gid, placeAt(marksAt + t.u16(marksAt + 4 + i * 4))]] : [])),
    bases: bases.flatMap((gid, i): Placed[] => {
      const offset = t.u16(basesAt + 2 + (i * classCount + cls) * 2);
      return offset === 0 ? [] : [[gid, placeAt(basesAt + offset)]];
    }),
  })).filter((own) => own.marks.length > 0 && own.bases.length > 0);
}

/** The marks and ligature component anchors of each mark class of a MarkLigPos subtable. */
function ligatureAttachmentsOf(t: View): { marks: Placed[]; ligatures: { gid: number; component: number; at: Place }[] }[] {
  const [marks, ligs] = [readCoverage(t, t.u16(2)), readCoverage(t, t.u16(4))];
  const classCount = t.u16(6);
  const [marksAt, ligsAt] = [t.u16(8), t.u16(10)];
  const variation = (at: number, field: number): VariationRow | null => {
    const device = t.u16(at + 6 + field * 2);
    return device !== 0 && t.has(at + device, 6) && t.u16(at + device + 4) === 0x8000 ? [t.u16(at + device), t.u16(at + device + 2)] : null;
  };
  const placeAt = (at: number): Place => {
    const vary: Movement | null = t.u16(at) === 3 ? [variation(at, 0), variation(at, 1)] : null;
    return [t.i16(at + 2), t.i16(at + 4), vary?.some(Boolean) ? vary : null];
  };
  return Array.from({ length: classCount }, (_, cls) => {
    const ownMarks = marks.flatMap((gid, i): Placed[] => (t.u16(marksAt + 2 + i * 4) === cls ? [[gid, placeAt(marksAt + t.u16(marksAt + 4 + i * 4))]] : []));
    const ligatures: { gid: number; component: number; at: Place }[] = [];
    ligs.forEach((gid, i) => {
      const attachOffset = t.u16(ligsAt + 2 + i * 2);
      if (attachOffset === 0) return;
      const attach = ligsAt + attachOffset;
      const compCount = t.u16(attach);
      for (let c = 0; c < compCount; c++) {
        const offset = t.u16(attach + 2 + (c * classCount + cls) * 2);
        if (offset !== 0) ligatures.push({ gid, component: c, at: placeAt(attach + offset) });
      }
    });
    return { marks: ownMarks, ligatures };
  }).filter((own) => own.marks.length > 0 && own.ligatures.length > 0);
}
