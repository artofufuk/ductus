/** Chaining contextual rules, which GSUB (type 6) and GPOS (type 8) encode alike. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { encodeClassDef, encodeCoverage } from "./coverage.js";
import { u16 } from "./layout.js";

/** The glyph sets around and at a contextual rule's input, in text order. */
export interface Context {
  /** Nearest glyph last. */
  backtrack: number[][];
  input: number[][];
  lookahead: number[][];
}

/** The index in the finished table of a lookup of the feature code. */
export type LookupIndex = (lookup: number) => number;

/** A context and the lookups it calls at positions of its input. */
export interface ChainRule extends Context {
  lookups: { at: number; lookup: number }[];
}

/**
 * Chaining context format 3: a coverage per position, equal ones shared.
 * `indexOf` says where the lookups that the rule calls stand in the table.
 */
export function encodeChainRule(rule: ChainRule, indexOf: LookupIndex = (lookup) => lookup): Uint8Array {
  const sequences = [rule.backtrack.slice().reverse(), rule.input, rule.lookahead];
  const names = ["backtrack", "input", "lookahead"];
  const headerSize = 10 + (sequences.flat().length + rule.lookups.length * 2) * 2;

  const coverages: Uint8Array[] = [];
  const offsetOf = new Map<string, number>();
  let next = headerSize;
  const coverageOffset = (glyphs: number[]): number => {
    const key = [...new Set(glyphs)].sort((a, b) => a - b).join(",");
    const known = offsetOf.get(key);
    if (known !== undefined) return known;
    const coverage = encodeCoverage(glyphs);
    const at = u16(next, "ChainContext coverage offset");
    coverages.push(coverage);
    offsetOf.set(key, at);
    next += coverage.length;
    return at;
  };

  const w = new BinaryWriter(headerSize);
  w.uint16(3);
  sequences.forEach((sequence, i) => {
    w.uint16(u16(sequence.length, `${names[i]} glyph count`));
    for (const glyphs of sequence) w.uint16(coverageOffset(glyphs));
  });
  w.uint16(u16(rule.lookups.length, "SequenceLookup count"));
  for (const { at, lookup } of rule.lookups) w.uint16(at).uint16(u16(indexOf(lookup), "lookup index"));
  for (const coverage of coverages) w.bytes(coverage);
  return w.toUint8Array();
}

/** Glyph sets of one side of a run of rules, which are equal or have no glyph in common, so that they are classes. */
class SideClasses {
  readonly byGlyph = new Map<number, number>();
  private readonly byKey = new Map<string, number>();

  private static key(glyphs: number[]): string {
    return [...new Set(glyphs)].sort((a, b) => a - b).join(",");
  }

  /** Whether all `sets` could be classes here, those that are known included. */
  accepts(sets: number[][]): boolean {
    const added = new Map<number, string>();
    for (const glyphs of sets) {
      const key = SideClasses.key(glyphs);
      if (this.byKey.has(key)) {
        if (glyphs.some((gid) => added.has(gid))) return false;
        continue;
      }
      for (const gid of glyphs) {
        if (this.byGlyph.has(gid) || (added.get(gid) ?? key) !== key) return false;
      }
      for (const gid of glyphs) added.set(gid, key);
    }
    return true;
  }

  classOf(glyphs: number[]): number {
    const key = SideClasses.key(glyphs);
    let id = this.byKey.get(key);
    if (id === undefined) {
      this.byKey.set(key, (id = this.byKey.size + 1));
      for (const gid of glyphs) this.byGlyph.set(gid, id);
    }
    return id;
  }
}

/** Consecutive rules that one table of classes can hold, in order; or one rule that no such table can. */
interface Run {
  rules: ChainRule[];
  sides: [backtrack: SideClasses, input: SideClasses, lookahead: SideClasses];
}

const setsOf = (rule: ChainRule) => [rule.backtrack, rule.input, rule.lookahead];

function runsOf(rules: ChainRule[]): Run[] {
  const runs: Run[] = [];
  const newRun = (): Run => ({ rules: [], sides: [new SideClasses(), new SideClasses(), new SideClasses()] });
  const holds = ({ sides }: Run, rule: ChainRule) => setsOf(rule).every((sets, i) => sides[i].accepts(sets));
  /** The run that takes more rules. */
  let run: Run | undefined;
  for (const rule of rules) {
    if (!run || !holds(run, rule)) {
      run = newRun();
      runs.push(run);
      // Sets of one rule that share only some of their glyphs are no classes: it stands alone
      if (!holds(run, rule)) {
        run.rules.push(rule);
        run = undefined;
        continue;
      }
    }
    setsOf(rule).forEach((sets, i) => sets.forEach((glyphs) => run!.sides[i].classOf(glyphs)));
    run.rules.push(rule);
  }
  return runs;
}

/** Tables one after the other from `start`, equal ones once; null when an offset does not fit. */
function placeTables(start: number, tables: Uint8Array[]): { offsets: number[]; data: Uint8Array[] } | null {
  const known = new Map<string, number>();
  const data: Uint8Array[] = [];
  let next = start;
  const offsets = tables.map((table) => {
    if (table.length === 0) return 0;
    const key = table.join();
    let at = known.get(key);
    if (at === undefined) {
      known.set(key, (at = next));
      data.push(table);
      next += table.length;
    }
    return at;
  });
  return offsets.some((at) => at > 0xffff) ? null : { offsets, data };
}

/** Chaining context format 2: rules by the class of their first glyph. Null when it is too large. */
function encodeClassRun({ rules, sides }: Run, indexOf: LookupIndex): Uint8Array | null {
  const byFirst = new Map<number, Uint8Array[]>();
  for (const rule of rules) {
    const [back, input, ahead] = setsOf(rule).map((sets, i) => sets.map((glyphs) => sides[i].classOf(glyphs)));
    const w = new BinaryWriter(16);
    w.uint16(back.length);
    for (const cls of back.reverse()) w.uint16(cls);
    w.uint16(input.length);
    for (const cls of input.slice(1)) w.uint16(cls);
    w.uint16(ahead.length);
    for (const cls of ahead) w.uint16(cls);
    w.uint16(rule.lookups.length);
    for (const { at, lookup } of rule.lookups) w.uint16(at).uint16(u16(indexOf(lookup), "lookup index"));
    byFirst.set(input[0], [...(byFirst.get(input[0]) ?? []), w.toUint8Array()]);
  }
  const setCount = Math.max(...byFirst.keys()) + 1;
  const sets: Uint8Array[] = [];
  for (let cls = 0; cls < setCount; cls++) {
    const own = byFirst.get(cls);
    if (!own) {
      sets.push(new Uint8Array(0));
      continue;
    }
    const placed = placeTables(2 + own.length * 2, own);
    if (!placed) return null;
    const w = new BinaryWriter(2 + own.length * 2);
    w.uint16(own.length);
    for (const at of placed.offsets) w.uint16(at);
    sets.push(concatBytes([w.toUint8Array(), ...placed.data]));
  }
  const first = [...sides[1].byGlyph].filter(([, cls]) => byFirst.has(cls)).map(([gid]) => gid);
  const headerSize = 12 + setCount * 2;
  const placed = placeTables(headerSize, [encodeCoverage(first), ...sides.map(({ byGlyph }) => encodeClassDef(byGlyph)), ...sets]);
  if (!placed) return null;
  const [coverage, back, input, ahead, ...setOffsets] = placed.offsets;
  const w = new BinaryWriter(headerSize);
  w.uint16(2).uint16(coverage).uint16(back).uint16(input).uint16(ahead).uint16(setCount);
  for (const at of setOffsets) w.uint16(at);
  return concatBytes([w.toUint8Array(), ...placed.data]);
}

/**
 * The subtables of a chaining lookup. Rules whose glyph sets make classes share
 * one, where that is smaller than a subtable for each of them. Their order
 * stays, since the first rule that fits is the one that counts.
 */
export function encodeChainRules(rules: ChainRule[], indexOf?: LookupIndex): Uint8Array[] {
  const encodeRun = (run: Run): Uint8Array[] => {
    if (run.rules.length === 1) return [encodeChainRule(run.rules[0], indexOf)];
    const shared = encodeClassRun(run, indexOf ?? ((lookup) => lookup));
    if (!shared) {
      const half = run.rules.length >> 1;
      return [run.rules.slice(0, half), run.rules.slice(half)].flatMap((part) => runsOf(part).flatMap(encodeRun));
    }
    const single = run.rules.map((rule) => encodeChainRule(rule, indexOf));
    return shared.length < single.reduce((sum, { length }) => sum + length, 0) ? [shared] : single;
  };
  return runsOf(rules).flatMap(encodeRun);
}
