/**
 * The lookups feature code compiles to, before they are encoded. Glyphs are
 * glyph IDs throughout.
 */
import type { Anchor } from "../otl/anchors.js";
import type { ChainRule } from "../otl/chain.js";
import type { ClassPair, GlyphPair } from "../otl/pairs.js";
import type { ReverseChainRule } from "../otl/substitution.js";
import type { ValueRecord, ValueVariation } from "../otl/values.js";

export type LayoutTable = "GSUB" | "GPOS";

/** LookupFlag bits, and the GDEF mark glyph set that `UseMarkFilteringSet` names. */
export interface LookupFlags {
  readonly bits: number;
  /** Index into GDEF's MarkGlyphSets; set exactly when `bits` has USE_MARK_FILTERING_SET. */
  readonly markFilterSet?: number;
}

export const LOOKUP_FLAG = {
  RightToLeft: 0x1,
  IgnoreBaseGlyphs: 0x2,
  IgnoreLigatures: 0x4,
  IgnoreMarks: 0x8,
} as const;
export const USE_MARK_FILTERING_SET = 0x10;
/** Bits that make a lookup skip glyphs by their GDEF class, attachment class or filtering set. */
export const GDEF_FLAG_BITS = 0xff1e;

export const NO_FLAGS: LookupFlags = { bits: 0 };

export function sameFlags(a: LookupFlags, b: LookupFlags): boolean {
  return a.bits === b.bits && a.markFilterSet === b.markFilterSet;
}

export interface Substitution {
  input: number[];
  output: number[];
}

/**
 * Substitutions of one lookup, keyed by input glyph sequence. As in feaLib,
 * single and ligature rules of one run share a lookup: it is encoded as a
 * single substitution when every input is one glyph, and otherwise as a
 * ligature substitution in which single rules become one-glyph ligatures.
 */
export interface SubstLookup {
  kind: "subst";
  flags: LookupFlags;
  /** Output is one glyph, except for multiple substitution. */
  rules: Map<string, Substitution>;
  /** Set on the anonymous lookups that inline contextual substitutions create. */
  chained?: "single" | "ligature" | "multiple";
}

/** Alternate substitution (`sub a from [b c];`): glyph -> alternates. */
export interface AlternateLookup {
  kind: "alternate";
  flags: LookupFlags;
  alternates: Map<number, number[]>;
  /** Created by a contextual rule such as `sub x a' y from [b c];`. */
  chained?: true;
}

/** Chaining contextual substitution (GSUB 6), calling GSUB lookups. */
export interface ChainSubstLookup {
  kind: "chainsubst";
  flags: LookupFlags;
  rules: ChainRule[];
}

/** Chaining contextual positioning (GPOS 8): the same rules, calling GPOS lookups. */
export interface ChainPosLookup {
  kind: "chainpos";
  flags: LookupFlags;
  rules: ChainRule[];
}

/** Single positioning (`pos a 20;`, `pos [a b] <0 50 0 0>;`). */
export interface SinglePosLookup {
  kind: "singlepos";
  flags: LookupFlags;
  values: Map<number, ValueRecord>;
  variations?: Map<number, ValueVariation>;
  /** Created by a contextual rule with inline values. */
  chained?: true;
}

/** Pair positioning; glyph pairs win over class pairs. */
export interface PairLookup {
  kind: "pair";
  flags: LookupFlags;
  /** Keyed by "first,second". */
  glyphPairs: Map<string, GlyphPair>;
  classPairs: ClassPair[];
  /** Indices in `classPairs` where an explicit `subtable;` split starts. */
  subtableBreaks?: number[];
}

/** Marks of one attachment lookup: glyph -> mark class and anchor, as feaLib collects them. */
export type MarkRecords = Map<number, { cls: string; anchor: Anchor }>;

/** Mark class -> anchor (null for `<anchor NULL>`). */
export type AnchorsByClass = Map<string, Anchor | null>;

/** Mark-to-base attachment (`pos base a <anchor 250 500> mark @TOP;`). */
export interface MarkBaseLookup {
  kind: "markbase";
  flags: LookupFlags;
  marks: MarkRecords;
  bases: Map<number, AnchorsByClass>;
}

/** Mark-to-mark attachment (`pos mark acute <anchor 0 800> mark @TOP;`). */
export interface MarkMarkLookup {
  kind: "markmark";
  flags: LookupFlags;
  marks: MarkRecords;
  bases: Map<number, AnchorsByClass>;
}

/** Mark-to-ligature attachment: anchors per ligature component. */
export interface MarkLigLookup {
  kind: "marklig";
  flags: LookupFlags;
  marks: MarkRecords;
  ligatures: Map<number, AnchorsByClass[]>;
}

/** Cursive attachment (`pos cursive a <anchor 0 0> <anchor 500 0>;`): glyph -> entry, exit. */
export interface CursiveLookup {
  kind: "cursive";
  flags: LookupFlags;
  /** Sizes of `attachments` at which a `subtable;` statement stands. */
  subtableBreaks?: number[];
  attachments: Map<number, [Anchor | null, Anchor | null]>;
}

/** Reverse chaining single substitution (`rsub a b' c by d;`), one subtable per rule. */
export interface ReverseLookup {
  kind: "reverse";
  flags: LookupFlags;
  rules: ReverseChainRule[];
}

export type SubstitutionLookup = SubstLookup | AlternateLookup | ChainSubstLookup | ReverseLookup;
export type PositioningLookup =
  | SinglePosLookup
  | PairLookup
  | ChainPosLookup
  | MarkBaseLookup
  | MarkMarkLookup
  | MarkLigLookup
  | CursiveLookup;
export type Lookup = SubstitutionLookup | PositioningLookup;
export type LookupKind = Lookup["kind"];
export type LookupOf<K extends LookupKind> = Extract<Lookup, { kind: K }>;

/** An empty lookup of each kind. */
const EMPTY: { [K in LookupKind]: (flags: LookupFlags) => LookupOf<K> } = {
  subst: (flags) => ({ kind: "subst", flags, rules: new Map() }),
  alternate: (flags) => ({ kind: "alternate", flags, alternates: new Map() }),
  chainsubst: (flags) => ({ kind: "chainsubst", flags, rules: [] }),
  reverse: (flags) => ({ kind: "reverse", flags, rules: [] }),
  singlepos: (flags) => ({ kind: "singlepos", flags, values: new Map() }),
  pair: (flags) => ({ kind: "pair", flags, glyphPairs: new Map(), classPairs: [] }),
  chainpos: (flags) => ({ kind: "chainpos", flags, rules: [] }),
  markbase: (flags) => ({ kind: "markbase", flags, marks: new Map(), bases: new Map() }),
  markmark: (flags) => ({ kind: "markmark", flags, marks: new Map(), bases: new Map() }),
  marklig: (flags) => ({ kind: "marklig", flags, marks: new Map(), ligatures: new Map() }),
  cursive: (flags) => ({ kind: "cursive", flags, attachments: new Map() }),
};

export function emptyLookup<K extends LookupKind>(kind: K, flags: LookupFlags): LookupOf<K> {
  return EMPTY[kind](flags);
}

export function isPositioning(lookup: Lookup): lookup is PositioningLookup {
  switch (lookup.kind) {
    case "singlepos":
    case "pair":
    case "chainpos":
    case "markbase":
    case "markmark":
    case "marklig":
    case "cursive":
      return true;
    case "subst":
    case "alternate":
    case "chainsubst":
    case "reverse":
      return false;
  }
}

/** The longest run of glyphs a rule of the lookup looks at, for OS/2 usMaxContext. */
export function contextLength(lookup: Lookup): number {
  const longest = <T>(rules: Iterable<T>, length: (rule: T) => number) => {
    let max = 0;
    for (const rule of rules) max = Math.max(max, length(rule));
    return max;
  };
  switch (lookup.kind) {
    case "subst":
      return longest(lookup.rules.values(), (r) => r.input.length);
    case "alternate":
      return lookup.alternates.size > 0 ? 1 : 0;
    case "singlepos":
      return lookup.values.size > 0 ? 1 : 0;
    case "chainsubst":
    case "chainpos":
      return longest(lookup.rules, (r) => r.input.length + r.lookahead.length);
    case "reverse":
      return longest(lookup.rules, (r) => 1 + r.lookahead.length);
    case "pair":
      return 2;
    case "markbase":
    case "markmark":
      return lookup.bases.size > 0 ? 2 : 0;
    case "marklig":
      return lookup.ligatures.size > 0 ? 2 : 0;
    case "cursive":
      return lookup.attachments.size > 0 ? 2 : 0;
  }
}

/** Every substitution a lookup can make, context left aside; one entry per alternate. */
export function substitutionsOf(lookup: Lookup): Substitution[] {
  switch (lookup.kind) {
    case "subst":
      return [...lookup.rules.values()];
    case "alternate":
      return [...lookup.alternates].flatMap(([glyph, alternates]) => alternates.map((a) => ({ input: [glyph], output: [a] })));
    case "reverse":
      return lookup.rules.flatMap(({ mapping }) => [...mapping].map(([from, to]) => ({ input: [from], output: [to] })));
    default:
      return [];
  }
}
