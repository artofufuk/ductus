/** Chaining contextual rules, which GSUB (type 6) and GPOS (type 8) encode alike. */
import { BinaryWriter } from "../binary.js";
import { encodeCoverage } from "./coverage.js";
import { u16 } from "./layout.js";

/** The glyph sets around and at a contextual rule's input, in text order. */
export interface Context {
  /** Nearest glyph last. */
  backtrack: number[][];
  input: number[][];
  lookahead: number[][];
}

/** A context and the lookups it calls at positions of its input. */
export interface ChainRule extends Context {
  lookups: { at: number; lookup: number }[];
}

/**
 * Chaining context format 3: a coverage per position, equal ones shared.
 * `base` is added to the lookup indices the rule calls.
 */
export function encodeChainRule(rule: ChainRule, base = 0): Uint8Array {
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
  for (const { at, lookup } of rule.lookups) w.uint16(at).uint16(u16(base + lookup, "lookup index"));
  for (const coverage of coverages) w.bytes(coverage);
  return w.toUint8Array();
}
