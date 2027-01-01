/**
 * Built-in compiler for OpenType feature syntax (FEA): the subset that
 * @ductus/font-engine generateFeatures() emits and that hand-written features
 * commonly use.
 *
 * GSUB: languagesystem, glyph classes (ranges such as `[a-z]` and CIDs
 * included, as feaLib spells them out), feature blocks with script / language
 * (include_dflt, exclude_dflt, required), named lookup blocks and `lookup NAME;`
 * references, lookupflag (RightToLeft, IgnoreBaseGlyphs, IgnoreLigatures,
 * IgnoreMarks, MarkAttachmentType, UseMarkFilteringSet), `table GDEF` with
 * GlyphClassDef and Attach, single substitution (`sub a by b;`, `sub [a b] by [c d];`),
 * ligature substitution (`sub f i by fi;`, classes allowed in components),
 * multiple substitution and deletion (`sub a by b c;`, `sub [a b] by [c d] x;`,
 * `sub [a b] by NULL;`), alternate substitution (`sub a from [b c];`,
 * `sub [a b] from [c d];`, contextual alternates), aalt from the features it
 * names (`feature aalt { feature salt; sub a by b; } aalt;`), reverse
 * chaining single substitution (`rsub a b' c by d;`), chaining contextual
 * substitution with marked input (`sub a b' c by d;`, `sub x a' y by b c;`,
 * `sub a' lookup L b' lookup M;`) and `ignore sub`.
 *
 * GPOS: single positioning with full value records (`pos a 20;`,
 * `pos [a b] <0 50 0 0>;`), pair positioning with values for either glyph
 * (`pos a b -40;`, `pos @A [b c] -40;`, `enum pos @A b -40;`,
 * `pos a <0 0 -40 0> b <NULL>;`, `pos a <-20 0 -20 0> b <10 0 0 0>;`),
 * chaining contextual positioning with values after marked glyphs
 * (`pos a b' 30 c;`), lookup calls (`pos a' lookup L b;`) or `ignore pos`, and
 * cursive, mark-to-base, mark-to-ligature and
 * mark-to-mark attachment from `markClass` and `anchorDef` definitions
 * (`pos cursive a <anchor 0 0> <anchor 500 0>;`, `pos base a <anchor 250 500>
 * mark @TOP;`, `pos ligature f_i <anchor 100 700> mark @TOP ligComponent
 * <anchor NULL>;`, `pos mark acute <anchor 0 800> mark @TOP;`, anchors in
 * formats 1 and 2), returned as lookups for the caller to combine with the
 * positioning it builds from project data, with the GDEF glyph classes the
 * source implies. Positioning in the features that data covers (kern, mark,
 * mkmk and dist by default) is skipped.
 *
 * Everything else (GDEF statements other than GlyphClassDef and Attach,
 * anchors and value records with device tables, named value records,
 * contextual pair positioning, table blocks, include) is reported in
 * `unsupported` and not compiled, so callers can fall back to a full FEA
 * compiler when they need exact parity.
 *
 * Lookup and language-system semantics follow fontTools feaLib: rules before
 * the first `script` statement apply to every declared language system;
 * `script` selects its default language and resets the lookup flag;
 * `language` starts from the script's default lookups so far, or from none
 * with `exclude_dflt`; consecutive rules share a lookup while their type and
 * flag stay the same, and a new lookup starts after `script`, `language` or a
 * `lookup` reference. A named lookup holds rules of one type and flag only.
 */
import type { DesignAxis } from "@ductus/shared";
import { mapValue, normalizeValue, quantize, type RegionDelta } from "../variable/model.js";
import type { AxisRange } from "../otl/feature-variations.js";
import type { LookupIndex } from "../otl/chain.js";
import { encodeLayoutTable } from "../otl/features.js";
import { emptyTableOverrides, parseTableBlock, SUPPORTED_TABLE_BLOCKS, type FeaTableOverrides } from "./tables.js";
import type { LayoutLookup } from "../otl/layout.js";
import { overlayConditionalFeatures } from "../otl/overlay-variations.js";
import { BlockCompiler } from "./blocks.js";
import { LookupBuilder, tag4, type LangSysKey, type Registrations } from "./builder.js";
import type { FeaContext } from "./context.js";
import { Diagnostics, type FeaDiagnostic, type Outcome } from "./diagnostics.js";
import { encodeLookup } from "./encode.js";
import { attachDef, glyphClassDef, inferGlyphClasses, type AttachPoints, type GlyphClasses } from "./gdef.js";
import { GlyphScope } from "./glyphs.js";
import { contextLength, GDEF_FLAG_BITS, substitutionsOf, type Substitution } from "./lookups.js";
import { parseFea, type Statement } from "./statements.js";

export { glyphRange } from "./ranges.js";
export { CODE_PAGE_BITS, namesOfCode, parseFeaTables, type FeaTableOverrides } from "./tables.js";
export type { FeaDiagnostic } from "./diagnostics.js";

/** Features whose positioning compileTTF builds from the project's kerning and anchors. */
const POSITIONING_FROM_DATA = ["kern", "mark", "mkmk", "dist"];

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
  /**
   * The axes of a variable font, in their order, for `variation` blocks. In a
   * font without axes those say nothing and are left out.
   */
  axes?: readonly LayoutAxis[] | undefined;
  /** Leave `line N:` prefixes out of diagnostics. */
  omitLineNumbers?: boolean | undefined;
  /** Optional callback to register FEA variable scalar deltas into a shared ItemVariationStore. */
  addScalarDeltas?: ((deltas: RegionDelta[]) => number) | undefined;
}

export interface LayoutAxis {
  tag: string;
  min: number;
  max: number;
  /** From a value of the axis to the scale from -1 to 1. */
  normalize(value: number): number;
}

/** The axes of a project, for feature code that is about them. */
export const layoutAxes = (axes: readonly DesignAxis[]): LayoutAxis[] =>
  axes.map(({ tag, min, max, default: initial, map }) => ({ tag, min, max, normalize: (value) => quantize(mapValue(map, normalizeValue(value, min, initial, max))) }));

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
    encode(indexOf: LookupIndex): LayoutLookup[];
    /** Feature tag -> language system -> indices into the lookups. */
    features: Map<string, Registrations>;
  };
  /** Language systems declared by the source (DFLT/dflt when none). */
  languageSystems: LangSysKey[];
  /** Statements that were not compiled, with their line numbers. */
  unsupported: string[];
  /** Non-fatal problems (unknown glyphs, conflicting rules). */
  warnings: string[];
  /** Structured diagnostics with line numbers and severity for live editors. */
  diagnostics: FeaDiagnostic[];
  gsubLookups: number;
  gposLookups: number;
  /** Longest context of any compiled rule (for OS/2 usMaxContext). */
  maxContext: number;
  /**
   * Every substitution the GSUB lookups can make, context left aside (input
   * glyph IDs to output glyph IDs; one entry per alternate), for closures.
   */
  substitutions: Substitution[];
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
  /** GDEF AttachList: glyph ID -> sorted contour attachment point indices. */
  attachList: Map<number, number[]>;
  /** Language system -> required feature tag for GSUB. */
  requiredGsub: Map<LangSysKey, string>;
  /** Language system -> required feature tag for GPOS. */
  requiredGpos: Map<LangSysKey, string>;
  /** GDEF MarkAttachClassDef from `lookupflag MarkAttachmentType`. */
  markAttachClasses: Map<number, number>;
  /** GDEF MarkGlyphSets from `lookupflag UseMarkFilteringSet`, in index order. */
  markFilterSets: number[][];
  /** Overrides parsed from `table` blocks and `feature size`. */
  tableOverrides: FeaTableOverrides;
}

/**
 * Compiles the layout rules of `fea` for a font whose glyph IDs are given by
 * `glyphIds`: GSUB in full, and GPOS lookups for the caller to combine with
 * the positioning it builds itself.
 */
export function compileFeaLayout(fea: string, glyphIds: ReadonlyMap<string, number>, options: FeaLayoutOptions = {}): FeaLayout {
  const statements = parseFea(fea);
  const diagnostics = new Diagnostics(options.omitLineNumbers);
  const glyphs = new GlyphScope(glyphIds, options.omitGlyphs ?? [], diagnostics, options.axes, options.addScalarDeltas);
  const builder = new LookupBuilder();
  const positioningFromData = new Set([...(options.positioningFromData ?? POSITIONING_FROM_DATA)].map(tag4));
  const ctx: FeaContext = { glyphs, builder, diagnostics, positioningFromData, axes: options.axes, addScalarDeltas: options.addScalarDeltas };

  // Language systems, classes and anchors first, as FEA requires them, with
  // the mark classes that blocks define.
  const languageSystems: LangSysKey[] = [];
  for (const statement of statements) {
    if (!statement.block) diagnostics.record(statement, definition(ctx, languageSystems, statement));
  }
  if (languageSystems.length === 0) languageSystems.push("DFLT/dflt");

  const blocks = new BlockCompiler(ctx, languageSystems);
  const declaredClasses: GlyphClasses = new Map();
  const attachList: AttachPoints = new Map();
  let glyphClassesExplicit = false;
  const conditionSets = new Map<string, AxisRange[]>();
  const tableOverrides = emptyTableOverrides();
  for (const statement of statements) {
    if (!statement.block) continue;
    const t = statement.tokens;
    if (t[0]?.text === "lookup") {
      diagnostics.record(statement, blocks.lookupBlock(null, statement));
    } else if (t[0]?.text === "feature") {
      diagnostics.record(statement, t[1]?.text === "size" ? "unsupported" : blocks.featureBlock(statement));
    } else if (t[0]?.text === "table" && t.length === 2 && t[1].text === "GDEF" && statement.trailer?.[0]?.text === "GDEF") {
      for (const inner of statement.block) {
        if (inner.tokens[0]?.text === "Attach") {
          diagnostics.record(inner, attachDef(glyphs, inner, attachList));
        } else {
          const outcome = glyphClassDef(glyphs, inner, declaredClasses);
          diagnostics.record(inner, outcome);
          if (outcome === "done") glyphClassesExplicit = true;
        }
      }
    } else if (t[0]?.text === "table" && t.length === 2 && SUPPORTED_TABLE_BLOCKS.has(t[1].text) && statement.trailer?.[0]?.text === t[1].text) {
      diagnostics.record(statement, parseTableBlock(statement, tableOverrides, diagnostics));
    } else if (t[0]?.text === "conditionset") {
      const ranges = conditionSet(statement, options.axes ?? []);
      if (ranges) conditionSets.set(t[1].text, ranges);
      diagnostics.record(statement, ranges ? "done" : "unsupported");
    } else if (t[0]?.text === "variation") {
      if (!options.axes || options.axes.length === 0) {
        diagnostics.warn(statement, "ignored because the font has no axes", "GSUB");
      } else {
        diagnostics.record(statement, blocks.variationBlock(statement, new Set(conditionSets.keys())));
      }
    } else {
      diagnostics.record(statement, "unsupported");
    }
  }
  blocks.finish();

  const rawConditional = [...conditionSets].flatMap(([name, ranges]) => {
    const features = builder.conditional.get(name);
    return features ? [{ ranges, features }] : [];
  });
  const { GSUB, GPOS } = builder.lookups;
  /** The letters that some lookups replace one by one, or null where they do anything else. */
  const replaced = (indices: readonly number[] = []) => {
    const letters = new Set<string>();
    for (const index of indices) {
      const lookup = GSUB[index];
      if (lookup.kind !== "subst" || lookup.flags.bits !== 0 || [...lookup.rules.values()].some(({ input }) => input.length !== 1)) return null;
      for (const letter of lookup.rules.keys()) letters.add(letter);
    }
    return letters;
  };
  const conditional = overlayConditionalFeatures(rawConditional, (first, later) =>
    [...later.features].every(([tag, systems]) =>
      [...systems].every(([system, indices]) => {
        const [own, other] = [replaced(first.features.get(tag)?.get(system)), replaced(indices)];
        return own !== null && other !== null && [...other].every((letter) => own.has(letter));
      })
    )
  );
  const all = [...GSUB, ...GPOS];
  const { attachClasses: markAttachClasses, filterSets: markFilterSets } = blocks.markSets;
  const glyphClasses = glyphClassesExplicit ? declaredClasses : inferGlyphClasses(GPOS, glyphs.markGlyphIds());
  return {
    gsub: GSUB.length > 0 ? encodeLayoutTable(GSUB.map((lookup) => encodeLookup(lookup)), builder.features.GSUB, "GSUB", conditional, builder.required.GSUB) : null,
    gpos: {
      count: GPOS.length,
      encode: (indexOf) => GPOS.map((lookup) => encodeLookup(lookup, indexOf)),
      features: builder.features.GPOS,
    },
    languageSystems,
    unsupported: diagnostics.unsupported,
    warnings: diagnostics.warnings,
    diagnostics: diagnostics.entries,
    gsubLookups: GSUB.length,
    gposLookups: GPOS.length,
    maxContext: Math.max(0, ...all.map(contextLength)),
    substitutions: GSUB.flatMap(substitutionsOf),
    needsGlyphClasses: glyphClasses.size > 0 || attachList.size > 0 || markFilterSets.length > 0 || all.some(({ flags }) => (flags.bits & GDEF_FLAG_BITS) !== 0),
    glyphClasses,
    glyphClassesExplicit,
    attachList,
    requiredGsub: builder.required.GSUB,
    requiredGpos: builder.required.GPOS,
    markAttachClasses,
    markFilterSets,
    tableOverrides,
  };
}

/** `conditionset NAME { wght 600 900; } NAME;`; null when it is not one of these axes. Without axes nothing holds. */
function conditionSet({ tokens, block, trailer }: Statement, axes: readonly LayoutAxis[]): AxisRange[] | null {
  if (tokens.length !== 2 || trailer?.[0]?.text !== tokens[1].text) return null;
  if (axes.length === 0) return [];
  const ranges: AxisRange[] = [];
  const seen = new Set<number>();
  for (const { tokens: t } of block ?? []) {
    const axis = axes.findIndex(({ tag }) => tag4(tag) === tag4(t[0]?.text ?? ""));
    const [min, max] = [Number(t[1]?.text), Number(t[2]?.text)];
    if (axis < 0 || seen.has(axis) || t.length !== 3 || !(min <= max)) return null;
    seen.add(axis);
    const { min: least, max: most, normalize } = axes[axis];
    const normMin = min <= least ? -1 : normalize(min);
    const normMax = max >= most ? 1 : normalize(max);
    if (normMin > normMax) return null;
    ranges.push({ axis, min: normMin, max: normMax });
  }
  return ranges.sort((a, b) => a.axis - b.axis);
}

/** A statement outside any block. */
function definition({ glyphs }: FeaContext, languageSystems: LangSysKey[], statement: Statement): Outcome {
  const t = statement.tokens;
  const head = t[0]?.text;
  if (head === "languagesystem" && t.length === 3) {
    const key = `${tag4(t[1].text)}/${tag4(t[2].text)}`;
    if (!languageSystems.includes(key)) languageSystems.push(key);
    return "done";
  }
  if (head?.startsWith("@") && t[1]?.text === "=") return glyphs.defineClass(statement);
  if (head === "markClass") return glyphs.defineMarkClass(statement);
  if (head === "anchorDef") return glyphs.defineAnchor(statement);
  if (head === "valueRecordDef") return glyphs.defineValueRecord(statement);
  return "unsupported";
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
export function buildGsubFromFea(fea: string, glyphIds: ReadonlyMap<string, number>): GsubBuildResult {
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
