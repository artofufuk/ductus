/** Encodes compiled lookups as OpenType lookup subtables. */
import {
  encodeCursive,
  encodeMarkAttachment,
  encodeMarkLigature,
  type AttachmentRow,
  type CursiveRow,
  type LigatureRow,
  type MarkAnchor,
} from "../otl/attachment.js";
import { encodeChainRules, type LookupIndex } from "../otl/chain.js";
import type { LayoutLookup } from "../otl/layout.js";
import { encodePairs } from "../otl/pairs.js";
import { encodeLigatures, encodeReverseChain, encodeSequences, encodeSingle } from "../otl/substitution.js";
import { encodeSinglePositions } from "../otl/values.js";
import type { AnchorsByClass, Lookup, MarkRecords, SubstLookup } from "./lookups.js";

/** The lookup for a list that has the lookups where `indexOf` says. */
export function encodeLookup(lookup: Lookup, indexOf?: LookupIndex): LayoutLookup {
  const { bits, markFilterSet } = lookup.flags;
  const flags = markFilterSet === undefined ? { flag: bits } : { flag: bits, markFilteringSet: markFilterSet };
  return { ...encodeSubtables(lookup, indexOf), ...flags };
}

/** Glyphs between two `subtable;` statements: a letter joins only those of its own part. */
function segmentsOf<Value>(all: Map<number, Value>, breaks: readonly number[] = []): Map<number, Value>[] {
  const entries = [...all];
  const places = [0, ...breaks, entries.length];
  return places.slice(1).flatMap((end, i) => (end > places[i] ? [new Map(entries.slice(places[i], end))] : []));
}

/** The lookup type and subtables. */
function encodeSubtables(lookup: Lookup, indexOf: LookupIndex | undefined): Pick<LayoutLookup, "type" | "subtables"> {
  switch (lookup.kind) {
    case "subst":
      return encodeSubstitutions(lookup);
    case "alternate":
      return { type: 3, subtables: encodeSequences([...lookup.alternates]) };
    case "chainsubst":
      return { type: 6, subtables: encodeChainRules(lookup.rules, indexOf) };
    case "reverse":
      return { type: 8, subtables: lookup.rules.map(encodeReverseChain) };
    case "singlepos":
      return { type: 1, subtables: encodeSinglePositions(lookup.values, lookup.variations) };
    case "pair":
      return { type: 2, subtables: encodePairs(lookup.glyphPairs.values(), lookup.classPairs, lookup.subtableBreaks) };
    case "cursive":
      return { type: 3, subtables: segmentsOf(lookup.attachments, lookup.subtableBreaks).flatMap((attachments) => encodeCursive(byGlyph(attachments, ([entry, exit]): Omit<CursiveRow, "gid"> => ({ entry, exit })))) };
    case "markbase":
      return { type: 4, subtables: encodeAttachments(lookup) };
    case "marklig": {
      const { classes, marks } = numberClasses(lookup.marks);
      const ligatures = byGlyph(lookup.ligatures, (components): Omit<LigatureRow, "gid"> => ({ components: components.map((c) => row(classes, c)) }));
      return { type: 5, subtables: encodeMarkLigature(classes.length, marks, ligatures) };
    }
    case "markmark":
      return { type: 6, subtables: encodeAttachments(lookup) };
    case "chainpos":
      return { type: 8, subtables: encodeChainRules(lookup.rules, indexOf) };
  }
}

/** As feaLib promotes them: single rules join ligatures or multiple substitutions. */
function encodeSubstitutions(lookup: SubstLookup): Pick<LayoutLookup, "type" | "subtables"> {
  const rules = [...lookup.rules.values()];
  if (rules.some((r) => r.input.length > 1)) {
    return { type: 4, subtables: encodeLigatures(rules.map((r) => ({ components: r.input, ligature: r.output[0] }))) };
  }
  if (rules.some((r) => r.output.length !== 1)) {
    return { type: 2, subtables: encodeSequences(rules.map((r) => [r.input[0], r.output])) };
  }
  return { type: 1, subtables: encodeSingle(rules.map((r) => [r.input[0], r.output[0]])) };
}

function encodeAttachments(lookup: { marks: MarkRecords; bases: Map<number, AnchorsByClass> }): Uint8Array[] {
  const { classes, marks } = numberClasses(lookup.marks);
  const bases = byGlyph(lookup.bases, (anchors): Omit<AttachmentRow, "gid"> => ({ anchors: row(classes, anchors) }));
  return encodeMarkAttachment(classes.length, marks, bases);
}

/** Mark classes numbered as feaLib's buildMarkClasses_ numbers them: by first mark in glyph order. */
function numberClasses(records: MarkRecords): { classes: string[]; marks: MarkAnchor[] } {
  const classes: string[] = [];
  const marks = byGlyph(records, ({ cls, anchor }) => {
    if (!classes.includes(cls)) classes.push(cls);
    return { cls: classes.indexOf(cls), anchor };
  });
  return { classes, marks };
}

const row = (classes: string[], anchors: AnchorsByClass) => classes.map((cls) => anchors.get(cls) ?? null);

function byGlyph<V, R extends object>(records: ReadonlyMap<number, V>, toRow: (value: V) => R): (R & { gid: number })[] {
  return [...records].sort((a, b) => a[0] - b[0]).map(([gid, value]) => ({ gid, ...toRow(value) }));
}
