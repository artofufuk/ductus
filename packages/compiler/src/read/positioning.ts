/** Kerning and anchors from GPOS, or from the older kern table, as the data that ../positioning builds them from. */
import type { GlyphAnchor, KerningClasses, KerningPair } from "@ductus/shared";
import type { View } from "../validate/context.js";
import { list16, readClasses, readCoverage, type LayoutTable, type Lookup } from "./layout.js";

export interface Kerning {
  kerning: KerningPair[];
  kerningClasses: KerningClasses;
}

const LOOKUP = { pair: 2, markToBase: 4, markToMark: 6 } as const;
/** Bits of a value format before the x advance, which is where kerning stands. */
const BEFORE_ADVANCE = 0x0003;
const ADVANCE = 0x0004;
const ADVANCE_DEVICE = 0x0040;

const bits = (format: number) => {
  let count = 0;
  for (let rest = format; rest > 0; rest >>= 1) count += rest & 1;
  return count;
};

/** The lookups of a feature, in lookup order. */
function lookupsOf({ lookups, uses }: LayoutTable, tag: string, type: number): Lookup[] {
  const used = new Set(uses.filter((use) => use.tag === tag).flatMap((use) => use.lookups));
  return [...used].sort((a, b) => a - b).flatMap((index) => (lookups[index]?.type === type ? [lookups[index]] : []));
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
  return lookupsOf(gpos, "kern", LOOKUP.pair).some(({ subtables }) => subtables.some((t) => (t.u16(4) & ADVANCE_DEVICE) !== 0));
}

export function readKerning(gpos: LayoutTable, kern: View | undefined, nameOf: (gid: number) => string, deltaAt?: DeltaAt): Kerning {
  const glyphPairs = new Map<string, { left: number; right: number; lookup: number; value: number }>();
  const matrices: Matrix[] = [];
  const addPair = (left: number, right: number, value: number, lookup = 0) => {
    const key = `${lookup} ${left} ${right}`;
    // Of one lookup the first subtable that has the pair counts, unless one with classes covers the glyph before
    const decided = matrices.some((matrix) => matrix.lookup === lookup && matrix.covered.has(left));
    if (!glyphPairs.has(key) && !decided) glyphPairs.set(key, { left, right, lookup, value });
  };

  for (const [lookup, { subtables }] of lookupsOf(gpos, "kern", LOOKUP.pair).entries()) {
    for (const t of subtables) {
      const coverage = readCoverage(t, t.u16(2));
      const [first, second] = [t.u16(4), t.u16(6)];
      const advanceAt = bits(first & BEFORE_ADVANCE) * 2;
      const deviceAt = bits(first & (ADVANCE_DEVICE - 1)) * 2;
      /** `table` is where the offset of a device table counts from. */
      const valueAt = (at: number, table: number) => {
        const value = first & ADVANCE ? t.i16(at + advanceAt) : 0;
        const device = deltaAt && first & ADVANCE_DEVICE ? t.u16(at + deviceAt) : 0;
        if (device === 0 || t.u16(table + device + 4) !== 0x8000) return value;
        return Math.round(value + deltaAt!(t.u16(table + device), t.u16(table + device + 2)));
      };
      const [firstSize, secondSize] = [bits(first) * 2, bits(second) * 2];
      if (t.u16(0) === 1) {
        list16(t, 10, t.u16(8)).forEach((set, i) => {
          const size = 2 + firstSize + secondSize;
          for (let p = 0; p < t.u16(set); p++) addPair(coverage[i], t.u16(set + 2 + p * size), valueAt(set + 4 + p * size, set), lookup);
        });
      } else if (t.u16(0) === 2) {
        const rightCount = t.u16(14);
        const size = firstSize + secondSize;
        matrices.push({
          lookup,
          covered: new Set(coverage),
          left: readClasses(t, t.u16(8)),
          right: readClasses(t, t.u16(10)),
          value: (left, right) => valueAt(16 + (left * rightCount + right) * size, 0),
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
      const value = rows.reduce((sum, { matrix, cls }) => sum + matrices[matrix].value(cls, classes[matrix]), 0);
      if (value === 0) continue;
      pairs.push({ left: leftNames[l], right: rightNames[r], value, exception: false });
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
  if (t.u16(0) !== 0) return;
  for (let i = 0, at = 4; i < t.u16(2) && t.has(at, 14); i++) {
    const coverage = t.u16(at + 4);
    if (coverage >> 8 === 0 && (coverage & 7) === 1) {
      const count = t.u16(at + 6);
      for (let p = 0; p < count && t.has(at + 14 + p * 6, 6); p++) {
        const pair = at + 14 + p * 6;
        add(t.u16(pair), t.u16(pair + 2), t.i16(pair + 4));
      }
    }
    at += t.u16(at + 2);
  }
}

/** Characters of marks that go below or into a letter; the others go on top. */
const isBelow = (cp: number) =>
  (cp >= 0x316 && cp <= 0x319) || (cp >= 0x31c && cp <= 0x320) || (cp >= 0x323 && cp <= 0x326) || (cp >= 0x329 && cp <= 0x333) || cp === 0x339 || (cp >= 0x33a && cp <= 0x33c);
const isAttached = (cp: number) => cp === 0x327 || cp === 0x328 || cp === 0x321 || cp === 0x322;

/** Anchors by glyph ID, named after where the marks of their class go: `top` on a base and `_top` on a mark. */
export function readAnchors(gpos: LayoutTable, codepointOf: (gid: number) => number | undefined): Map<number, GlyphAnchor[]> {
  const anchors = new Map<number, GlyphAnchor[]>();
  const place = (gid: number, name: string) => anchors.get(gid)?.find((anchor) => anchor.name === name);
  const add = (gid: number, name: string, [x, y]: readonly [number, number]) => {
    if (!place(gid, name)) anchors.set(gid, [...(anchors.get(gid) ?? []), { name, x, y }]);
  };
  type Placed = [gid: number, at: readonly [number, number]];
  /** Marks by the name of their class. */
  const classes = new Map<string, Set<number>>();
  /** Marks that a glyph has a place for already. */
  const attached = new Map<number, Set<number>>();
  const attach = (marks: Placed[], allBases: Placed[]) => {
    // A later lookup moves a mark again, so what it says stands; it has been read before
    const bases = allBases.filter(([base]) => !marks.every(([mark]) => attached.get(base)?.has(mark)));
    if (bases.length === 0) return;
    for (const [base] of bases) attached.set(base, new Set([...(attached.get(base) ?? []), ...marks.map(([mark]) => mark)]));
    const cps = marks.flatMap(([gid]) => codepointOf(gid) ?? []);
    const count = (test: (cp: number) => boolean) => cps.filter(test).length;
    const base = cps.length === 0 ? "mark" : count(isAttached) * 2 > cps.length ? "ogonek" : count(isBelow) * 2 > cps.length ? "bottom" : "top";
    const agrees = (name: string) =>
      [...marks.map(([gid, at]) => [gid, `_${name}`, at] as const), ...bases.map(([gid, at]) => [gid, name, at] as const)].every(([gid, own, [x, y]]) => {
        const known = place(gid, own);
        return !known || (known.x === x && known.y === y);
      });
    // Several subtables may be about the same marks. A name is shared only if that puts no other mark on a glyph
    const marksHere = marks.map(([gid]) => gid);
    const fits = (name: string) => {
      const known = classes.get(name);
      return !known || (marksHere.every((gid) => known.has(gid)) && agrees(name));
    };
    let name = [...classes.keys()].find((own) => own.startsWith(base) && fits(own)) ?? base;
    for (let n = 1; !fits(name); n++) name = `${base}${n <= 26 ? String.fromCharCode(64 + n) : `X${n}`}`; // topA, topB
    if (!classes.has(name)) classes.set(name, new Set(marksHere));
    for (const [gid, at] of marks) add(gid, `_${name}`, at);
    for (const [gid, at] of bases) add(gid, name, at);
  };

  for (const [tag, type] of [["mark", LOOKUP.markToBase], ["mkmk", LOOKUP.markToMark]] as const) {
    for (const { subtables } of lookupsOf(gpos, tag, type).reverse()) {
      for (const t of subtables) {
        const [marks, bases] = [readCoverage(t, t.u16(2)), readCoverage(t, t.u16(4))];
        const classCount = t.u16(6);
        const [marksAt, basesAt] = [t.u16(8), t.u16(10)];
        const anchorAt = (at: number) => [t.i16(at + 2), t.i16(at + 4)] as const;
        for (let cls = 0; cls < classCount; cls++) {
          const ownMarks = marks.flatMap((gid, i): Placed[] =>
            t.u16(marksAt + 2 + i * 4) === cls ? [[gid, anchorAt(marksAt + t.u16(marksAt + 4 + i * 4))]] : []
          );
          const ownBases = bases.flatMap((gid, i): Placed[] => {
            const offset = t.u16(basesAt + 2 + (i * classCount + cls) * 2);
            return offset === 0 ? [] : [[gid, anchorAt(basesAt + offset)]];
          });
          if (ownMarks.length > 0 && ownBases.length > 0) attach(ownMarks, ownBases);
        }
      }
    }
  }
  return anchors;
}

