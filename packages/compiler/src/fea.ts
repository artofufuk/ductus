/**
 * Built-in compiler for OpenType feature syntax (FEA): the subset that
 * @ductus/font-engine generateFeatures() emits and that hand-written features
 * commonly use.
 *
 * GSUB: languagesystem, glyph classes (ranges such as `[a-z]` and CIDs
 * included, as feaLib spells them out), feature blocks with script / language
 * (include_dflt, exclude_dflt), named lookup blocks and `lookup NAME;`
 * references, lookupflag (RightToLeft, IgnoreBaseGlyphs, IgnoreLigatures,
 * IgnoreMarks, MarkAttachmentType, UseMarkFilteringSet), `table GDEF` with
 * GlyphClassDef, single substitution (`sub a by b;`, `sub [a b] by [c d];`),
 * ligature substitution (`sub f i by fi;`, classes allowed in components),
 * multiple substitution and deletion (`sub a by b c;`, `sub a by NULL;`),
 * alternate substitution (`sub a from [b c];`), aalt from the features it
 * names (`feature aalt { feature salt; sub a by b; } aalt;`), reverse
 * chaining single substitution (`rsub a b' c by d;`), chaining contextual
 * substitution with marked input (`sub a b' c by d;`, `sub x a' y by b c;`,
 * `sub a' lookup L b' lookup M;`) and `ignore sub`.
 *
 * GPOS: single positioning with full value records (`pos a 20;`,
 * `pos [a b] <0 50 0 0>;`), pair positioning with values for either glyph
 * (`pos a b -40;`, `pos @A [b c] -40;`, `enum pos @A b -40;`,
 * `pos a <0 0 -40 0> b <NULL>;`, `pos a <-20 0 -20 0> b <10 0 0 0>;`), and chaining contextual positioning with values
 * after marked glyphs (`pos a b' 30 c;`), lookup calls (`pos a' lookup L b;`)
 * or `ignore pos`, and cursive, mark-to-base, mark-to-ligature and
 * mark-to-mark attachment from `markClass` and `anchorDef` definitions
 * (`pos cursive a <anchor 0 0> <anchor 500 0>;`, `pos base a <anchor 250 500>
 * mark @TOP;`, `pos ligature f_i <anchor 100 700> mark @TOP ligComponent
 * <anchor NULL>;`, `pos mark acute <anchor 0 800> mark @TOP;`, anchors in
 * formats 1 and 2), returned as lookups for the caller to combine with the
 * positioning it builds from project data, with the GDEF glyph classes the
 * source implies. Positioning in the features that data covers (kern, mark,
 * mkmk and dist by default) is skipped.
 *
 * Everything else (contextual alternate substitution,
 * GDEF statements other than GlyphClassDef, anchors and value records with
 * device tables, named value records, contextual pair
 * positioning, table blocks, include) is reported in `unsupported` and not
 * compiled, so callers can fall back to a full FEA compiler when they need
 * exact parity.
 *
 * Lookup and language-system semantics follow fontTools feaLib: rules before
 * the first `script` statement apply to every declared language system;
 * `script` selects its default language and resets the lookup flag;
 * `language` starts from the script's default lookups so far, or from none
 * with `exclude_dflt`; consecutive rules share a lookup while their type and
 * flag stay the same, and a new lookup starts after `script`, `language` or a
 * `lookup` reference. A named lookup holds rules of one type and flag only.
 */
import { BinaryWriter } from "./binary.js";
import { encodeLayoutTable, splitBySize, u16, type LayoutLookup } from "./layout.js";

interface Token {
  text: string;
  line: number;
  /** Whitespace or a comment came before this token in the source. */
  gap: boolean;
}

const SPECIALS = new Set([";", "{", "}", "[", "]", "<", ">", "=", ",", "'", "(", ")"]);

/** A CID written `\\123`, which names the glyph `cid00123`. */
const CID = /^\\\d+$/;

function cidName(cid: number): string {
  return `cid${String(cid).padStart(5, "0")}`;
}

function cidRange(start: number, limit: number): string[] | null {
  if (start > limit || limit - start > 0xffff) return null;
  const out: string[] = [];
  for (let c = start; c <= limit; c++) out.push(cidName(c));
  return out;
}

/**
 * The glyphs of a range such as `a-z`, `A.sc-Z.sc` or `a01-a10`, as feaLib's
 * make_glyph_range_ spells them out: the ends have the same length and differ
 * in one letter of the same case or in a number of up to three digits; null
 * for anything else.
 */
export function glyphRange(start: string, limit: string): string[] | null {
  if (start.length !== limit.length) return null;
  let p = 0;
  while (p < start.length && start[p] === limit[p]) p++;
  let q = 0;
  while (q < start.length && start[start.length - 1 - q] === limit[limit.length - 1 - q]) q++;
  const prefix = start.slice(0, p);
  const suffix = q > 0 ? start.slice(start.length - q) : "";
  const a = q > 0 ? start.slice(p, -q) : start.slice(p);
  const b = q > 0 ? limit.slice(p, -q) : limit.slice(p);
  if (a >= b) return null;
  const out: string[] = [];
  if ((/^[A-Z]$/.test(a) && /^[A-Z]$/.test(b)) || (/^[a-z]$/.test(a) && /^[a-z]$/.test(b))) {
    for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) out.push(prefix + String.fromCharCode(c) + suffix);
    return out;
  }
  if (/^[0-9]{1,3}$/.test(a) && /^[0-9]{1,3}$/.test(b)) {
    for (let n = Number(a); n <= Number(b); n++) out.push(prefix + ("000" + n).slice(-a.length) + suffix);
    return out;
  }
  return null;
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let line = 1;
  let i = 0;
  let gap = true;
  const push = (text: string) => {
    tokens.push({ text, line, gap });
    gap = false;
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n") {
      line++;
      i++;
      gap = true;
    } else if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      gap = true;
    } else if (ch === "#") {
      while (i < src.length && src[i] !== "\n") i++;
      gap = true;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') {
        if (src[j] === "\n") line++;
        j++;
      }
      push(src.slice(i, j + 1));
      i = j + 1;
    } else if (SPECIALS.has(ch)) {
      push(ch);
      i++;
    } else {
      let j = i;
      while (j < src.length && !/\s/.test(src[j]) && !SPECIALS.has(src[j]) && src[j] !== "#" && src[j] !== '"') j++;
      push(src.slice(i, j));
      i = j;
    }
  }
  return tokens;
}

/** Splits the token stream into `;`-terminated statements and `{ ... } name;` blocks. */
interface Statement {
  tokens: Token[];
  block?: Statement[];
  /** Tokens after the closing brace (block name and `;`). */
  trailer?: Token[];
  line: number;
}

function parseStatements(tokens: Token[], start: number, untilBrace: boolean): { list: Statement[]; next: number } {
  const list: Statement[] = [];
  let cur: Token[] = [];
  let i = start;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.text === "}" && untilBrace) {
      if (cur.length > 0) list.push({ tokens: cur, line: cur[0].line });
      return { list, next: i };
    }
    if (t.text === ";") {
      if (cur.length > 0) list.push({ tokens: cur, line: cur[0].line });
      cur = [];
      i++;
      continue;
    }
    if (t.text === "{") {
      const inner = parseStatements(tokens, i + 1, true);
      i = inner.next + 1; // skip "}"
      const trailer: Token[] = [];
      while (i < tokens.length && tokens[i].text !== ";") trailer.push(tokens[i++]);
      i++; // skip ";"
      list.push({ tokens: cur, block: inner.list, trailer, line: cur.length > 0 ? cur[0].line : t.line });
      cur = [];
      continue;
    }
    cur.push(t);
    i++;
  }
  if (cur.length > 0) list.push({ tokens: cur, line: cur[0].line });
  return { list, next: i };
}

function describe(st: Statement): string {
  // The statement as written, with each run of whitespace or comments as one space.
  const text = st.tokens.map((t, i) => (i > 0 && t.gap ? " " : "") + t.text).join("");
  return `line ${st.line}: ${st.block ? `${text} { ... }` : `${text};`}`;
}

export type LangSysKey = string; // "script/lang" with 4-character tags

function tag4(tag: string): string {
  return (tag + "    ").slice(0, 4);
}


type Table = "GSUB" | "GPOS";

/**
 * Substitutions collected for one lookup, keyed by input glyph sequence. As in
 * feaLib, single and ligature rules of one run share a lookup: it is encoded as
 * a single substitution when every input is one glyph, and otherwise as a
 * ligature substitution in which single rules become one-glyph ligatures.
 */
interface SubstLookup {
  kind: "subst";
  flag: number;
  /** input sequence -> output sequence (one glyph, except for multiple substitution). */
  rules: Map<string, { input: number[]; output: number[] }>;
  /** Set on the anonymous lookups that inline contextual substitutions create. */
  chained?: "single" | "ligature" | "multiple";
}

/** Alternate substitution (`sub a from [b c];`): glyph -> alternates. */
interface AlternateLookup {
  kind: "alternate";
  flag: number;
  alternates: Map<number, number[]>;
}

/** One rule of a chaining contextual substitution (format 3, glyph sets per position). */
interface ChainRule {
  backtrack: number[][]; // in text order, nearest glyph last
  input: number[][];
  lookahead: number[][];
  lookups: { at: number; lookup: number }[];
}

interface ChainLookup {
  kind: "chain";
  flag: number;
  rules: ChainRule[];
}

/** Chaining contextual positioning (GPOS 8): the same rules, calling GPOS lookups. */
interface ChainPosLookup {
  kind: "chainpos";
  flag: number;
  rules: ChainRule[];
}

/** x placement, y placement, x advance, y advance. */
type ValueRecord = [number, number, number, number];

/**
 * A value of a pair rule as feaLib makes it: null when none is given or it is
 * <NULL>; otherwise the fields that are not zero (format bits 1 x placement,
 * 2 y placement, 4 x advance, 8 y advance), or the x advance alone when all
 * are zero. A subtable's value format is the union of its values' formats, and
 * a second value format other than 0 makes the shaper skip the second glyph.
 */
type PairValue = { format: number; v: ValueRecord } | null;

function pairValue(v: ValueRecord): PairValue {
  let format = 0;
  v.forEach((x, i) => {
    if (x !== 0) format |= 1 << i;
  });
  return { format: format || 4, v };
}

const samePairValue = (a: PairValue, b: PairValue) =>
  a === b || (a !== null && b !== null && a.format === b.format && a.v.every((x, i) => x === b.v[i]));

/** Single positioning (`pos a 20;`, `pos [a b] <0 50 0 0>;`). */
interface SinglePosLookup {
  kind: "singlepos";
  flag: number;
  values: Map<number, ValueRecord>;
}

/** Pair adjustments of the first glyph's advance; glyph pairs win over class pairs. */
interface PairLookup {
  kind: "pair";
  flag: number;
  glyphPairs: Map<string, { first: number; second: number; v1: PairValue; v2: PairValue }>;
  classPairs: { left: number[]; right: number[]; v1: PairValue; v2: PairValue }[];
}

/** An anchor point; `point` is a contour point index (anchor format 2). */
interface FeaAnchor {
  x: number;
  y: number;
  point?: number;
}

/** Marks of one attachment lookup: glyph -> mark class and anchor, as feaLib collects them. */
type MarkRecords = Map<number, { cls: string; anchor: FeaAnchor }>;

/** Mark-to-base attachment (`pos base a <anchor 250 500> mark @TOP;`). */
interface MarkBaseLookup {
  kind: "markbase";
  flag: number;
  marks: MarkRecords;
  /** base -> mark class -> anchor (null for `<anchor NULL>`). */
  bases: Map<number, Map<string, FeaAnchor | null>>;
}

/** Mark-to-mark attachment (`pos mark acute <anchor 0 800> mark @TOP;`). */
interface MarkMarkLookup {
  kind: "markmark";
  flag: number;
  marks: MarkRecords;
  bases: Map<number, Map<string, FeaAnchor | null>>;
}

/** Mark-to-ligature attachment: anchors per ligature component. */
interface MarkLigLookup {
  kind: "marklig";
  flag: number;
  marks: MarkRecords;
  ligatures: Map<number, Map<string, FeaAnchor | null>[]>;
}

/** Cursive attachment (`pos cursive a <anchor 0 0> <anchor 500 0>;`): glyph -> entry, exit. */
interface CursiveLookup {
  kind: "cursive";
  flag: number;
  attachments: Map<number, [FeaAnchor | null, FeaAnchor | null]>;
}

/** Reverse chaining single substitution (`rsub a b' c by d;`), one subtable per rule. */
interface ReverseLookup {
  kind: "reverse";
  flag: number;
  rules: { backtrack: number[][]; lookahead: number[][]; mapping: Map<number, number> }[];
}

type FeaLookup =
  | ReverseLookup
  | SubstLookup
  | AlternateLookup
  | ChainLookup
  | ChainPosLookup
  | PairLookup
  | SinglePosLookup
  | MarkBaseLookup
  | MarkMarkLookup
  | MarkLigLookup
  | CursiveLookup;

const GPOS_KINDS = new Set<FeaLookup["kind"]>(["pair", "singlepos", "chainpos", "markbase", "markmark", "marklig", "cursive"]);
const tableOf = (kind: FeaLookup["kind"]): Table => (GPOS_KINDS.has(kind) ? "GPOS" : "GSUB");

function emptyLookup(kind: FeaLookup["kind"], flag: number): FeaLookup {
  switch (kind) {
    case "subst":
      return { kind, flag, rules: new Map() };
    case "alternate":
      return { kind, flag, alternates: new Map() };
    case "chain":
    case "chainpos":
      return { kind, flag, rules: [] };
    case "singlepos":
      return { kind, flag, values: new Map() };
    case "pair":
      return { kind, flag, glyphPairs: new Map(), classPairs: [] };
    case "markbase":
    case "markmark":
      return { kind, flag, marks: new Map(), bases: new Map() };
    case "marklig":
      return { kind, flag, marks: new Map(), ligatures: new Map() };
    case "cursive":
      return { kind, flag, attachments: new Map() };
    case "reverse":
      return { kind, flag, rules: [] };
  }
}

/** Features whose positioning compileTTF/compileOTF build from the project's data. */
const POSITIONING_FROM_DATA = ["kern", "mark", "mkmk", "dist"];

/** Most ligatures one rule with classes in its components may expand to. */
const MAX_LIGATURE_EXPANSION = 10000;

/** Features in which a bare positioning value adjusts the vertical advance. */
const VERTICAL_FEATURES = new Set(["vkrn", "vpal", "vhal", "valt"]);

const LOOKUP_FLAGS: Record<string, number> = {
  RightToLeft: 0x1,
  IgnoreBaseGlyphs: 0x2,
  IgnoreLigatures: 0x4,
  IgnoreMarks: 0x8,
};

export interface FeaLayoutOptions {
  /**
   * Feature tags whose positioning rules are left out because the caller
   * builds them from project data (default kern, mark, mkmk and dist, as
   * compileTTF does). Positioning in any other feature is compiled into GPOS.
   */
  positioningFromData?: Iterable<string>;
  /**
   * Glyphs a subset left out of the font. Rules and glyph classes that
   * mention them are pruned without warnings: a class loses the glyph, a
   * glyph-to-glyph pair or a ligature that uses it is dropped, and a rule
   * left with an empty position is skipped.
   */
  omitGlyphs?: Iterable<string>;
}

export interface FeaLayout {
  /** Encoded GSUB table, or null when no substitution was compiled. */
  gsub: Uint8Array | null;
  /** GPOS lookups compiled from the feature source, and where features use them. */
  gpos: {
    /** Number of GPOS lookups compiled from the feature source. */
    count: number;
    /**
     * The lookups, encoded for a GPOS whose lookup list puts them from index
     * `base` on (contextual positioning refers to other lookups by index).
     */
    encode(base: number): LayoutLookup[];
    features: Map<string, Map<LangSysKey, number[]>>;
  };
  /** Language systems declared by the source (DFLT/dflt when none). */
  languageSystems: LangSysKey[];
  /** Statements that were not compiled, with their line numbers. */
  unsupported: string[];
  /** Non-fatal problems (unknown glyphs, conflicting rules). */
  warnings: string[];
  gsubLookups: number;
  gposLookups: number;
  /** Longest context of any compiled rule (for OS/2 usMaxContext). */
  maxContext: number;
  /**
   * Every substitution the GSUB lookups can make, context left aside (input
   * glyph IDs to output glyph IDs; one entry per alternate), for closures.
   */
  substitutions: { input: number[]; output: number[] }[];
  /**
   * Some lookup skips glyphs by GDEF class (IgnoreBaseGlyphs, IgnoreLigatures,
   * IgnoreMarks), or the source attaches marks or defines mark classes.
   */
  needsGlyphClasses: boolean;
  /**
   * GDEF glyph classes (1 base, 2 ligature, 3 mark, 4 component): those of a
   * `table GDEF { GlyphClassDef ...; }` block, or else the ones the source
   * implies, as feaLib infers them.
   */
  glyphClasses: Map<number, number>;
  /** The classes come from a GlyphClassDef statement. */
  glyphClassesExplicit: boolean;
  /** GDEF MarkAttachClassDef from `lookupflag MarkAttachmentType`. */
  markAttachClasses: Map<number, number>;
  /** GDEF MarkGlyphSets from `lookupflag UseMarkFilteringSet`, in index order. */
  markFilterSets: number[][];
}

/**
 * Compiles the layout rules of `fea` for a font whose glyph IDs are given by
 * `glyphIds`: GSUB in full, and GPOS lookups for the caller to combine with
 * the positioning it builds itself.
 */
export function compileFeaLayout(
  fea: string,
  glyphIds: Map<string, number>,
  options: FeaLayoutOptions = {}
): FeaLayout {
  const unsupported: string[] = [];
  const warnings: string[] = [];
  const classes = new Map<string, string[]>();
  const languageSystems: LangSysKey[] = [];
  const lookups: Record<Table, FeaLookup[]> = { GSUB: [], GPOS: [] };
  const named = new Map<string, { table: Table; index: number } | null>();
  /** GPOS single positioning lookups that contextual rules created. */
  const singlePosChained = new Set<number>();
  // table -> feature tag -> langsys -> lookup indices
  const featureMap: Record<Table, Map<string, Map<LangSysKey, number[]>>> = { GSUB: new Map(), GPOS: new Map() };
  const fromData = new Set([...(options.positioningFromData ?? POSITIONING_FROM_DATA)].map(tag4));
  const omitted = new Set(options.omitGlyphs ?? []);
  /** A glyph a subset left out of the font. */
  const isOmitted = (name: string) => omitted.has(name) && !glyphIds.has(name);

  const { list } = parseStatements(tokenize(fea), 0, false);

  const resolveGlyphs = (tokens: Token[], at: number): { glyphs: string[]; next: number } | null => {
    const t = tokens[at];
    if (!t) return null;
    if (t.text === "[") {
      const glyphs: string[] = [];
      let i = at + 1;
      while (i < tokens.length && tokens[i].text !== "]") {
        const name = tokens[i].text;
        if (name.startsWith("@")) {
          const members = classes.get(name);
          if (!members) return null;
          glyphs.push(...members);
        } else if (/^\\\d+-\\\d+$/.test(name)) {
          // `\7-\9` without spaces: feaLib reads a CID, a hyphen and a CID.
          const [from, to] = name.split("-").map((x) => Number(x.slice(1)));
          const range = cidRange(from, to);
          if (!range) return null;
          glyphs.push(...range);
        } else if (CID.test(name)) {
          if (tokens[i + 1]?.text === "-" && CID.test(tokens[i + 2]?.text ?? "")) {
            const range = cidRange(Number(name.slice(1)), Number(tokens[i + 2].text.slice(1)));
            if (!range) return null;
            glyphs.push(...range);
            i += 2;
          } else {
            glyphs.push(cidName(Number(name.slice(1))));
          }
        } else if (name === "-" || SPECIALS.has(name)) {
          return null;
        } else {
          const glyph = name.startsWith("\\") ? name.slice(1) : name;
          if (glyph.includes("-") && !glyphIds.has(glyph)) {
            // "a-z" written as one name: a range if exactly one split names two glyphs of the font.
            const parts = glyph.split("-");
            const splits: [string, string][] = [];
            for (let k = 0; k < parts.length; k++) {
              const start = parts.slice(0, k).join("-");
              const limit = parts.slice(k).join("-");
              if (glyphIds.has(start) && glyphIds.has(limit)) splits.push([start, limit]);
            }
            const range = splits.length === 1 ? glyphRange(splits[0][0], splits[0][1]) : null;
            if (!range) return null;
            glyphs.push(...range);
          } else if (tokens[i + 1]?.text === "-") {
            const end = tokens[i + 2]?.text;
            if (end === undefined || SPECIALS.has(end) || end.startsWith("@") || CID.test(end)) return null;
            const range = glyphRange(glyph, end.startsWith("\\") ? end.slice(1) : end);
            if (!range) return null;
            glyphs.push(...range);
            i += 2;
          } else {
            glyphs.push(glyph);
          }
        }
        i++;
      }
      if (i >= tokens.length) return null;
      return { glyphs, next: i + 1 };
    }
    if (t.text.startsWith("@")) {
      const members = classes.get(t.text);
      return members ? { glyphs: [...members], next: at + 1 } : null;
    }
    if (SPECIALS.has(t.text) || t.text === "by" || t.text === "lookup") return null;
    if (CID.test(t.text)) return { glyphs: [cidName(Number(t.text.slice(1)))], next: at + 1 };
    // A number (a value record, or a glyph range bound) is not a glyph name.
    if (/^-?\d/.test(t.text) && !glyphIds.has(t.text)) return null;
    return { glyphs: [t.text.startsWith("\\") ? t.text.slice(1) : t.text], next: at + 1 };
  };

  // Mark classes and named anchors. As in feaLib, which collects mark classes
  // while parsing, a rule sees every definition of its classes.
  const anchorDefs = new Map<string, FeaAnchor>();
  const markClasses = new Map<string, { glyphs: string[]; anchors: Map<string, FeaAnchor> }>();
  const isNumber = (x: Token | undefined) => x !== undefined && /^-?\d+$/.test(x.text);
  /** `<anchor x y>`, `<anchor x y contourpoint n>`, `<anchor NAME>` or `<anchor NULL>` (null). */
  const parseAnchor = (t: Token[], at: number): { anchor: FeaAnchor | null; next: number } | undefined => {
    if (t[at]?.text !== "<" || t[at + 1]?.text !== "anchor") return undefined;
    let i = at + 2;
    let anchor: FeaAnchor | null;
    if (t[i]?.text === "NULL") {
      anchor = null;
      i++;
    } else if (isNumber(t[i]) && isNumber(t[i + 1])) {
      anchor = { x: Number(t[i].text), y: Number(t[i + 1].text) };
      i += 2;
      if (t[i]?.text === "contourpoint" && isNumber(t[i + 1])) {
        anchor.point = Number(t[i + 1].text);
        i += 2;
      }
    } else if (t[i] && anchorDefs.has(t[i].text)) {
      anchor = { ...anchorDefs.get(t[i].text)! };
      i++;
    } else {
      return undefined;
    }
    // Device tables (`<anchor 1 2 <device ...> ...>`) are not supported.
    if (t[i]?.text !== ">") return undefined;
    if (anchor && (Math.abs(anchor.x) > 32767 || Math.abs(anchor.y) > 32767 || (anchor.point ?? 0) < 0 || (anchor.point ?? 0) > 0xffff)) return undefined;
    return { anchor, next: i + 1 };
  };
  /** `markClass GLYPHS <anchor> @NAME;` */
  const defineMarkClass = (st: Statement): boolean => {
    const t = st.tokens;
    const target = resolveGlyphs(t, 1);
    const a = target ? parseAnchor(t, target.next) : undefined;
    if (!target || !a || !a.anchor || a.next !== t.length - 1 || !t[a.next].text.startsWith("@")) return false;
    const name = t[a.next].text;
    if (classes.has(name) && !markClasses.has(name)) return false; // a glyph class of that name
    const mc = markClasses.get(name) ?? { glyphs: [], anchors: new Map<string, FeaAnchor>() };
    // feaLib refuses a glyph defined twice in one mark class. Here the first
    // definition stands, with a warning when the second moves the anchor.
    for (const g of target.glyphs) {
      const prev = mc.anchors.get(g);
      if (prev) {
        if (prev.x !== a.anchor.x || prev.y !== a.anchor.y || prev.point !== a.anchor.point) {
          warnings.push(`${describe(st)} defines '${g}' in ${name} again with another anchor; kept the first`);
        }
        continue;
      }
      mc.glyphs.push(g);
      mc.anchors.set(g, a.anchor);
    }
    markClasses.set(name, mc);
    classes.set(name, mc.glyphs);
    return true;
  };
  /** `anchorDef x y NAME;` or `anchorDef x y contourpoint n NAME;` */
  const defineAnchor = (st: Statement): boolean => {
    const t = st.tokens;
    if (!isNumber(t[1]) || !isNumber(t[2])) return false;
    const anchor: FeaAnchor = { x: Number(t[1].text), y: Number(t[2].text) };
    let i = 3;
    if (t[i]?.text === "contourpoint" && isNumber(t[i + 1])) {
      anchor.point = Number(t[i + 1].text);
      i += 2;
    }
    if (i !== t.length - 1 || anchorDefs.has(t[i].text)) return false;
    anchorDefs.set(t[i].text, anchor);
    return true;
  };

  // Top level: language systems and classes first, as FEA requires.
  for (const st of list) {
    const head = st.tokens[0]?.text;
    if (st.block) continue;
    if (head === "languagesystem" && st.tokens.length === 3) {
      const key = `${tag4(st.tokens[1].text)}/${tag4(st.tokens[2].text)}`;
      if (!languageSystems.includes(key)) languageSystems.push(key);
    } else if (head?.startsWith("@") && st.tokens[1]?.text === "=") {
      const res = resolveGlyphs(st.tokens, 2);
      if (!res || res.next !== st.tokens.length) {
        unsupported.push(describe(st));
      } else {
        classes.set(head, res.glyphs);
      }
    } else if (head === "markClass") {
      if (!defineMarkClass(st)) unsupported.push(describe(st));
    } else if (head === "anchorDef") {
      if (!defineAnchor(st)) unsupported.push(describe(st));
    } else {
      unsupported.push(describe(st));
    }
  }
  if (languageSystems.length === 0) languageSystems.push(`DFLT/dflt`);
  // Mark classes defined inside feature and lookup blocks.
  const nestedMarkClasses = (statements: Statement[]) => {
    for (const st of statements) {
      if (st.block) nestedMarkClasses(st.block);
      else if (st.tokens[0]?.text === "markClass" && !defineMarkClass(st)) unsupported.push(describe(st));
    }
  };
  for (const st of list) if (st.block) nestedMarkClasses(st.block);

  const gid = (name: string, st: Statement): number | null => {
    const id = glyphIds.get(name);
    if (id === undefined && isOmitted(name)) return null; // left out by a subset: dropped quietly
    if (id === undefined) {
      warnings.push(`${describe(st)} references glyph '${name}', which is not in the font; rule skipped`);
      return null;
    }
    return id;
  };
  const gids = (names: string[], st: Statement): number[] | null => {
    const out: number[] = [];
    const kept = omitted.size > 0 ? names.filter((n) => !isOmitted(n)) : names;
    if (kept.length === 0 && names.length > 0) return null; // every glyph was left out by a subset
    for (const n of kept) {
      const id = gid(n, st);
      if (id === null) return null;
      out.push(id);
    }
    return out;
  };

  /** Where rules go: a feature block (registering lookups) or a named lookup block. */
  interface Scope {
    feature: string | null; // feature tag, or null in a top-level lookup block
    registrations: Record<Table, Map<LangSysKey, number[]>>;
    langsys: LangSysKey[];
    script: string;
    language: string;
    flag: number;
    current: FeaLookup | null;
    lookupName: string | null; // inside `lookup NAME { }`
  }

  const register = (scope: Scope, table: Table, index: number) => {
    if (scope.feature === null) return;
    for (const key of scope.langsys) {
      const indices = scope.registrations[table].get(key) ?? [];
      indices.push(index);
      scope.registrations[table].set(key, indices);
    }
  };

  const newLookup = (scope: Scope, lookup: FeaLookup): { lookup: FeaLookup; index: number } => {
    const table = tableOf(lookup.kind);
    lookups[table].push(lookup);
    const index = lookups[table].length - 1;
    if (scope.lookupName !== null) named.set(scope.lookupName, { table, index });
    register(scope, table, index);
    scope.current = lookup;
    return { lookup, index };
  };

  /** The lookup a rule of `kind` goes into, or null when a named block would mix types. */
  const lookupFor = <K extends FeaLookup["kind"]>(
    scope: Scope,
    kind: K,
    canAdd: (lk: Extract<FeaLookup, { kind: K }>) => boolean = () => true
  ): Extract<FeaLookup, { kind: K }> | null => {
    const cur = scope.current;
    if (cur && cur.kind === kind && cur.flag === scope.flag && canAdd(cur as Extract<FeaLookup, { kind: K }>)) {
      return cur as Extract<FeaLookup, { kind: K }>;
    }
    if (scope.lookupName !== null && cur) return null; // one type and flag per named lookup
    return newLookup(scope, emptyLookup(kind, scope.flag)).lookup as Extract<FeaLookup, { kind: K }>;
  };

  const sameSequence = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  const addSubst = (lk: SubstLookup, seq: number[], out: number[], names: string, rule: Statement) => {
    const key = seq.join(",");
    const prev = lk.rules.get(key);
    if (prev && !sameSequence(prev.output, out)) {
      warnings.push(`GSUB ${describe(rule)} substitutes '${names}' twice in one lookup; kept the first rule`);
      return;
    }
    if (!prev) lk.rules.set(key, { input: seq, output: out });
  };
  /**
   * As feaLib's AnySubstBuilder.can_add_mapping: single substitutions mix with
   * either, but a lookup does not hold both ligatures and multiple substitutions.
   */
  const substAccepts = (isMulti: boolean, isLiga: boolean) => (lk: SubstLookup) => {
    const rules = [...lk.rules.values()];
    const hasMulti = rules.some((r) => r.output.length > 1);
    const hasLiga = rules.some((r) => r.input.length > 1);
    return !(hasMulti && isLiga) && !(hasLiga && isMulti);
  };

  /** `sub` sequences with classes multiply out; null when too many or a glyph is unknown. */
  /** Classes in ligature components multiply; refuse an expansion no font needs. */
  const tooMany = (input: string[][], rule: Statement): boolean => {
    const expansion = input.reduce((n, options) => n * options.length, 1);
    if (expansion <= MAX_LIGATURE_EXPANSION) return false;
    unsupported.push(describe(rule));
    warnings.push(`GSUB ${describe(rule)} expands to ${expansion} ligatures (limit ${MAX_LIGATURE_EXPANSION}); rule not compiled`);
    return true;
  };

  /** Ligature input sequences with classes multiplied out; null when a glyph is unknown. */
  const expand = (input: string[][], rule: Statement): { ids: number[]; names: string[] }[] | null => {
    let sequences: { ids: number[]; names: string[] }[] = [{ ids: [], names: [] }];
    for (const options of input) {
      const next: { ids: number[]; names: string[] }[] = [];
      const present = options.filter((name) => !isOmitted(name));
      if (present.length === 0) return null; // a component every option of which a subset left out
      for (const name of present) {
        const id = gid(name, rule);
        if (id === null) return null;
        for (const seq of sequences) next.push({ ids: [...seq.ids, id], names: [...seq.names, name] });
      }
      sequences = next;
    }
    return sequences;
  };

  interface Item {
    glyphs: string[];
    marked: boolean;
    lookups: string[];
    /** Value record after a marked glyph in contextual positioning. */
    value?: ValueRecord;
  }

  /** Glyph items of a rule from `at` up to `by` or the end; null on anything else. */
  const parseItems = (t: Token[], at: number, stop: number, values = false): Item[] | null => {
    const items: Item[] = [];
    let i = at;
    while (i < stop) {
      const res = resolveGlyphs(t, i);
      if (!res || res.next > stop) return null;
      const item: Item = { glyphs: res.glyphs, marked: false, lookups: [] };
      i = res.next;
      if (i < stop && t[i].text === "'") {
        item.marked = true;
        i++;
        if (values && i < stop) {
          const v = valueRecordOf(t, i);
          if (v && v.next <= stop) {
            item.value = v.value;
            i = v.next;
          }
        }
      }
      while (i < stop && t[i].text === "lookup") {
        if (!item.marked || i + 1 >= stop) return null;
        item.lookups.push(t[i + 1].text);
        i += 2;
      }
      items.push(item);
    }
    return items;
  };

  /** Splits items into backtrack, input and lookahead around the marked run. */
  const contextOf = (items: Item[]): { backtrack: Item[]; input: Item[]; lookahead: Item[] } | null => {
    const first = items.findIndex((x) => x.marked);
    if (first < 0) return null;
    let last = first;
    while (last + 1 < items.length && items[last + 1].marked) last++;
    if (items.slice(last + 1).some((x) => x.marked)) return null;
    return { backtrack: items.slice(0, first), input: items.slice(first, last + 1), lookahead: items.slice(last + 1) };
  };

  const glyphSets = (items: Item[], rule: Statement): number[][] | null => {
    const out: number[][] = [];
    for (const item of items) {
      const ids = gids(item.glyphs, rule);
      if (!ids) return null;
      if (ids.length === 0) {
        warnings.push(`${describe(rule)} has an empty glyph class; rule skipped`);
        return null;
      }
      out.push(ids);
    }
    return out;
  };

  /**
   * The lookup an inline contextual substitution goes into. As in feaLib, it
   * reuses the earliest lookup of the same kind that this chain's rules call
   * and that does not map any of the inputs differently, or starts a new one
   * (with the chain's flag) after the lookups so far.
   */
  const chainedTarget = (
    chain: ChainLookup,
    kind: "single" | "ligature" | "multiple",
    mappings: { input: number[]; output: number[] }[]
  ): number => {
    let found = -1;
    for (const r of [...chain.rules].reverse()) {
      for (const ref of r.lookups) {
        const lk = lookups.GSUB[ref.lookup];
        if (lk.kind !== "subst" || lk.chained !== kind) continue;
        if (mappings.every((m) => sameSequence(lk.rules.get(m.input.join(","))?.output ?? m.output, m.output))) found = ref.lookup;
      }
    }
    if (found >= 0) return found;
    lookups.GSUB.push({ kind: "subst", flag: chain.flag, rules: new Map(), chained: kind });
    return lookups.GSUB.length - 1;
  };

  /** `sub a by b c;`, `sub a by NULL;` and their contextual forms (`sub x a' y by b c;`). */
  const multipleRule = (scope: Scope, rule: Statement, items: Item[], outputs: string[][]) => {
    if (outputs.some((o) => o.length !== 1) || items.some((x) => x.lookups.length > 0)) {
      unsupported.push(describe(rule)); // classes in a multiple substitution
      return;
    }
    const out: number[] = [];
    for (const o of outputs) {
      const id = gid(o[0], rule);
      if (id === null) return;
      out.push(id);
    }
    if (!items.some((x) => x.marked)) {
      if (items.length !== 1 || items[0].glyphs.length !== 1) {
        unsupported.push(describe(rule));
        return;
      }
      const a = gid(items[0].glyphs[0], rule);
      if (a === null) return;
      const lk = lookupFor(scope, "subst", substAccepts(out.length > 1, false));
      if (!lk) {
        unsupported.push(describe(rule));
        return;
      }
      addSubst(lk, [a], out, items[0].glyphs[0], rule);
      return;
    }
    const ctx = contextOf(items);
    if (!ctx || ctx.input.length !== 1 || ctx.input[0].glyphs.length !== 1) {
      unsupported.push(describe(rule));
      return;
    }
    const backtrack = glyphSets(ctx.backtrack, rule);
    const input = glyphSets(ctx.input, rule);
    const lookahead = glyphSets(ctx.lookahead, rule);
    if (!backtrack || !input || !lookahead) return;
    const chain = lookupFor(scope, "chain");
    if (!chain) {
      unsupported.push(describe(rule));
      return;
    }
    const index = chainedTarget(chain, "multiple", [{ input: input[0], output: out }]);
    const target = lookups.GSUB[index] as SubstLookup;
    addSubst(target, input[0], out, ctx.input[0].glyphs[0], rule);
    chain.rules.push({ backtrack, input, lookahead, lookups: [{ at: 0, lookup: index }] });
  };

  /** `sub a from [b c];` (alternates; contextual alternates are not compiled). */
  const alternateRule = (scope: Scope, rule: Statement, fromAt: number) => {
    const t = rule.tokens;
    const items = parseItems(t, 1, fromAt);
    const alts = resolveGlyphs(t, fromAt + 1);
    if (!items || items.length !== 1 || items[0].marked || items[0].glyphs.length !== 1 || !alts || alts.next !== t.length) {
      unsupported.push(describe(rule));
      return;
    }
    const a = gid(items[0].glyphs[0], rule);
    const ids = gids(alts.glyphs, rule);
    if (a === null || !ids) return;
    const lk = lookupFor(scope, "alternate");
    if (!lk) {
      unsupported.push(describe(rule));
      return;
    }
    if (lk.alternates.has(a)) {
      warnings.push(`GSUB ${describe(rule)} gives '${items[0].glyphs[0]}' alternates twice in one lookup; kept the first rule`);
      return;
    }
    lk.alternates.set(a, ids);
  };

  /**
   * `rsub` as feaLib reads it: one replaced glyph or class (the marked one, or
   * the whole input when nothing is marked) and one replacement glyph or class,
   * paired in the order written.
   */
  const reverseRule = (scope: Scope, rule: Statement) => {
    const t = rule.tokens;
    const fail = () => {
      unsupported.push(describe(rule));
    };
    const byAt = t.findIndex((x) => x.text === "by");
    if (byAt < 0 || t[byAt + 1]?.text === "NULL") return fail();
    const items = parseItems(t, 1, byAt);
    if (!items || items.length === 0 || items.some((x) => x.lookups.length > 0)) return fail();
    const ctx = items.some((x) => x.marked) ? contextOf(items) : { backtrack: [], input: items, lookahead: [] };
    if (!ctx || ctx.input.length !== 1) return fail();
    const out = resolveGlyphs(t, byAt + 1);
    if (!out || out.next !== t.length) return fail();
    const glyphs = ctx.input[0].glyphs;
    let replacements = out.glyphs;
    if (replacements.length === 1) replacements = glyphs.map(() => replacements[0]);
    if (glyphs.length === 0 || glyphs.length !== replacements.length) return fail();
    const keep = glyphs.map((g, k) => !isOmitted(g) && !isOmitted(replacements[k]));
    if (!keep.some(Boolean)) return;
    const from = gids(glyphs.filter((_, k) => keep[k]), rule);
    const to = gids(replacements.filter((_, k) => keep[k]), rule);
    const backtrack = glyphSets(ctx.backtrack, rule);
    const lookahead = glyphSets(ctx.lookahead, rule);
    if (!from || !to || !backtrack || !lookahead) return;
    const lk = lookupFor(scope, "reverse");
    if (!lk) return fail();
    const mapping = new Map<number, number>();
    from.forEach((g, k) => mapping.set(g, to[k]));
    lk.rules.push({ backtrack, lookahead, mapping });
  };

  const substRule = (scope: Scope, rule: Statement) => {
    const t = rule.tokens;
    const fromAt = t.findIndex((x) => x.text === "from");
    if (fromAt >= 0) {
      alternateRule(scope, rule, fromAt);
      return;
    }
    const byAt = t.findIndex((x) => x.text === "by");
    const items = parseItems(t, 1, byAt < 0 ? t.length : byAt);
    if (!items || items.length === 0) {
      unsupported.push(describe(rule));
      return;
    }
    const outputs: string[][] = [];
    if (byAt >= 0) {
      let i = byAt + 1;
      if (t.length === byAt + 2 && t[byAt + 1].text === "NULL") i = t.length; // deletion: no output glyphs
      while (i < t.length) {
        const res = resolveGlyphs(t, i);
        if (!res) {
          unsupported.push(describe(rule));
          return;
        }
        outputs.push(res.glyphs);
        i = res.next;
      }
    }
    // Multiple substitution: one input glyph, a sequence of output glyphs (or none).
    const multiple = byAt >= 0 && outputs.length !== 1;
    if (multiple) {
      multipleRule(scope, rule, items, outputs);
      return;
    }
    const output = outputs[0];

    if (!items.some((x) => x.marked)) {
      // Plain single or ligature substitution.
      if (!output || items.some((x) => x.lookups.length > 0)) {
        unsupported.push(describe(rule));
        return;
      }
      const input = items.map((x) => x.glyphs);
      if (input.length === 1) {
        const from = input[0];
        if (output.length !== 1 && output.length !== from.length) {
          unsupported.push(describe(rule));
          return;
        }
        const pairs: { a: number; b: number; name: string }[] = [];
        for (let k = 0; k < from.length; k++) {
          const a = gid(from[k], rule);
          const b = gid(output.length === 1 ? output[0] : output[k], rule);
          if (a !== null && b !== null) pairs.push({ a, b, name: from[k] });
        }
        if (pairs.length === 0) return;
        const lk = lookupFor(scope, "subst", substAccepts(false, false));
        if (!lk) {
          unsupported.push(describe(rule));
          return;
        }
        for (const p of pairs) addSubst(lk, [p.a], [p.b], p.name, rule);
        return;
      }
      if (output.length !== 1) {
        unsupported.push(describe(rule));
        return;
      }
      const lig = gid(output[0], rule);
      if (lig === null) return;
      if (tooMany(input, rule)) return;
      const sequences = expand(input, rule);
      if (!sequences) return;
      const lk = lookupFor(scope, "subst", substAccepts(false, true));
      if (!lk) {
        unsupported.push(describe(rule));
        return;
      }
      for (const seq of sequences) addSubst(lk, seq.ids, [lig], seq.names.join(" "), rule);
      return;
    }

    // Chaining contextual substitution.
    const ctx = contextOf(items);
    if (!ctx) {
      unsupported.push(describe(rule));
      return;
    }
    const backtrack = glyphSets(ctx.backtrack, rule);
    const input = glyphSets(ctx.input, rule);
    const lookahead = glyphSets(ctx.lookahead, rule);
    if (!backtrack || !input || !lookahead) return;
    const refs = ctx.input.flatMap((x, at) => x.lookups.map((name) => ({ at, name })));
    if (output && refs.length > 0) {
      unsupported.push(describe(rule));
      return;
    }
    const chain = lookupFor(scope, "chain");
    if (!chain) {
      unsupported.push(describe(rule));
      return;
    }
    const chainRule: ChainRule = { backtrack, input, lookahead, lookups: [] };
    if (output) {
      // Inline substitution: an anonymous lookup holds the mapping.
      if (input.length === 1) {
        const from = ctx.input[0].glyphs;
        if (output.length !== 1 && output.length !== from.length) {
          unsupported.push(describe(rule));
          return;
        }
        const pairs: [number, number][] = [];
        for (let k = 0; k < from.length; k++) {
          const outName = output.length === 1 ? output[0] : output[k];
          if (isOmitted(from[k]) || isOmitted(outName)) continue;
          const a = gid(from[k], rule);
          const b = gid(outName, rule);
          if (a === null || b === null) return;
          pairs.push([a, b]);
        }
        const index = chainedTarget(chain, "single", pairs.map(([a, b]) => ({ input: [a], output: [b] })));
        const target = lookups.GSUB[index] as SubstLookup;
        for (const [a, b] of pairs) target.rules.set(String(a), { input: [a], output: [b] });
        chainRule.lookups.push({ at: 0, lookup: index });
      } else {
        if (output.length !== 1) {
          unsupported.push(describe(rule));
          return;
        }
        const lig = gid(output[0], rule);
        if (lig === null) return;
        const ligInput = ctx.input.map((x) => x.glyphs);
        if (tooMany(ligInput, rule)) return;
        const sequences = expand(ligInput, rule);
        if (!sequences) return;
        const index = chainedTarget(chain, "ligature", sequences.map((seq) => ({ input: seq.ids, output: [lig] })));
        const target = lookups.GSUB[index] as SubstLookup;
        for (const seq of sequences) addSubst(target, seq.ids, [lig], seq.names.join(" "), rule);
        chainRule.lookups.push({ at: 0, lookup: index });
      }
    } else {
      if (refs.length === 0) {
        unsupported.push(describe(rule));
        return;
      }
      for (const ref of refs) {
        const target = named.get(ref.name);
        if (!target || target.table !== "GSUB") {
          unsupported.push(describe(rule));
          return;
        }
        chainRule.lookups.push({ at: ref.at, lookup: target.index });
      }
    }
    chain.rules.push(chainRule);
  };

  const ignoreRule = (scope: Scope, rule: Statement) => {
    const t = rule.tokens;
    const isPos = t[1]?.text === "pos" || t[1]?.text === "position";
    if (!isPos && t[1]?.text !== "sub" && t[1]?.text !== "substitute") {
      unsupported.push(describe(rule));
      return;
    }
    if (isPos && scope.feature !== null && fromData.has(scope.feature)) return; // built from project data
    const parsed: ChainRule[] = [];
    let start = 2;
    for (let i = 2; i <= t.length; i++) {
      if (i < t.length && t[i].text !== ",") continue;
      const items = parseItems(t, start, i);
      const ctx = items ? contextOf(items) : null;
      if (!items || !ctx || items.some((x) => x.lookups.length > 0)) {
        unsupported.push(describe(rule));
        return;
      }
      const backtrack = glyphSets(ctx.backtrack, rule);
      const input = glyphSets(ctx.input, rule);
      const lookahead = glyphSets(ctx.lookahead, rule);
      if (!backtrack || !input || !lookahead) return;
      parsed.push({ backtrack, input, lookahead, lookups: [] });
      start = i + 1;
    }
    const chain = lookupFor(scope, isPos ? "chainpos" : "chain");
    if (!chain) {
      unsupported.push(describe(rule));
      return;
    }
    chain.rules.push(...parsed);
  };

  /** A value record: a number (the x advance) or <x-placement y-placement x-advance y-advance>. */
  const valueRecordOf = (t: Token[], at: number): { value: ValueRecord; next: number } | null => {
    const num = (s: string | undefined) => (s !== undefined && /^-?\d+$/.test(s) ? Number(s) : null);
    const v = num(t[at]?.text);
    if (v !== null) return { value: [0, 0, v, 0], next: at + 1 };
    if (t[at]?.text === "<" && t[at + 5]?.text === ">") {
      const values = [1, 2, 3, 4].map((k) => num(t[at + k].text));
      if (values.every((x) => x !== null)) return { value: values as ValueRecord, next: at + 6 };
    }
    return null;
  };

  /** A pair rule's value: a number, <x-placement y-placement x-advance y-advance> or <NULL>. */
  const pairValueOf = (t: Token[], at: number): { value: PairValue; next: number } | null => {
    if (t[at]?.text === "<" && t[at + 1]?.text === "NULL" && t[at + 2]?.text === ">") return { value: null, next: at + 3 };
    const v = valueRecordOf(t, at);
    if (!v || v.value.some((x) => Math.abs(x) > 32767)) return null;
    return { value: pairValue(v.value), next: v.next };
  };

  const addSinglePos = (lk: SinglePosLookup, ids: number[], value: ValueRecord, rule: Statement) => {
    for (const g of ids) {
      const prev = lk.values.get(g);
      if (prev && prev.some((v, k) => v !== value[k])) {
        warnings.push(`GPOS ${describe(rule)} positions a glyph twice in one lookup; kept the first value`);
        continue;
      }
      lk.values.set(g, value);
    }
  };

  /** `pos a 20;`, `pos [a b] <0 50 0 0>;` */
  const singlePosRule = (scope: Scope, rule: Statement, glyphs: string[], value: ValueRecord) => {
    const ids = gids(glyphs, rule);
    if (!ids) return;
    if (ids.length === 0) {
      warnings.push(`${describe(rule)} has an empty glyph class; rule skipped`);
      return;
    }
    const lk = lookupFor(scope, "singlepos");
    if (!lk) {
      unsupported.push(describe(rule));
      return;
    }
    addSinglePos(lk, ids, value, rule);
  };

  /**
   * Chaining contextual positioning: values after marked glyphs
   * (`pos a b' 20 c;`), lookup calls (`pos a' lookup L b;`) or neither
   * (context only). Inline values go to single positioning lookups that
   * this chain reuses as feaLib's find_chainable_single_pos does.
   */
  const contextualPosRule = (scope: Scope, rule: Statement) => {
    const t = rule.tokens;
    const items = parseItems(t, 1, t.length, true);
    const ctx = items ? contextOf(items) : null;
    if (!items || !ctx || ctx.input.some((x) => x.value && x.lookups.length > 0) || items.some((x) => !x.marked && x.value)) {
      unsupported.push(describe(rule)); // contextual pair, cursive or mark positioning
      return;
    }
    const backtrack = glyphSets(ctx.backtrack, rule);
    const input = glyphSets(ctx.input, rule);
    const lookahead = glyphSets(ctx.lookahead, rule);
    if (!backtrack || !input || !lookahead) return;
    const refs: { at: number; lookup: number }[] = [];
    for (const [at, x] of ctx.input.entries()) {
      for (const name of x.lookups) {
        const target = named.get(name);
        if (!target || target.table !== "GPOS") {
          unsupported.push(describe(rule));
          return;
        }
        refs.push({ at, lookup: target.index });
      }
    }
    const chain = lookupFor(scope, "chainpos");
    if (!chain) {
      unsupported.push(describe(rule));
      return;
    }
    const targets = chain.rules.flatMap((r) => r.lookups.map((l) => l.lookup));
    for (const [at, x] of ctx.input.entries()) {
      if (!x.value) continue;
      const value = x.value;
      let found = -1;
      for (const index of [...targets].reverse()) {
        const lk = lookups.GPOS[index];
        if (lk.kind !== "singlepos" || !singlePosChained.has(index)) continue;
        if (input[at].every((g) => !lk.values.has(g) || lk.values.get(g)!.every((v, k) => v === value[k]))) found = index;
      }
      if (found < 0) {
        lookups.GPOS.push({ kind: "singlepos", flag: chain.flag, values: new Map() });
        found = lookups.GPOS.length - 1;
        singlePosChained.add(found);
        targets.push(found);
      }
      addSinglePos(lookups.GPOS[found] as SinglePosLookup, input[at], value, rule);
      refs.push({ at, lookup: found });
    }
    refs.sort((a, b) => a.at - b.at);
    chain.rules.push({ backtrack, input, lookahead, lookups: refs });
  };

  /**
   * Cursive, mark-to-base, mark-to-ligature and mark-to-mark attachment, as
   * feaLib's add_cursive_pos and add_mark_*_pos build them: every mark of a
   * class the rule names joins the lookup with its markClass anchor, and a
   * later rule replaces a base's anchor for a class (or a ligature's anchors,
   * or a glyph's entry and exit).
   */
  const attachRule = (scope: Scope, rule: Statement, keyword: "base" | "mark" | "ligature" | "cursive", at: number) => {
    const t = rule.tokens;
    const fail = () => {
      unsupported.push(describe(rule));
    };
    const target = resolveGlyphs(t, at);
    if (!target) return fail();
    let i = target.next;
    if (keyword === "cursive") {
      const entry = parseAnchor(t, i);
      const exit = entry ? parseAnchor(t, entry.next) : undefined;
      if (!entry || !exit || exit.next !== t.length) return fail();
      const ids = gids(target.glyphs, rule);
      if (!ids) return;
      if (ids.length === 0) {
        warnings.push(`${describe(rule)} has an empty glyph class; rule skipped`);
        return;
      }
      const lk = lookupFor(scope, "cursive");
      if (!lk) return fail();
      for (const id of ids) lk.attachments.set(id, [entry.anchor, exit.anchor]);
      return;
    }
    // [<anchor> mark @CLASS]*, and for ligatures more of them after each ligComponent.
    const components: { anchor: FeaAnchor | null; cls: string }[][] = [[]];
    while (i < t.length) {
      if (keyword === "ligature" && t[i].text === "ligComponent") {
        components.push([]);
        i++;
        continue;
      }
      const a = parseAnchor(t, i);
      if (!a) return fail();
      i = a.next;
      if (t[i]?.text !== "mark") {
        if (a.anchor === null && keyword === "ligature") continue; // a component with no anchor
        return fail();
      }
      const cls = t[i + 1]?.text;
      if (cls === undefined || !markClasses.has(cls)) return fail();
      components[components.length - 1].push({ anchor: a.anchor, cls });
      i += 2;
    }
    if (keyword !== "ligature" && components[0].length === 0) return fail();
    // feaLib: a mark class used twice in one anchor list is an error.
    if (components.some((c) => new Set(c.map((x) => x.cls)).size !== c.length)) return fail();
    const ids = gids(target.glyphs, rule);
    if (!ids) return;
    if (ids.length === 0) {
      warnings.push(`${describe(rule)} has an empty glyph class; rule skipped`);
      return;
    }
    const markIds = new Map<string, number[]>();
    for (const c of components) {
      for (const { cls } of c) {
        if (markIds.has(cls)) continue;
        const list = gids(markClasses.get(cls)!.glyphs, rule);
        if (!list) return;
        markIds.set(cls, list);
      }
    }
    const lk = lookupFor(scope, keyword === "base" ? "markbase" : keyword === "mark" ? "markmark" : "marklig");
    if (!lk) return fail();
    // feaLib: a glyph cannot be in two mark classes of one lookup.
    for (const [cls, list] of markIds) {
      for (const id of list) {
        const prev = lk.marks.get(id);
        if (prev && prev.cls !== cls) {
          warnings.push(`GPOS ${describe(rule)} puts a mark in two mark classes of one lookup (${prev.cls} and ${cls}); rule skipped`);
          return fail();
        }
      }
    }
    for (const [cls, list] of markIds) {
      const mc = markClasses.get(cls)!;
      list.forEach((id, k) => {
        if (!lk.marks.has(id)) lk.marks.set(id, { cls, anchor: mc.anchors.get(mc.glyphs[k])! });
      });
    }
    if (lk.kind === "marklig") {
      const anchors = components.map((c) => new Map(c.map((x) => [x.cls, x.anchor] as const)));
      for (const id of ids) lk.ligatures.set(id, anchors);
      return;
    }
    for (const id of ids) {
      const map = lk.bases.get(id) ?? new Map<string, FeaAnchor | null>();
      for (const { anchor, cls } of components[0]) map.set(cls, anchor);
      lk.bases.set(id, map);
    }
  };

  const posRule = (scope: Scope, rule: Statement) => {
    const t = rule.tokens;
    let at = 1;
    const isEnum = t[0].text === "enum";
    if (isEnum) {
      if (t[1]?.text !== "pos" && t[1]?.text !== "position") {
        unsupported.push(describe(rule));
        return;
      }
      at = 2;
    }
    if (scope.feature !== null && fromData.has(scope.feature)) return; // built from project data
    if (scope.feature !== null && VERTICAL_FEATURES.has(scope.feature)) {
      unsupported.push(describe(rule)); // a bare number there is a vertical advance
      return;
    }
    const keyword = t[at]?.text;
    if (keyword === "base" || keyword === "mark" || keyword === "ligature" || keyword === "cursive") {
      // feaLib refuses `enum` here; contextual attachment goes through `lookup`.
      if (isEnum || t.some((x) => x.text === "'")) unsupported.push(describe(rule));
      else attachRule(scope, rule, keyword, at + 1);
      return;
    }
    if (!isEnum && t.some((x) => x.text === "'")) {
      contextualPosRule(scope, rule);
      return;
    }
    const first = resolveGlyphs(t, at);
    const single = first && !isEnum ? valueRecordOf(t, first.next) : null;
    if (first && single && single.next === t.length) {
      singlePosRule(scope, rule, first.glyphs, single.value);
      return;
    }
    // `pos L R <v>;` (the value is the first glyph's), `pos L <v1> R <v2>;`, `<NULL>` for none.
    const left = resolveGlyphs(t, at);
    const afterLeft = left ? pairValueOf(t, left.next) : null;
    const rightAt = afterLeft ? afterLeft.next : left?.next ?? t.length;
    const right = left ? resolveGlyphs(t, rightAt) : null;
    const afterRight = right ? pairValueOf(t, right.next) : null;
    const end = afterRight ? afterRight.next : right?.next;
    if (!left || !right || (!afterLeft && !afterRight) || end !== t.length || t.some((x) => x.text === "'")) {
      unsupported.push(describe(rule)); // contextual pairs, value record names, device tables
      return;
    }
    const v1 = afterLeft ? afterLeft.value : afterRight!.value;
    const v2 = afterLeft && afterRight ? afterRight.value : null;
    const leftIds = gids(left.glyphs, rule);
    const rightIds = gids(right.glyphs, rule);
    if (!leftIds || !rightIds) return;
    if (leftIds.length === 0 || rightIds.length === 0) {
      warnings.push(`${describe(rule)} has an empty glyph class; rule skipped`);
      return;
    }
    const lk = lookupFor(scope, "pair");
    if (!lk) {
      unsupported.push(describe(rule));
      return;
    }
    const isClass = (k: number) => t[k].text === "[" || t[k].text.startsWith("@");
    if (isEnum || (!isClass(at) && !isClass(rightAt))) {
      for (const a of leftIds) {
        for (const b of rightIds) {
          const key = `${a},${b}`;
          const prev = lk.glyphPairs.get(key);
          if (prev) {
            if (!samePairValue(prev.v1, v1) || !samePairValue(prev.v2, v2)) {
              warnings.push(`GPOS ${describe(rule)} repeats a glyph pair in one lookup; kept the first value`);
            }
            continue;
          }
          lk.glyphPairs.set(key, { first: a, second: b, v1, v2 });
        }
      }
      return;
    }
    lk.classPairs.push({ left: [...new Set(leftIds)].sort((x, y) => x - y), right: [...new Set(rightIds)].sort((x, y) => x - y), v1, v2 });
  };

  // GDEF mark attachment classes and mark glyph sets, numbered as feaLib
  // numbers them: one per distinct glyph set, in order of first use.
  const markAttachClassIds = new Map<string, number>();
  const markAttach = new Map<number, number>();
  const markFilterSetIds = new Map<string, number>();
  const markFilterSets: number[][] = [];
  const glyphSetOf = (t: Token[], at: number): { ids: number[]; next: number } | null => {
    const res = resolveGlyphs(t, at);
    if (!res) return null;
    const ids: number[] = [];
    for (const name of res.glyphs) {
      if (isOmitted(name)) continue;
      const id = glyphIds.get(name);
      if (id === undefined) return null;
      ids.push(id);
    }
    return { ids: [...new Set(ids)].sort((a, b) => a - b), next: res.next };
  };

  /**
   * `lookupflag` with names (RightToLeft, IgnoreBaseGlyphs, IgnoreLigatures,
   * IgnoreMarks, MarkAttachmentType @CLASS, UseMarkFilteringSet @CLASS) or a
   * number up to 15. The flag a scope carries keeps the mark filtering set
   * above bit 16, so lookups with different sets never share a lookup.
   */
  const flagRule = (scope: Scope, rule: Statement): boolean => {
    const tokens = rule.tokens;
    const t = tokens.slice(1).map((x) => x.text);
    if (t.length === 1 && /^\d+$/.test(t[0])) {
      const v = Number(t[0]);
      if (v > 0xf) return false; // attachment types and filtering sets need their glyph classes
      scope.flag = v;
      return true;
    }
    let flag = 0;
    let attach: number[] | null = null;
    let filter: number[] | null = null;
    for (let i = 1; i < tokens.length; i++) {
      const name = tokens[i].text;
      if (name === "MarkAttachmentType" || name === "UseMarkFilteringSet") {
        const set = glyphSetOf(tokens, i + 1);
        if (set && set.ids.length === 0 && omitted.size > 0) {
          // A subset left out every mark of the class: the lookup skips all marks.
          flag |= LOOKUP_FLAGS.IgnoreMarks;
          i = set.next - 1;
          continue;
        }
        if (!set || set.ids.length === 0) return false;
        if (name === "MarkAttachmentType") attach = set.ids;
        else filter = set.ids;
        i = set.next - 1;
        continue;
      }
      if (!(name in LOOKUP_FLAGS)) return false;
      flag |= LOOKUP_FLAGS[name];
    }
    if (attach) {
      const key = attach.join(",");
      let id = markAttachClassIds.get(key);
      if (id === undefined) {
        // feaLib refuses a glyph in two attachment classes.
        if (attach.some((g) => markAttach.has(g)) || markAttachClassIds.size >= 255) return false;
        id = markAttachClassIds.size + 1;
        markAttachClassIds.set(key, id);
        for (const g of attach) markAttach.set(g, id);
      }
      flag |= id << 8;
    }
    if (filter) {
      const key = filter.join(",");
      let id = markFilterSetIds.get(key);
      if (id === undefined) {
        if (markFilterSets.length >= 0xffff) return false;
        id = markFilterSets.length;
        markFilterSetIds.set(key, id);
        markFilterSets.push(filter);
      }
      flag = (flag | 0x10) + id * 0x10000;
    }
    scope.flag = flag;
    return true;
  };

  /**
   * aalt, as feaLib builds it: `feature TAG;` names features whose alternates
   * it gathers, and its own `sub a by b;` and `sub a from [b c];` come first.
   */
  const aalt = { defined: false, features: [] as string[], alternates: new Map<number, number[]>() };
  const addAlternates = (into: Map<number, number[]>, glyph: number, alts: number[]) => {
    let list = into.get(glyph);
    if (!list) {
      list = [];
      into.set(glyph, list);
    }
    for (const a of alts) if (!list.includes(a)) list.push(a);
  };
  const aaltRule = (rule: Statement) => {
    const t = rule.tokens;
    const head = t[0]?.text;
    if (head === "feature" && t.length === 2 && !rule.block) {
      aalt.features.push(tag4(t[1].text));
      return;
    }
    if ((head === "sub" || head === "substitute") && !rule.block && !t.some((x) => x.text === "'")) {
      const from = resolveGlyphs(t, 1);
      const keyword = from ? t[from.next]?.text : undefined;
      const to = from && (keyword === "by" || keyword === "from") ? resolveGlyphs(t, from.next + 1) : null;
      if (from && to && to.next === t.length) {
        const ok = keyword === "from" ? from.glyphs.length === 1 : to.glyphs.length === 1 || to.glyphs.length === from.glyphs.length;
        if (ok && keyword !== "from" && to.glyphs.length === from.glyphs.length && omitted.size > 0) {
          // Glyph-to-glyph pairs: a pair loses both glyphs when a subset left one out.
          const keep = from.glyphs.map((g, k) => !isOmitted(g) && !isOmitted(to.glyphs[k]));
          from.glyphs = from.glyphs.filter((_, k) => keep[k]);
          to.glyphs = to.glyphs.filter((_, k) => keep[k]);
          if (from.glyphs.length === 0) return;
        }
        if (ok) {
          const a = gids(from.glyphs, rule);
          const b = gids(to.glyphs, rule);
          if (!a || !b) return;
          if (keyword === "from") addAlternates(aalt.alternates, a[0], b);
          else a.forEach((g, k) => addAlternates(aalt.alternates, g, [b.length === 1 ? b[0] : b[k]]));
          return;
        }
      }
    }
    unsupported.push(describe(rule)); // aalt takes feature references and substitutions only
  };

  /** Rules of a feature or lookup block. */
  const runRules = (scope: Scope, rules: Statement[]) => {
    const setLanguage = (lang: string, includeDefault: boolean) => {
      scope.current = null;
      const key = `${scope.script}/${lang}`;
      for (const table of ["GSUB", "GPOS"] as const) {
        const reg = scope.registrations[table];
        const defaults = reg.get(`${scope.script}/dflt`) ?? [];
        const indices = reg.get(key) ?? [];
        if (lang === "dflt" || includeDefault) {
          for (const idx of defaults) if (!indices.includes(idx)) indices.push(idx);
          reg.set(key, indices);
        } else {
          reg.set(key, indices.filter((idx) => !defaults.includes(idx)));
        }
      }
      scope.langsys = [key];
      scope.language = lang;
    };

    for (const rule of rules) {
      const t = rule.tokens;
      const head = t[0]?.text;
      if (scope.feature === "aalt" && scope.lookupName === null) {
        aaltRule(rule);
        continue;
      }
      if (rule.block) {
        if (head === "lookup" && (t.length === 2 || (t.length === 3 && t[2].text === "useExtension")) && scope.lookupName === null) {
          lookupBlock(scope, rule);
        } else {
          unsupported.push(describe(rule));
        }
        continue;
      }
      if (head === "script" && t.length === 2 && scope.feature !== null && scope.lookupName === null) {
        const next = tag4(t[1].text);
        if (next !== scope.script || scope.language !== "dflt") {
          scope.script = next;
          scope.flag = 0;
        }
        setLanguage("dflt", true);
        continue;
      }
      if (head === "language" && t.length >= 2 && scope.feature !== null && scope.lookupName === null) {
        const flags = t.slice(2).map((x) => x.text);
        if (flags.some((f) => f !== "include_dflt" && f !== "exclude_dflt" && f !== "required")) {
          unsupported.push(describe(rule));
          continue;
        }
        // `required` makes the feature the language's required feature, which this
        // compiler does not write: the lookups still apply, and the flag is reported.
        if (flags.includes("required")) unsupported.push(describe(rule));
        setLanguage(tag4(t[1].text), !flags.includes("exclude_dflt"));
        continue;
      }
      if (head === "lookupflag") {
        if (!flagRule(scope, rule)) unsupported.push(describe(rule));
        continue;
      }
      if (head === "lookup" && t.length === 2 && scope.lookupName === null && scope.feature !== null) {
        const target = named.get(t[1].text);
        if (target === undefined) {
          unsupported.push(describe(rule));
          continue;
        }
        scope.current = null;
        if (target) register(scope, target.table, target.index);
        continue;
      }
      if (head === "sub" || head === "substitute") {
        substRule(scope, rule);
        continue;
      }
      if (head === "rsub" || head === "reversesub") {
        reverseRule(scope, rule);
        continue;
      }
      if (head === "ignore") {
        ignoreRule(scope, rule);
        continue;
      }
      if (head === "pos" || head === "position" || head === "enum") {
        posRule(scope, rule);
        continue;
      }
      if (head === "markClass") continue; // see the top level
      unsupported.push(describe(rule));
    }
  };

  /** `lookup NAME { ... } NAME;`, at the top level or inside a feature block. */
  const lookupBlock = (outer: Scope | null, st: Statement) => {
    const name = st.tokens[1].text;
    if (named.has(name) || st.trailer?.[0]?.text !== name) {
      unsupported.push(describe(st));
      return;
    }
    named.set(name, null); // empty until its first rule
    const scope: Scope = outer
      ? { ...outer, current: null, lookupName: name }
      : {
          feature: null,
          registrations: { GSUB: new Map(), GPOS: new Map() },
          langsys: [],
          script: "DFLT",
          language: "dflt",
          flag: 0,
          current: null,
          lookupName: name,
        };
    runRules(scope, st.block ?? []);
    if (outer) {
      outer.current = null;
      outer.flag = scope.flag; // a lookupflag inside a feature's lookup block stays in force
    }
  };

  /** `table GDEF { GlyphClassDef [bases], [ligatures], [marks], [components]; } GDEF;` */
  const explicitClasses = new Map<number, number>();
  let glyphClassesExplicit = false;
  const gdefBlock = (statements: Statement[]) => {
    for (const st of statements) {
      const t = st.tokens;
      if (st.block || t[0]?.text !== "GlyphClassDef") {
        unsupported.push(describe(st)); // Attach, LigatureCaretByPos and the like
        continue;
      }
      const assigned = new Map<number, number>();
      let i = 1;
      let ok = true;
      for (let cls = 1; cls <= 4 && ok; cls++) {
        if (t[i] && t[i].text !== ",") {
          if (t[i].text !== "[" && !t[i].text.startsWith("@")) ok = false; // a class, not a glyph name
          const set = ok ? glyphSetOf(t, i) : null;
          if (!set) ok = false;
          else {
            for (const g of set.ids) {
              const prev = assigned.get(g) ?? explicitClasses.get(g);
              if (prev !== undefined && prev !== cls) ok = false; // feaLib: a glyph in two classes
              assigned.set(g, cls);
            }
            i = set.next;
          }
        }
        if (cls < 4) {
          if (t[i]?.text !== ",") ok = false;
          i++;
        }
      }
      if (!ok || i !== t.length) {
        unsupported.push(describe(st));
        continue;
      }
      for (const [g, cls] of assigned) explicitClasses.set(g, cls);
      glyphClassesExplicit = true;
    }
  };

  for (const st of list) {
    if (!st.block) continue;
    const kind = st.tokens[0]?.text;
    if (kind === "lookup" && (st.tokens.length === 2 || (st.tokens.length === 3 && st.tokens[2].text === "useExtension"))) {
      lookupBlock(null, st);
      continue;
    }
    if (kind === "table" && st.tokens.length === 2 && st.tokens[1].text === "GDEF" && st.trailer?.[0]?.text === "GDEF") {
      gdefBlock(st.block);
      continue;
    }
    const aaltExtension = kind === "feature" && st.tokens.length === 3 && st.tokens[1].text === "aalt" && st.tokens[2].text === "useExtension";
    if (kind !== "feature" || (st.tokens.length !== 2 && !aaltExtension) || st.trailer?.[0]?.text !== st.tokens[1].text) {
      unsupported.push(describe(st));
      continue;
    }
    const featureTag = tag4(st.tokens[1].text);
    if (featureTag === "aalt") aalt.defined = true;
    // As in feaLib, a feature block registers lookups in a fresh table (so
    // `language` only inherits default lookups of the same block), merged into
    // the feature's registrations when the block ends.
    // feaLib starts each feature at the first declared language system in tag order.
    const first = [...languageSystems].sort()[0];
    const scope: Scope = {
      feature: featureTag,
      registrations: { GSUB: new Map(), GPOS: new Map() },
      langsys: [...languageSystems],
      script: first.split("/")[0],
      language: first.split("/")[1],
      flag: 0,
      current: null,
      lookupName: null,
    };
    runRules(scope, st.block);
    for (const table of ["GSUB", "GPOS"] as const) {
      const merged = featureMap[table].get(featureTag) ?? new Map<LangSysKey, number[]>();
      for (const [key, indices] of scope.registrations[table]) {
        const l = merged.get(key) ?? [];
        l.push(...indices);
        merged.set(key, l);
      }
      if (merged.size > 0) featureMap[table].set(featureTag, merged);
    }
  }

  /** Alternates a GSUB lookup offers, as feaLib's getAlternateGlyphs gives them. */
  const alternatesOf = (index: number, visiting: Set<number>): Map<number, number[]> => {
    const out = new Map<number, number[]>();
    const lk = lookups.GSUB[index];
    if (!lk || visiting.has(index)) return out;
    if (lk.kind === "subst") {
      for (const r of lk.rules.values()) if (r.input.length === 1 && r.output.length === 1) out.set(r.input[0], [r.output[0]]);
    } else if (lk.kind === "alternate") {
      for (const [g, alts] of lk.alternates) out.set(g, [...alts]);
    } else if (lk.kind === "chain") {
      visiting.add(index);
      for (const rule of lk.rules) {
        for (const ref of rule.lookups) {
          for (const [g, alts] of alternatesOf(ref.lookup, visiting)) addAlternates(out, g, alts);
        }
      }
      visiting.delete(index);
    }
    return out;
  };

  /**
   * The aalt lookups go first in GSUB: a single substitution for glyphs with
   * one alternate and an alternate substitution for the rest, registered under
   * every declared language system.
   */
  const buildAalt = () => {
    const alternates = new Map<number, number[]>();
    for (const [g, alts] of aalt.alternates) addAlternates(alternates, g, alts);
    for (const tag of aalt.features) {
      const byLangSys = featureMap.GSUB.get(tag);
      if (!byLangSys && !featureMap.GPOS.has(tag)) {
        warnings.push(`aalt names feature '${tag.trim()}', which is not defined`);
        continue;
      }
      for (const indices of byLangSys?.values() ?? []) {
        for (const index of indices) {
          for (const [g, alts] of alternatesOf(index, new Set())) addAlternates(alternates, g, alts);
        }
      }
    }
    const added: FeaLookup[] = [];
    const single = [...alternates].filter(([, alts]) => alts.length === 1);
    const multi = [...alternates].filter(([, alts]) => alts.length > 1);
    if (single.length > 0) {
      added.push({ kind: "subst", flag: 0, rules: new Map(single.map(([g, [alt]]) => [String(g), { input: [g], output: [alt] }])) });
    }
    if (multi.length > 0) added.push({ kind: "alternate", flag: 0, alternates: new Map(multi) });
    featureMap.GSUB.delete("aalt");
    if (added.length === 0) return;
    const shift = added.length;
    for (const lk of lookups.GSUB) {
      if (lk.kind === "chain") for (const rule of lk.rules) for (const ref of rule.lookups) ref.lookup += shift;
    }
    for (const byLangSys of featureMap.GSUB.values()) {
      for (const [key, indices] of byLangSys) byLangSys.set(key, indices.map((i) => i + shift));
    }
    lookups.GSUB.unshift(...added);
    featureMap.GSUB.set("aalt", new Map(languageSystems.map((key) => [key, added.map((_, i) => i)])));
  };
  if (aalt.defined) buildAalt();

  let maxContext = 0;
  for (const lk of lookups.GSUB) {
    if (lk.kind === "subst") for (const r of lk.rules.values()) maxContext = Math.max(maxContext, r.input.length);
    if (lk.kind === "alternate" && lk.alternates.size > 0) maxContext = Math.max(maxContext, 1);
    if (lk.kind === "chain") for (const r of lk.rules) maxContext = Math.max(maxContext, r.input.length + r.lookahead.length);
    if (lk.kind === "reverse") for (const r of lk.rules) maxContext = Math.max(maxContext, 1 + r.lookahead.length);
  }
  for (const lk of lookups.GPOS) {
    if (lk.kind === "pair") maxContext = Math.max(maxContext, 2);
    if (lk.kind === "singlepos" && lk.values.size > 0) maxContext = Math.max(maxContext, 1);
    if (lk.kind === "chainpos") for (const r of lk.rules) maxContext = Math.max(maxContext, r.input.length + r.lookahead.length);
    if ((lk.kind === "markbase" || lk.kind === "markmark") && lk.bases.size > 0) maxContext = Math.max(maxContext, 2);
    if (lk.kind === "marklig" && lk.ligatures.size > 0) maxContext = Math.max(maxContext, 2);
    if (lk.kind === "cursive" && lk.attachments.size > 0) maxContext = Math.max(maxContext, 2);
  }

  // GDEF glyph classes as feaLib infers them without a GlyphClassDef: from the
  // attachment lookups in order, then every glyph of a mark class is a mark.
  const glyphClasses = new Map<number, number>();
  for (const lk of glyphClassesExplicit ? [] : lookups.GPOS) {
    if (lk.kind === "markbase") for (const g of lk.bases.keys()) glyphClasses.set(g, 1);
    if (lk.kind === "marklig") for (const g of lk.ligatures.keys()) glyphClasses.set(g, 2);
    if (lk.kind === "markmark") for (const g of lk.bases.keys()) glyphClasses.set(g, 3);
    if (lk.kind === "markbase" || lk.kind === "marklig" || lk.kind === "markmark") for (const g of lk.marks.keys()) glyphClasses.set(g, 3);
  }
  for (const mc of glyphClassesExplicit ? [] : markClasses.values()) {
    for (const name of mc.glyphs) {
      const id = glyphIds.get(name);
      if (id !== undefined) glyphClasses.set(id, 3);
    }
  }
  for (const [g, cls] of explicitClasses) glyphClasses.set(g, cls);

  /** The lookup with its filtering set taken out of the scope flag. */
  const encode = (lk: FeaLookup, base = 0): LayoutLookup => {
    const out = encodeLookup(lk, base);
    if (!(lk.flag & 0x10)) return { ...out, flag: lk.flag & 0xffff };
    return { ...out, flag: lk.flag & 0xffff, markFilteringSet: Math.floor(lk.flag / 0x10000) };
  };
  const encodeLookup = (lk: FeaLookup, base: number): LayoutLookup => {
    if (lk.kind === "chain") return { type: 6, flag: lk.flag, subtables: lk.rules.map((r) => encodeChainRule(r)) };
    if (lk.kind === "chainpos") return { type: 8, flag: lk.flag, subtables: lk.rules.map((r) => encodeChainRule(r, base)) };
    if (lk.kind === "singlepos") return { type: 1, flag: lk.flag, subtables: encodeSinglePos(lk) };
    if (lk.kind === "pair") return { type: 2, flag: lk.flag, subtables: encodePairs(lk) };
    if (lk.kind === "cursive") return { type: 3, flag: lk.flag, subtables: encodeCursive(lk) };
    if (lk.kind === "markbase") return { type: 4, flag: lk.flag, subtables: encodeMarkAttachment(lk.marks, lk.bases) };
    if (lk.kind === "marklig") return { type: 5, flag: lk.flag, subtables: encodeMarkLigature(lk) };
    if (lk.kind === "markmark") return { type: 6, flag: lk.flag, subtables: encodeMarkAttachment(lk.marks, lk.bases) };
    if (lk.kind === "alternate") return { type: 3, flag: lk.flag, subtables: encodeAlternate(lk) };
    if (lk.kind === "reverse") return { type: 8, flag: lk.flag, subtables: lk.rules.map(encodeReverseRule) };
    // As feaLib promotes them: single rules join ligatures or multiple substitutions.
    const rules = [...lk.rules.values()];
    if (rules.some((r) => r.input.length > 1)) return { type: 4, flag: lk.flag, subtables: encodeLigature(lk) };
    if (rules.some((r) => r.output.length !== 1)) return { type: 2, flag: lk.flag, subtables: encodeMultiple(lk) };
    return { type: 1, flag: lk.flag, subtables: encodeSingle(lk) };
  };

  return {
    gsub: lookups.GSUB.length > 0 ? encodeLayoutTable(lookups.GSUB.map((lk) => encode(lk)), featureMap.GSUB, 7) : null,
    gpos: {
      count: lookups.GPOS.length,
      encode: (base: number) => lookups.GPOS.map((lk) => encode(lk, base)),
      features: featureMap.GPOS,
    },
    languageSystems,
    unsupported,
    warnings,
    gsubLookups: lookups.GSUB.length,
    gposLookups: lookups.GPOS.length,
    maxContext,
    substitutions: lookups.GSUB.flatMap((lk) => {
      if (lk.kind === "subst") return [...lk.rules.values()].map((r) => ({ input: r.input, output: r.output }));
      if (lk.kind === "alternate") return [...lk.alternates].flatMap(([g, alts]) => alts.map((a) => ({ input: [g], output: [a] })));
      if (lk.kind === "reverse") return lk.rules.flatMap((r) => [...r.mapping].map(([a, b]) => ({ input: [a], output: [b] })));
      return [];
    }),
    needsGlyphClasses:
      glyphClasses.size > 0 || markFilterSets.length > 0 || [...lookups.GSUB, ...lookups.GPOS].some((lk) => (lk.flag & 0xff1e) !== 0),
    glyphClasses,
    glyphClassesExplicit,
    markAttachClasses: markAttach,
    markFilterSets,
  };
}

export interface GsubBuildResult {
  /** Encoded GSUB table, or null when no substitution was compiled. */
  gsub: Uint8Array | null;
  /** Statements that were not compiled, with their line numbers. */
  unsupported: string[];
  /** Non-fatal problems (unknown glyphs, conflicting substitutions). */
  warnings: string[];
  lookupCount: number;
  /** Longest input sequence of any compiled rule (for OS/2 usMaxContext). */
  maxContext: number;
}

/**
 * Compiles the substitution rules of `fea` into a GSUB table. Positioning
 * outside kern, mark, mkmk and dist is reported as unsupported here; use
 * compileFeaLayout() to get it as GPOS lookups.
 */
export function buildGsubFromFea(fea: string, glyphIds: Map<string, number>): GsubBuildResult {
  const layout = compileFeaLayout(fea, glyphIds);
  const unsupported = [...layout.unsupported];
  if (layout.gposLookups > 0) unsupported.push("positioning rules outside kern, mark, mkmk and dist (compiled by compileFeaLayout)");
  return {
    gsub: layout.gsub,
    unsupported,
    warnings: layout.warnings,
    lookupCount: layout.gsubLookups,
    maxContext: layout.maxContext,
  };
}

// ---------------------------------------------------------------------------
// Binary encoding

function encodeCoverage(glyphs: number[]): Uint8Array {
  const sorted = [...new Set(glyphs)].sort((a, b) => a - b);
  const ranges: [number, number][] = [];
  for (const g of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && g === last[1] + 1) last[1] = g;
    else ranges.push([g, g]);
  }
  if (ranges.length * 6 < sorted.length * 2) {
    const w = new BinaryWriter(4 + ranges.length * 6);
    w.uint16(2).uint16(u16(ranges.length, "Coverage range count"));
    let index = 0;
    for (const [s, e] of ranges) {
      w.uint16(s).uint16(e).uint16(index);
      index += e - s + 1;
    }
    return w.toUint8Array();
  }
  const w = new BinaryWriter(4 + sorted.length * 2);
  w.uint16(1).uint16(u16(sorted.length, "Coverage glyph count"));
  for (const g of sorted) w.uint16(g);
  return w.toUint8Array();
}

function anchorBytes(a: FeaAnchor | null): number {
  return a === null ? 0 : a.point === undefined ? 6 : 8;
}

/** Anchor format 1, or format 2 with a contour point. */
function encodeAnchor(a: FeaAnchor): Uint8Array {
  const w = new BinaryWriter(anchorBytes(a));
  w.uint16(a.point === undefined ? 1 : 2).int16(a.x).int16(a.y);
  if (a.point !== undefined) w.uint16(a.point);
  return w.toUint8Array();
}

/** Records with anchor offsets from the start of `headerSize` bytes of offsets; anchors follow. */
function anchorBlock(anchors: (FeaAnchor | null)[], headerSize: number): { offsets: number[]; data: Uint8Array } {
  const parts: Uint8Array[] = [];
  let next = headerSize;
  const offsets = anchors.map((a) => {
    if (a === null) return 0;
    const bytes = encodeAnchor(a);
    parts.push(bytes);
    const at = next;
    next += bytes.length;
    return u16(at, "anchor offset");
  });
  const data = new Uint8Array(next - headerSize);
  let k = 0;
  for (const part of parts) {
    data.set(part, k);
    k += part.length;
  }
  return { offsets, data };
}

/** Mark classes numbered as feaLib's buildMarkClasses_ numbers them: by first mark in glyph order. */
function markArrayOf(marks: MarkRecords): { coverage: Uint8Array; array: Uint8Array; classIds: Map<string, number>; gids: number[] } {
  const sorted = [...marks.entries()].sort((a, b) => a[0] - b[0]);
  const classIds = new Map<string, number>();
  for (const [, m] of sorted) if (!classIds.has(m.cls)) classIds.set(m.cls, classIds.size);
  const header = 2 + sorted.length * 4;
  const { offsets, data } = anchorBlock(sorted.map(([, m]) => m.anchor), header);
  const w = new BinaryWriter(header + data.length);
  w.uint16(u16(sorted.length, "MarkArray count"));
  sorted.forEach(([, m], k) => w.uint16(classIds.get(m.cls)!).uint16(offsets[k]));
  w.bytes(data);
  return { coverage: encodeCoverage(sorted.map(([g]) => g)), array: w.toUint8Array(), classIds, gids: sorted.map(([g]) => g) };
}

/**
 * MarkBasePos or MarkMarkPos format 1 (the layouts are the same). Every
 * subtable holds all the marks; bases are split so their anchors stay within
 * 16-bit offsets, and a base missing from one subtable is found in the next.
 */
function encodeMarkAttachment(marks: MarkRecords, bases: Map<number, Map<string, FeaAnchor | null>>): Uint8Array[] {
  if (marks.size === 0 || bases.size === 0) return [];
  const m = markArrayOf(marks);
  const classes = [...m.classIds.keys()];
  const rows = [...bases.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([gid, map]) => ({ gid, anchors: classes.map((c) => map.get(c) ?? null) }));
  const rowBytes = (row: { anchors: (FeaAnchor | null)[] }) => 2 + classes.length * 2 + row.anchors.reduce((n, a) => n + anchorBytes(a), 0);
  return splitBySize(rows, rowBytes, 12 + m.coverage.length + m.array.length + 6).map((group) => {
    const coverage = encodeCoverage(group.map((r) => r.gid));
    const header = 2 + group.length * classes.length * 2;
    const { offsets, data } = anchorBlock(group.flatMap((r) => r.anchors), header);
    const baseArray = new BinaryWriter(header + data.length);
    baseArray.uint16(group.length);
    for (const o of offsets) baseArray.uint16(o);
    baseArray.bytes(data);
    const markCoverageOffset = 12;
    const baseCoverageOffset = markCoverageOffset + m.coverage.length;
    const markArrayOffset = baseCoverageOffset + coverage.length;
    const baseArrayOffset = markArrayOffset + m.array.length;
    const w = new BinaryWriter(baseArrayOffset + baseArray.length);
    w.uint16(1).uint16(markCoverageOffset).uint16(u16(baseCoverageOffset, "base coverage offset"));
    w.uint16(classes.length).uint16(u16(markArrayOffset, "MarkArray offset")).uint16(u16(baseArrayOffset, "BaseArray offset"));
    w.bytes(m.coverage).bytes(coverage).bytes(m.array).bytes(baseArray.toUint8Array());
    return w.toUint8Array();
  });
}

/** MarkLigPos format 1: a LigatureAttach per ligature, with anchors per component and mark class. */
function encodeMarkLigature(lk: MarkLigLookup): Uint8Array[] {
  if (lk.marks.size === 0 || lk.ligatures.size === 0) return [];
  const m = markArrayOf(lk.marks);
  const classes = [...m.classIds.keys()];
  const attaches = [...lk.ligatures.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([gid, components]) => {
      const header = 2 + components.length * classes.length * 2;
      const { offsets, data } = anchorBlock(components.flatMap((map) => classes.map((c) => map.get(c) ?? null)), header);
      const w = new BinaryWriter(header + data.length);
      w.uint16(components.length);
      for (const o of offsets) w.uint16(o);
      w.bytes(data);
      return { gid, bytes: w.toUint8Array() };
    });
  return splitBySize(attaches, (a) => 4 + a.bytes.length, 12 + m.coverage.length + m.array.length + 6).map((group) => {
    const coverage = encodeCoverage(group.map((a) => a.gid));
    const header = 2 + group.length * 2;
    const ligArray = new BinaryWriter(header + group.reduce((n, a) => n + a.bytes.length, 0));
    ligArray.uint16(group.length);
    let next = header;
    for (const a of group) {
      ligArray.uint16(u16(next, "LigatureAttach offset"));
      next += a.bytes.length;
    }
    for (const a of group) ligArray.bytes(a.bytes);
    const markCoverageOffset = 12;
    const ligCoverageOffset = markCoverageOffset + m.coverage.length;
    const markArrayOffset = ligCoverageOffset + coverage.length;
    const ligArrayOffset = markArrayOffset + m.array.length;
    const w = new BinaryWriter(ligArrayOffset + ligArray.length);
    w.uint16(1).uint16(markCoverageOffset).uint16(u16(ligCoverageOffset, "ligature coverage offset"));
    w.uint16(classes.length).uint16(u16(markArrayOffset, "MarkArray offset")).uint16(u16(ligArrayOffset, "LigatureArray offset"));
    w.bytes(m.coverage).bytes(coverage).bytes(m.array).bytes(ligArray.toUint8Array());
    return w.toUint8Array();
  });
}

/** CursivePos format 1: an entry and exit anchor per glyph, offsets from the subtable. */
function encodeCursive(lk: CursiveLookup): Uint8Array[] {
  if (lk.attachments.size === 0) return [];
  const rows = [...lk.attachments.entries()].sort((a, b) => a[0] - b[0]);
  const cost = ([, [entry, exit]]: (typeof rows)[number]) => 6 + anchorBytes(entry) + anchorBytes(exit);
  return splitBySize(rows, cost, 6 + 4).map((group) => {
    const coverage = encodeCoverage(group.map(([g]) => g));
    const header = 6 + group.length * 4;
    const { offsets, data } = anchorBlock(group.flatMap(([, pair]) => pair), header + coverage.length);
    const w = new BinaryWriter(header + coverage.length + data.length);
    w.uint16(1).uint16(u16(header, "cursive coverage offset")).uint16(group.length);
    for (const o of offsets) w.uint16(o);
    w.bytes(coverage).bytes(data);
    return w.toUint8Array();
  });
}

/** ReverseChainSingleSubst format 1; backtrack coverages run from the nearest glyph back. */
function encodeReverseRule(rule: ReverseLookup["rules"][number]): Uint8Array {
  const keys = [...rule.mapping.keys()].sort((a, b) => a - b);
  const coverages = [keys, ...[...rule.backtrack].reverse(), ...rule.lookahead].map(encodeCoverage);
  const header = 6 + rule.backtrack.length * 2 + 2 + rule.lookahead.length * 2 + 2 + keys.length * 2;
  const w = new BinaryWriter(header + coverages.reduce((n, c) => n + c.length, 0));
  const offsets: number[] = [];
  let next = header;
  for (const c of coverages) {
    offsets.push(u16(next, "reverse chaining coverage offset"));
    next += c.length;
  }
  w.uint16(1).uint16(offsets[0]);
  w.uint16(rule.backtrack.length);
  for (let i = 0; i < rule.backtrack.length; i++) w.uint16(offsets[1 + i]);
  w.uint16(rule.lookahead.length);
  for (let i = 0; i < rule.lookahead.length; i++) w.uint16(offsets[1 + rule.backtrack.length + i]);
  w.uint16(keys.length);
  for (const k of keys) w.uint16(rule.mapping.get(k)!);
  for (const c of coverages) w.bytes(c);
  return w.toUint8Array();
}

function encodeSinglePairs(pairs: [number, number][]): Uint8Array {
  const coverage = encodeCoverage(pairs.map((p) => p[0]));
  const delta = pairs.length > 0 ? (pairs[0][1] - pairs[0][0]) & 0xffff : 0;
  const uniform = pairs.every(([a, b]) => ((b - a) & 0xffff) === delta);
  if (uniform) {
    const w = new BinaryWriter(6 + coverage.length);
    w.uint16(1).uint16(6).uint16(delta);
    w.bytes(coverage);
    return w.toUint8Array();
  }
  const headerSize = 6 + pairs.length * 2;
  const w = new BinaryWriter(headerSize + coverage.length);
  w.uint16(2).uint16(u16(headerSize, "SingleSubst coverage offset")).uint16(pairs.length);
  for (const [, b] of pairs) w.uint16(b);
  w.bytes(coverage);
  return w.toUint8Array();
}

/** Single substitution subtables, split so that every offset fits 16 bits. */
function encodeSingle(lk: SubstLookup): Uint8Array[] {
  const pairs = [...lk.rules.values()].map((r) => [r.input[0], r.output[0]] as [number, number]).sort((a, b) => a[0] - b[0]);
  // Per glyph at most a substitute and a coverage entry.
  return splitBySize(pairs, () => 4, 10).map(encodeSinglePairs);
}

function encodeLigatureSets(firsts: number[], sets: Map<number, { rest: number[]; lig: number }[]>): Uint8Array {
  const setTables = firsts.map((first) => {
    // Longer ligatures first, so that "f f i" wins over "f f".
    const ligs = (sets.get(first) ?? []).slice().sort((a, b) => b.rest.length - a.rest.length);
    const ligTables = ligs.map((l) => {
      const w = new BinaryWriter(4 + l.rest.length * 2);
      w.uint16(l.lig).uint16(u16(l.rest.length + 1, "ligature component count"));
      for (const g of l.rest) w.uint16(g);
      return w.toUint8Array();
    });
    let off = 2 + ligTables.length * 2;
    const w = new BinaryWriter(off + ligTables.reduce((s, t) => s + t.length, 0));
    w.uint16(u16(ligTables.length, "LigatureSet count"));
    for (const t of ligTables) {
      w.uint16(u16(off, "Ligature offset"));
      off += t.length;
    }
    for (const t of ligTables) w.bytes(t);
    return w.toUint8Array();
  });
  const coverage = encodeCoverage(firsts);
  const headerSize = 6 + setTables.length * 2;
  let off = headerSize + coverage.length;
  const w = new BinaryWriter(off + setTables.reduce((s, t) => s + t.length, 0));
  w.uint16(1).uint16(headerSize).uint16(setTables.length);
  for (const t of setTables) {
    w.uint16(u16(off, "LigatureSet offset"));
    off += t.length;
  }
  w.bytes(coverage);
  for (const t of setTables) w.bytes(t);
  return w.toUint8Array();
}

/** Ligature substitution subtables, split by first glyph so that every offset fits 16 bits. */
function encodeLigature(lk: SubstLookup): Uint8Array[] {
  const sets = new Map<number, { rest: number[]; lig: number }[]>();
  for (const r of lk.rules.values()) {
    const set = sets.get(r.input[0]) ?? [];
    set.push({ rest: r.input.slice(1), lig: r.output[0] });
    sets.set(r.input[0], set);
  }
  const firsts = [...sets.keys()].sort((a, b) => a - b);
  // Per first glyph: an offset, a coverage entry and its LigatureSet.
  const setSize = (first: number) => 2 + sets.get(first)!.reduce((n, l) => n + 6 + l.rest.length * 2, 0);
  return splitBySize(firsts, (first) => 4 + setSize(first), 10).map((group) => encodeLigatureSets(group, sets));
}

/** One glyph to a sequence (MultipleSubst) or to a choice (AlternateSubst), format 1, split to fit 16-bit offsets. */
function encodeSequences(entries: [number, number[]][]): Uint8Array[] {
  const sorted = entries.slice().sort((a, b) => a[0] - b[0]);
  // Per glyph: an offset, a coverage entry and its sequence.
  return splitBySize(sorted, ([, seq]) => 6 + seq.length * 2, 10).map((group) => {
    const tables = group.map(([, seq]) => {
      const w = new BinaryWriter(2 + seq.length * 2);
      w.uint16(u16(seq.length, "sequence glyph count"));
      for (const g of seq) w.uint16(g);
      return w.toUint8Array();
    });
    const coverage = encodeCoverage(group.map(([g]) => g));
    const headerSize = 6 + group.length * 2;
    let off = headerSize + coverage.length;
    const w = new BinaryWriter(off + tables.reduce((n, t) => n + t.length, 0));
    w.uint16(1).uint16(headerSize).uint16(group.length);
    for (const t of tables) {
      w.uint16(u16(off, "sequence offset"));
      off += t.length;
    }
    w.bytes(coverage);
    for (const t of tables) w.bytes(t);
    return w.toUint8Array();
  });
}

function encodeMultiple(lk: SubstLookup): Uint8Array[] {
  return encodeSequences([...lk.rules.values()].map((r) => [r.input[0], r.output]));
}

function encodeAlternate(lk: AlternateLookup): Uint8Array[] {
  return encodeSequences([...lk.alternates.entries()]);
}

/** SinglePos format 2 (a value record per glyph), split to fit 16-bit offsets. */
function encodeSinglePos(lk: SinglePosLookup): Uint8Array[] {
  const entries = [...lk.values.entries()].sort((a, b) => a[0] - b[0]);
  let format = 0;
  for (const [, v] of entries) v.forEach((x, k) => (format |= x !== 0 ? 1 << k : 0));
  const fields = [0, 1, 2, 3].filter((k) => format & (1 << k));
  const size = fields.length * 2;
  return splitBySize(entries, () => 2 + size, 8).map((group) => {
    const coverage = encodeCoverage(group.map(([g]) => g));
    const headerSize = 8 + group.length * size;
    const w = new BinaryWriter(headerSize + coverage.length);
    w.uint16(2).uint16(u16(headerSize, "SinglePos coverage offset")).uint16(format).uint16(group.length);
    for (const [, v] of group) for (const k of fields) w.int16(v[k]);
    w.bytes(coverage);
    return w.toUint8Array();
  });
}

/** Chaining contextual substitution, format 3: one coverage per position. */
function encodeChainRule(rule: ChainRule, base = 0): Uint8Array {
  const positions = [...[...rule.backtrack].reverse(), ...rule.input, ...rule.lookahead];
  const coverages: Uint8Array[] = [];
  const keys = new Map<string, number>();
  const covIndex = positions.map((set) => {
    const key = [...new Set(set)].sort((a, b) => a - b).join(",");
    let i = keys.get(key);
    if (i === undefined) {
      i = coverages.length;
      coverages.push(encodeCoverage(set));
      keys.set(key, i);
    }
    return i;
  });
  const headerSize = 10 + positions.length * 2 + rule.lookups.length * 4;
  const offsets: number[] = [];
  let off = headerSize;
  for (const c of coverages) {
    offsets.push(off);
    off += c.length;
  }
  const w = new BinaryWriter(off);
  const nb = rule.backtrack.length;
  const ni = rule.input.length;
  w.uint16(3).uint16(u16(nb, "backtrack glyph count"));
  for (let k = 0; k < nb; k++) w.uint16(u16(offsets[covIndex[k]], "ChainContext coverage offset"));
  w.uint16(u16(ni, "input glyph count"));
  for (let k = nb; k < nb + ni; k++) w.uint16(u16(offsets[covIndex[k]], "ChainContext coverage offset"));
  w.uint16(u16(rule.lookahead.length, "lookahead glyph count"));
  for (let k = nb + ni; k < positions.length; k++) w.uint16(u16(offsets[covIndex[k]], "ChainContext coverage offset"));
  w.uint16(u16(rule.lookups.length, "SequenceLookup count"));
  for (const l of rule.lookups) w.uint16(l.at).uint16(u16(base + l.lookup, "lookup index"));
  for (const c of coverages) w.bytes(c);
  return w.toUint8Array();
}

/**
 * PairPos subtables: glyph pairs (format 1) first, then class pairs (format 2)
 * as fontTools feaLib 4.69 builds them. Class rules are batched until a class
 * would overlap a different class of the batch. Batches whose first glyphs
 * overlap are merged into one subtable over refined classes, in which each
 * glyph pair takes the value of the first rule that covers it, so that no
 * rule is hidden by an earlier batch's empty cells.
 */
const valueBytes = (format: number) => (((format & 1) + ((format >> 1) & 1) + ((format >> 2) & 1) + ((format >> 3) & 1)) * 2);

function writeValue(w: BinaryWriter, format: number, value: PairValue): void {
  for (let i = 0; i < 4; i++) if (format & (1 << i)) w.int16(value ? value.v[i] : 0);
}

/**
 * PairPos format 1 subtables, one run per pair of value formats (as feaLib's
 * buildPairPosGlyphs groups them), each split to keep offsets within 16 bits.
 */
function encodeGlyphPairs(pairs: PairLookup["glyphPairs"]): Uint8Array[] {
  const byFormats = new Map<string, { f1: number; f2: number; byFirst: Map<number, { second: number; v1: PairValue; v2: PairValue }[]> }>();
  for (const p of pairs.values()) {
    const f1 = p.v1?.format ?? 0;
    const f2 = p.v2?.format ?? 0;
    const key = `${f1},${f2}`;
    let group = byFormats.get(key);
    if (!group) {
      group = { f1, f2, byFirst: new Map() };
      byFormats.set(key, group);
    }
    const list = group.byFirst.get(p.first) ?? [];
    list.push({ second: p.second, v1: p.v1, v2: p.v2 });
    group.byFirst.set(p.first, list);
  }
  const out: Uint8Array[] = [];
  const groups = [...byFormats.values()].sort((a, b) => a.f1 - b.f1 || a.f2 - b.f2);
  for (const { f1, f2, byFirst } of groups) {
    const record = 2 + valueBytes(f1) + valueBytes(f2);
    const sets = [...byFirst.keys()]
      .sort((a, b) => a - b)
      .map((first) => {
        const list = byFirst.get(first)!.slice().sort((a, b) => a.second - b.second);
        const w = new BinaryWriter(2 + list.length * record);
        w.uint16(u16(list.length, "PairSet pair count"));
        for (const item of list) {
          w.uint16(item.second);
          writeValue(w, f1, item.v1);
          writeValue(w, f2, item.v2);
        }
        return { first, data: w.toUint8Array() };
      });
    for (const group of splitBySize(sets, (set) => 4 + set.data.length, 14)) {
      const coverage = encodeCoverage(group.map((set) => set.first));
      const headerSize = 10 + group.length * 2;
      let next = headerSize + coverage.length;
      const w = new BinaryWriter(next + group.reduce((n, set) => n + set.data.length, 0));
      w.uint16(1).uint16(headerSize).uint16(f1).uint16(f2).uint16(group.length);
      for (const set of group) {
        w.uint16(u16(next, "PairSet offset"));
        next += set.data.length;
      }
      w.bytes(coverage);
      for (const set of group) w.bytes(set.data);
      out.push(w.toUint8Array());
    }
  }
  return out;
}

/**
 * PairPos format 2 for one group of class rules. Value formats are the union
 * of the rules' formats. Large matrices are split by rows of the first class
 * definition, each subtable covering some left classes against every right
 * class.
 */
function encodeClassPairs(
  class1: Map<number, number>,
  class2: Map<number, number>,
  class2Count: number,
  cells: Map<string, { v1: PairValue; v2: PairValue }>,
  f1: number,
  f2: number
): Uint8Array[] {
  const glyphsByClass1 = new Map<number, number[]>();
  for (const [gid, cls] of class1) glyphsByClass1.set(cls, [...(glyphsByClass1.get(cls) ?? []), gid]);
  const rows = [...glyphsByClass1.keys()].sort((a, b) => a - b);
  const classDef2 = encodeClassDef(class2);
  const rowBytes = class2Count * (valueBytes(f1) + valueBytes(f2));
  return splitBySize(rows, (row) => rowBytes + glyphsByClass1.get(row)!.length * 8, 16 + 8 + rowBytes).map((group) => {
    const local = new Map<number, number>();
    group.forEach((row, i) => {
      for (const gid of glyphsByClass1.get(row)!) local.set(gid, i + 1);
    });
    const coverage = encodeCoverage([...local.keys()]);
    const classDef1 = encodeClassDef(local);
    const class1Count = group.length + 1;
    const coverageOffset = 16 + class1Count * rowBytes;
    const classDef1Offset = coverageOffset + coverage.length;
    const classDef2Offset = classDef1Offset + classDef1.length;
    const w = new BinaryWriter(classDef2Offset + classDef2.length);
    w.uint16(2).uint16(u16(coverageOffset, "PairPos coverage offset")).uint16(f1).uint16(f2);
    w.uint16(u16(classDef1Offset, "PairPos ClassDef1 offset")).uint16(u16(classDef2Offset, "PairPos ClassDef2 offset"));
    w.uint16(u16(class1Count, "class1Count")).uint16(u16(class2Count, "class2Count"));
    for (const row of [0, ...group]) {
      for (let c2 = 0; c2 < class2Count; c2++) {
        const cell = row === 0 ? undefined : cells.get(`${row},${c2}`);
        writeValue(w, f1, cell?.v1 ?? null);
        writeValue(w, f2, cell?.v2 ?? null);
      }
    }
    w.bytes(coverage).bytes(classDef1).bytes(classDef2);
    return w.toUint8Array();
  });
}

/** ClassDef format 2 (ranges of glyphs with the same class); class 0 is left out. */
function encodeClassDef(classes: Map<number, number>): Uint8Array {
  const sorted = [...classes].filter(([, c]) => c > 0).sort((a, b) => a[0] - b[0]);
  const ranges: [number, number, number][] = [];
  for (const [gid, cls] of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && gid === last[1] + 1 && cls === last[2]) last[1] = gid;
    else ranges.push([gid, gid, cls]);
  }
  const w = new BinaryWriter(4 + ranges.length * 6);
  w.uint16(2).uint16(u16(ranges.length, "ClassDef range count"));
  for (const [start, end, cls] of ranges) w.uint16(start).uint16(end).uint16(cls);
  return w.toUint8Array();
}

function encodePairs(lk: PairLookup): Uint8Array[] {
  const subtables: Uint8Array[] = [...encodeGlyphPairs(lk.glyphPairs)];

  type Rule = { left: number[]; right: number[]; v1: PairValue; v2: PairValue };
  interface Batch {
    leftClasses: Set<string>;
    rightClasses: Set<string>;
    leftGlyphs: Set<number>;
    rightGlyphs: Set<number>;
    rules: Map<string, Rule>; // "left|right" -> rule; a repeated pair replaces the value in place
  }
  const canAdd = (classes: Set<string>, glyphs: Set<number>, set: number[]) =>
    classes.has(set.join(",")) || set.every((g) => !glyphs.has(g));
  const batches: Batch[] = [];
  let cur: Batch | null = null;
  for (const pair of lk.classPairs) {
    if (!cur || !canAdd(cur.leftClasses, cur.leftGlyphs, pair.left) || !canAdd(cur.rightClasses, cur.rightGlyphs, pair.right)) {
      cur = { leftClasses: new Set(), rightClasses: new Set(), leftGlyphs: new Set(), rightGlyphs: new Set(), rules: new Map() };
      batches.push(cur);
    }
    cur.leftClasses.add(pair.left.join(","));
    cur.rightClasses.add(pair.right.join(","));
    for (const g of pair.left) cur.leftGlyphs.add(g);
    for (const g of pair.right) cur.rightGlyphs.add(g);
    const key = `${pair.left.join(",")}|${pair.right.join(",")}`;
    const prev = cur.rules.get(key);
    if (prev) {
      prev.v1 = pair.v1;
      prev.v2 = pair.v2;
    } else cur.rules.set(key, { ...pair });
  }

  // Batches connected by shared first glyphs (union-find, smallest index as root).
  const parent = batches.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const owner = new Map<number, number>();
  batches.forEach((b, i) => {
    for (const g of b.leftGlyphs) {
      const other = owner.get(g) ?? i;
      owner.set(g, other);
      const r1 = find(i);
      const r2 = find(other);
      if (r1 !== r2) parent[Math.max(r1, r2)] = Math.min(r1, r2);
    }
  });
  const groups = new Map<number, Batch[]>();
  batches.forEach((b, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), b]);
  });

  /** Partition of the glyphs in `sets`: glyphs that belong to the same sets share a class. */
  const classify = (sets: number[][]): Map<number, number> => {
    const signature = new Map<number, number[]>();
    sets.forEach((set, k) => {
      for (const g of set) signature.set(g, [...(signature.get(g) ?? []), k]);
    });
    const classOf = new Map<string, number>();
    const map = new Map<number, number>();
    for (const g of [...signature.keys()].sort((a, b) => a - b)) {
      const key = signature.get(g)!.join(",");
      let c = classOf.get(key);
      if (c === undefined) {
        c = classOf.size + 1;
        classOf.set(key, c);
      }
      map.set(g, c);
    }
    return map;
  };

  /** One class subtable from rules whose left and right sets are classes (buildPairPosClassesSubtable). */
  const classSubtable = (rules: Rule[], format2?: number): Uint8Array[] => {
    const class1 = classify(rules.map((r) => r.left));
    const class2 = classify(rules.map((r) => r.right));
    const class2Count = new Set(class2.values()).size + 1;
    const cells = new Map<string, { v1: PairValue; v2: PairValue }>();
    let f1 = 0;
    let f2 = 0;
    for (const r of rules) {
      f1 |= r.v1?.format ?? 0;
      f2 |= r.v2?.format ?? 0;
      for (const c1 of new Set(r.left.map((g) => class1.get(g)!))) {
        for (const c2 of new Set(r.right.map((g) => class2.get(g)!))) {
          const key = `${c1},${c2}`;
          if (!cells.has(key)) cells.set(key, { v1: r.v1, v2: r.v2 }); // the first rule that covers a pair wins
        }
      }
    }
    if (class1.size === 0 || class2Count <= 1) return [];
    return encodeClassPairs(class1, class2, class2Count, cells, f1, format2 ?? f2);
  };
  const membersOf = (classes: Map<number, number>): Map<number, number[]> => {
    const out = new Map<number, number[]>();
    for (const [g, c] of [...classes].sort((x, y) => x[0] - y[0])) out.set(c, [...(out.get(c) ?? []), g]);
    return out;
  };

  for (const group of groups.values()) {
    if (group.length === 1) {
      subtables.push(...classSubtable([...group[0].rules.values()]));
      continue;
    }
    // feaLib's buildOverlappingSubtables_: batches whose first glyphs overlap are
    // repartitioned into refined classes; the first rule for a class pair wins,
    // and each first glyph keeps the second value format of the first batch it
    // was in, since a second format other than 0 consumes the second glyph.
    const rules = group.flatMap((b) => [...b.rules.values()]);
    const class1 = classify(rules.map((r) => r.left));
    const class2 = classify(rules.map((r) => r.right));
    const members1 = membersOf(class1);
    const members2 = membersOf(class2);
    const cells = new Map<string, { c1: number; c2: number; v1: PairValue; v2: PairValue }>();
    for (const r of rules) {
      for (const c1 of new Set(r.left.map((g) => class1.get(g)!))) {
        for (const c2 of new Set(r.right.map((g) => class2.get(g)!))) {
          const key = `${c1},${c2}`;
          if (!cells.has(key)) cells.set(key, { c1, c2, v1: r.v1, v2: r.v2 });
        }
      }
    }
    const formats2 = new Map<number, number>();
    for (const b of group) {
      let vf2 = 0;
      for (const r of b.rules.values()) vf2 |= r.v2?.format ?? 0;
      for (const r of b.rules.values()) for (const g of r.left) if (!formats2.has(g)) formats2.set(g, vf2);
    }
    const exceptions: PairLookup["glyphPairs"] = new Map();
    const oneSided: Rule[] = [];
    const twoSided: Rule[] = [];
    let twoSidedFormat = 0;
    for (const { c1, c2, v1, v2 } of cells.values()) {
      const gc1 = members1.get(c1)!;
      const gc2 = members2.get(c2)!;
      const vf2 = formats2.get(gc1[0]) ?? 0;
      if (vf2) {
        twoSided.push({ left: gc1, right: gc2, v1, v2 });
        twoSidedFormat |= vf2;
      } else {
        oneSided.push({ left: gc1, right: gc2, v1, v2: null });
        if (v2) for (const a of gc1) for (const b of gc2) exceptions.set(`${a},${b}`, { first: a, second: b, v1, v2 });
      }
    }
    subtables.push(...encodeGlyphPairs(exceptions));
    if (oneSided.length > 0) subtables.push(...classSubtable(oneSided, 0));
    if (twoSided.length > 0) {
      for (const r of twoSided) twoSidedFormat |= r.v2?.format ?? 0;
      subtables.push(...classSubtable(twoSided, twoSidedFormat));
    }
  }
  return subtables;
}
