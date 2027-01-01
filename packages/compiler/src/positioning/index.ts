/** GDEF and GPOS from the project's kerning and anchors, combined with positioning from feature code. */
import type { FontProject } from "@ductus/shared";
import type { FeaLayout } from "../fea/index.js";
import type { CompiledGlyph, CompiledOutlines } from "../glyphs/extents.js";
import { encodeLayoutTable, encodeUniformLayoutTable } from "../otl/features.js";
import { encodeGdef } from "../otl/gdef.js";
import type { LayoutLookup } from "../otl/layout.js";
import { kerningLookups, verticalKerningLookups } from "./kerning.js";
import { GLYPH_CATEGORY_CLASS, isMarkCharacter } from "./kerning-parts.js";
import { cursiveSubtables, glyphClassesFromAnchors, ligatureSubtables, markLookups, markSubtables, type LayoutVariations } from "./marks.js";

export type { LayoutVariations } from "./marks.js";

/** Which features project data provides. */
export interface PositioningSources {
  kern: boolean;
  vkrn?: boolean;
  mark: boolean;
  mkmk: boolean;
  /** Left open, the anchors make it where the feature code has none. */
  curs?: boolean | undefined;
}

export interface PositioningTables {
  gdef: Uint8Array | null;
  gpos: Uint8Array | null;
  kerningPairs: number;
}

/** Lookup flag: glyphs that GDEF calls marks are not there for the lookup. */
const RIGHT_TO_LEFT = 0x0001;
const IGNORE_MARKS = 0x0008;

/** Lookup flag: of the marks, only those of a set in GDEF are there. */
const USE_MARK_FILTERING_SET = 0x0010;

/** Scripts whose kerning is in `dist` as well, which programs leave on where people switch kerning off: it is how the letters join. */
const DIST_SCRIPTS = new Set(
  "bali beng bng2 cakm cham dev2 deva gjr2 gran gujr gur2 guru java khmr knd2 knda lana lepc limb mlm2 mlym mtei mym2 mymr newa ory2 orya saur shrd sinh sund takr tel2 telu tirh tml2 taml".split(" ")
);
const isDist = (system: string) => DIST_SCRIPTS.has(system.slice(0, 4));

/** How many letters the rules turn into each ligature. */
function lettersOfLigatures(layout: FeaLayout | null): Map<number, number> {
  const letters = new Map<number, number>();
  for (const { input, output } of layout?.substitutions ?? []) {
    if (output.length === 1) letters.set(output[0], Math.max(letters.get(output[0]) ?? 0, input.length));
  }
  return letters;
}

export function buildPositioning(
  project: FontProject,
  { glyphs, glyphIds }: CompiledOutlines,
  sources: PositioningSources,
  layout: FeaLayout | null,
  variations?: LayoutVariations
): PositioningTables {
  // Feature code that neither positions nor skips glyphs by class adds nothing here.
  const fea = layout && (layout.gpos.count > 0 || layout.needsGlyphClasses) ? layout : null;
  const attaches = sources.mark || sources.mkmk || sources.curs === true;
  const hasVertKern = Boolean(sources.vkrn && (project.verticalKerning?.length ?? 0) > 0);
  const varStore = variations?.encodeVarStore ? variations.encodeVarStore() : variations?.varStore;
  const varies = attaches || varStore !== undefined || (sources.kern && variations?.kerningIndex !== undefined) || (hasVertKern && variations?.verticalKerningIndex !== undefined);
  const markToMark = sources.mkmk ? markLookups(glyphs, fea?.markFilterSets ?? [], variations) : { lookups: [], filterSets: fea?.markFilterSets ?? [] };
  const hasExplicitCategories = glyphs.some(({ glyph }) => glyph.category !== undefined);
  const gdef = varies || fea?.needsGlyphClasses || hasExplicitCategories ? buildGdef(glyphs, fea, markToMark.filterSets, varies ? varStore : undefined) : null;

  const kerning = sources.kern ? kerningLookups(project, glyphIds, variations?.kerningIndex) : [];
  const vertKerning = hasVertKern ? verticalKerningLookups(project, glyphIds, variations?.verticalKerningIndex) : [];
  const kern = kerning.map(({ subtables, ignoresMarks }): LayoutLookup => ({ type: 2, flag: attaches && ignoresMarks ? IGNORE_MARKS : 0, subtables }));
  const vkrn = vertKerning.map(({ subtables }): LayoutLookup => ({ type: 2, flag: 0, subtables }));
  const onBases = sources.mark ? markSubtables(glyphs, variations) : [];
  const onLigatures = sources.mark ? ligatureSubtables(glyphs, lettersOfLigatures(layout), variations) : [];
  const mark: LayoutLookup[] = [
    ...(onBases.length > 0 ? [{ type: 4, flag: 0, subtables: onBases }] : []),
    ...(onLigatures.length > 0 ? [{ type: 5, flag: 0, subtables: onLigatures }] : []),
  ];
  const cursive = sources.curs ?? (sources.mark && !fea?.gpos.features.has("curs")) ? cursiveSubtables(glyphs, variations) : [];
  const curs = cursive.map(({ subtables, isRtl }): LayoutLookup => ({ type: 3, flag: (isRtl ? RIGHT_TO_LEFT : 0) | IGNORE_MARKS, subtables }));
  const mkmk = markToMark.lookups.map(({ subtables, filterSet }): LayoutLookup => ({ type: 6, flag: USE_MARK_FILTERING_SET, subtables, markFilteringSet: filterSet }));

  // Letters are joined and moved before marks go on them, and a mark on another after both have a place
  // on their letter, a ligature of the code included. What the code adds to these features comes after them
  const ofCode = fea && fea.gpos.count > 0 ? fea.gpos : null;
  const usedBy = (...tags: string[]) => new Set(tags.flatMap((tag) => [...(ofCode?.features.get(tag)?.values() ?? [])].flat()));
  const [attaching, adding] = [usedBy("mark"), usedBy("kern", "vkrn", "mkmk")];
  const own = Array.from({ length: ofCode?.count ?? 0 }, (_, i) => i);
  const inOrder: (LayoutLookup | number)[] = [
    ...own.filter((i) => !attaching.has(i) && !adding.has(i)),
    ...curs,
    ...kern,
    ...vkrn,
    ...mark,
    ...own.filter((i) => attaching.has(i)),
    ...mkmk,
    ...own.filter((i) => adding.has(i) && !attaching.has(i)),
  ];
  const placeOf = new Map(inOrder.map((lookup, place) => [lookup, place]));
  const encoded = ofCode?.encode((i) => placeOf.get(i)!) ?? [];
  const lookups = inOrder.map((lookup) => (typeof lookup === "number" ? encoded[lookup] : lookup));
  const features = Object.entries({ curs, kern, vkrn, mark, mkmk }).flatMap(([tag, made]) => (made.length > 0 ? [{ tag, lookups: made.map((lookup) => placeOf.get(lookup)!) }] : []));

  let gpos: Uint8Array | null = null;
  if (lookups.length > 0) {
    // Programs may want the script itself in the table: without hebr, HarfBuzz sets no Hebrew marks at all
    const others = layout?.languageSystems.some((key) => !/^(DFLT|latn)\//.test(key));
    gpos = layout && (ofCode || others) ? encodeLayoutTable(lookups, mergeFeatures(features, layout, (i) => placeOf.get(i)!), "GPOS", [], fea?.requiredGpos) : encodeUniformLayoutTable(lookups, features, "GPOS");
  }
  return { gdef, gpos, kerningPairs: [...kerning, ...vertKerning].reduce((sum, { pairCount }) => sum + pairCount, 0) };
}

/**
 * Positioning from the feature source beside that from data. Every feature is
 * registered under the language systems the source declares.
 */
function mergeFeatures(fromData: { tag: string; lookups: number[] }[], fea: FeaLayout, indexOf: (lookup: number) => number): Map<string, Map<string, number[]>> {
  const merged = new Map(fromData.map(({ tag, lookups }) => [tag, new Map(fea.languageSystems.map((key) => [key, lookups]))]));
  const kern = fromData.find(({ tag }) => tag === "kern");
  const joined = kern ? fea.languageSystems.filter(isDist) : [];
  if (joined.length > 0) merged.set("dist", new Map(joined.map((key) => [key, kern!.lookups])));
  for (const [tag, registrations] of fea.gpos.features) {
    const feature = merged.get(tag) ?? new Map<string, number[]>();
    for (const [key, indices] of registrations) {
      feature.set(key, [...(feature.get(key) ?? []), ...indices.map(indexOf)]);
    }
    merged.set(tag, feature);
  }
  return merged;
}

/** Explicit `table GDEF` wins, then per-glyph `category`, then anchor inference, then implicit FEA inference. */
function buildGdef(glyphs: CompiledGlyph[], fea: FeaLayout | null, markFilterSets: number[][], variationStore: Uint8Array | undefined): Uint8Array | null {
  const fromAnchors = glyphClassesFromAnchors(glyphs);
  const fromCategories = new Map<number, number>();
  for (const { gid, glyph } of glyphs) {
    if (glyph.category !== undefined) fromCategories.set(gid, GLYPH_CATEGORY_CLASS[glyph.category]);
  }
  const fromCode = fea?.glyphClasses ?? new Map<number, number>();
  const glyphClasses = new Map(
    fea?.glyphClassesExplicit
      ? [...fromAnchors, ...fromCategories, ...fromCode]
      : [...fromCode, ...fromAnchors, ...fromCategories]
  );
  // Ensure combining characters marked non-mark are explicitly represented, and leave untouched fonts identical.
  if (fromCategories.size > 0) {
    for (const { gid, glyph } of glyphs) {
      if (!glyphClasses.has(gid) && typeof glyph.unicode === "number" && isMarkCharacter(glyph.unicode)) {
        glyphClasses.set(gid, 3);
      }
    }
  }
  return encodeGdef({
    glyphClasses,
    ...(fea && fea.attachList.size > 0 && { attachList: fea.attachList }),
    ...(fea && { markAttachClasses: fea.markAttachClasses }),
    markFilterSets,
    ...(variationStore && { variationStore }),
  });
}
