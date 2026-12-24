/** GSUB subtables for single, multiple, alternate, ligature and reverse chaining substitution. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { encodeCoverage } from "./coverage.js";
import { offsetsFrom, splitBySize, u16 } from "./layout.js";

/** A count, an offset per table, and the tables. */
function offsetArray(tables: Uint8Array[], what: string): Uint8Array {
  const headerSize = 2 + tables.length * 2;
  const w = new BinaryWriter(headerSize);
  w.uint16(u16(tables.length, `${what} count`));
  for (const offset of offsetsFrom(headerSize, tables, `${what} offset`)) w.uint16(offset);
  return concatBytes([w.toUint8Array(), ...tables]);
}

/** Format 1 of multiple, alternate and ligature substitution: a coverage and a table per covered glyph. */
function encodePerGlyph(glyphs: number[], tables: Uint8Array[], what: string): Uint8Array {
  const coverage = encodeCoverage(glyphs);
  const headerSize = 6 + tables.length * 2;
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(headerSize).uint16(tables.length);
  for (const offset of offsetsFrom(headerSize + coverage.length, tables, `${what} offset`)) w.uint16(offset);
  return concatBytes([w.toUint8Array(), coverage, ...tables]);
}

/** SingleSubst: format 1 when every glyph is the same distance from its substitute, and otherwise format 2. */
function encodeSinglePairs(pairs: [from: number, to: number][]): Uint8Array {
  const coverage = encodeCoverage(pairs.map(([from]) => from));
  const deltas = new Set(pairs.map(([from, to]) => (to - from) & 0xffff));
  const w = new BinaryWriter(6 + pairs.length * 2 + coverage.length);
  if (deltas.size <= 1) {
    const [delta = 0] = deltas;
    w.uint16(1).uint16(6).uint16(delta).bytes(coverage);
    return w.toUint8Array();
  }
  w.uint16(2).uint16(u16(6 + pairs.length * 2, "SingleSubst coverage offset")).uint16(pairs.length);
  for (const [, to] of pairs) w.uint16(to);
  w.bytes(coverage);
  return w.toUint8Array();
}

/** Single substitution, split so that every offset fits 16 bits. */
export function encodeSingle(pairs: [from: number, to: number][]): Uint8Array[] {
  const sorted = pairs.slice().sort((a, b) => a[0] - b[0]);
  // Per glyph at most a substitute and a coverage entry.
  return splitBySize(sorted, () => 4, 10).map(encodeSinglePairs);
}

/** One glyph to a sequence (MultipleSubst) or to a choice (AlternateSubst). */
export function encodeSequences(entries: [from: number, to: number[]][]): Uint8Array[] {
  const sorted = entries.slice().sort((a, b) => a[0] - b[0]);
  // Per glyph: an offset, a coverage entry and its sequence.
  return splitBySize(sorted, ([, sequence]) => 6 + sequence.length * 2, 10).map((group) => {
    const tables = group.map(([, sequence]) => {
      const w = new BinaryWriter(2 + sequence.length * 2);
      w.uint16(u16(sequence.length, "sequence glyph count"));
      for (const g of sequence) w.uint16(g);
      return w.toUint8Array();
    });
    return encodePerGlyph(group.map(([from]) => from), tables, "sequence");
  });
}

/** The ligatures that start with one glyph. */
function encodeLigatureSet(ligatures: { components: number[]; ligature: number }[]): Uint8Array {
  // Longer ligatures first, so that "f f i" wins over "f f".
  const ordered = ligatures.slice().sort((a, b) => b.components.length - a.components.length);
  const tables = ordered.map(({ components, ligature }) => {
    const w = new BinaryWriter(2 + components.length * 2);
    w.uint16(ligature).uint16(u16(components.length, "ligature component count"));
    for (const g of components.slice(1)) w.uint16(g);
    return w.toUint8Array();
  });
  return offsetArray(tables, "Ligature");
}

/** Ligature substitution, split by first glyph so that every offset fits 16 bits. */
export function encodeLigatures(ligatures: { components: number[]; ligature: number }[]): Uint8Array[] {
  const byFirst = new Map<number, { components: number[]; ligature: number }[]>();
  for (const entry of ligatures) {
    const set = byFirst.get(entry.components[0]);
    if (set) set.push(entry);
    else byFirst.set(entry.components[0], [entry]);
  }
  const sets = [...byFirst].sort((a, b) => a[0] - b[0]).map(([first, set]) => ({ first, table: encodeLigatureSet(set) }));
  // Per first glyph: an offset, a coverage entry and its LigatureSet.
  return splitBySize(sets, ({ table }) => 4 + table.length, 10).map((group) =>
    encodePerGlyph(group.map(({ first }) => first), group.map(({ table }) => table), "LigatureSet")
  );
}

export interface ReverseChainRule {
  /** Nearest glyph last. */
  backtrack: number[][];
  lookahead: number[][];
  mapping: ReadonlyMap<number, number>;
}

/** ReverseChainSingleSubst format 1; backtrack coverages run from the nearest glyph back. */
export function encodeReverseChain({ backtrack, lookahead, mapping }: ReverseChainRule): Uint8Array {
  const pairs = [...mapping].sort((a, b) => a[0] - b[0]);
  const coverages = [pairs.map(([from]) => from), ...backtrack.slice().reverse(), ...lookahead].map(encodeCoverage);
  const headerSize = 10 + (backtrack.length + lookahead.length + pairs.length) * 2;
  const [inputAt, ...contextAt] = offsetsFrom(headerSize, coverages, "reverse chaining coverage offset");
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(inputAt);
  w.uint16(backtrack.length);
  for (const offset of contextAt.slice(0, backtrack.length)) w.uint16(offset);
  w.uint16(lookahead.length);
  for (const offset of contextAt.slice(backtrack.length)) w.uint16(offset);
  w.uint16(pairs.length);
  for (const [, to] of pairs) w.uint16(to);
  return concatBytes([w.toUint8Array(), ...coverages]);
}
