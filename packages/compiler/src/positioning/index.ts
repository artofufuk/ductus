/** GDEF and GPOS from the project's kerning and anchors, combined with positioning from feature code. */
import type { FontProject } from "@ductus/shared";
import type { FeaLayout } from "../fea/index.js";
import type { CompiledGlyph, CompiledOutlines } from "../glyphs/extents.js";
import { encodeLayoutTable, encodeUniformLayoutTable } from "../otl/features.js";
import { encodeGdef } from "../otl/gdef.js";
import type { LayoutLookup } from "../otl/layout.js";
import { kerningSubtables } from "./kerning.js";
import { glyphClassesFromAnchors, markSubtables, type LayoutVariations } from "./marks.js";

export type { LayoutVariations } from "./marks.js";

/** Which features project data provides. */
export interface PositioningSources {
  kern: boolean;
  mark: boolean;
  mkmk: boolean;
}

export interface PositioningTables {
  gdef: Uint8Array | null;
  gpos: Uint8Array | null;
  kerningPairs: number;
}

/** Lookup flag: glyphs that GDEF calls marks are not there for the lookup. */
const IGNORE_MARKS = 0x0008;

/**
 * Whether kerning has to see the marks. It has not, when none is kerned:
 * letters then keep their kerning with an accent between them, and it is as
 * ufo2ft and Glyphs write the kern feature.
 */
export function kernsMarks({ glyphs, kerning, kerningClasses }: FontProject): boolean {
  const marks = new Set(Object.values(glyphs).flatMap(({ name, anchors }) => (anchors?.some((anchor) => anchor.name.startsWith("_")) ? [name] : [])));
  if (marks.size === 0) return true;
  const membersOf = (side: string, classes: Record<string, string[]> | undefined) => classes?.[side] ?? [side];
  return (kerning ?? []).some(({ left, right }) =>
    [...membersOf(left, kerningClasses?.left), ...membersOf(right, kerningClasses?.right)].some((name) => marks.has(name))
  );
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
  const attaches = sources.mark || sources.mkmk;
  const varies = attaches || (sources.kern && variations?.kerningIndex !== undefined);
  const gdef = varies || fea?.needsGlyphClasses ? buildGdef(glyphs, fea, varies ? variations?.varStore : undefined) : null;

  const kerning = sources.kern ? kerningSubtables(project, glyphIds, variations?.kerningIndex) : { subtables: [], pairCount: 0 };
  // Sorted by feature tag, with the GPOS lookup type of each.
  const fromData = [
    { tag: "kern", type: 2, subtables: kerning.subtables },
    { tag: "mark", type: 4, subtables: sources.mark ? markSubtables(glyphs, "base", variations) : [] },
    { tag: "mkmk", type: 6, subtables: sources.mkmk ? markSubtables(glyphs, "mark", variations) : [] },
  ].filter(({ subtables }) => subtables.length > 0);
  const lookups: LayoutLookup[] = fromData.map(({ tag, type, subtables }) => ({
    type,
    flag: tag === "kern" && attaches && !kernsMarks(project) ? IGNORE_MARKS : 0,
    subtables,
  }));
  const features = fromData.map(({ tag }, i) => ({ tag, lookups: [i] }));

  let gpos: Uint8Array | null = null;
  if (fea && fea.gpos.count > 0) {
    // Letters are joined and moved before marks go on them; what the code adds to the generated features comes after those
    const later = new Set(["kern", "mark", "mkmk"].flatMap((tag) => [...(fea.gpos.features.get(tag)?.values() ?? [])].flat()));
    const all = Array.from({ length: fea.gpos.count }, (_, i) => i);
    const [first, last] = [all.filter((i) => !later.has(i)), all.filter((i) => later.has(i))];
    const places = new Map([...first.map((i, at) => [i, at] as const), ...last.map((i, at) => [i, first.length + lookups.length + at] as const)]);
    const encoded = fea.gpos.encode((i) => places.get(i)!);
    const inOrder = [...first.map((i) => encoded[i]), ...lookups, ...last.map((i) => encoded[i])];
    const moved = features.map(({ tag, lookups: own }) => ({ tag, lookups: own.map((i) => i + first.length) }));
    gpos = encodeLayoutTable(inOrder, mergeFeatures(moved, fea, (i) => places.get(i)!), "GPOS");
  } else if (lookups.length > 0) {
    // Programs may want the script itself in the table: without hebr, HarfBuzz sets no Hebrew marks at all
    const others = layout?.languageSystems.some((key) => !/^(DFLT|latn)\//.test(key));
    gpos = layout && others ? encodeLayoutTable(lookups, mergeFeatures(features, layout, (i) => i), "GPOS") : encodeUniformLayoutTable(lookups, features, "GPOS");
  }
  return { gdef, gpos, kerningPairs: kerning.pairCount };
}

/**
 * Positioning from the feature source beside that from data. Every feature is
 * registered under the language systems the source declares.
 */
function mergeFeatures(fromData: { tag: string; lookups: number[] }[], fea: FeaLayout, indexOf: (lookup: number) => number): Map<string, Map<string, number[]>> {
  const merged = new Map(fromData.map(({ tag, lookups }) => [tag, new Map(fea.languageSystems.map((key) => [key, lookups]))]));
  for (const [tag, registrations] of fea.gpos.features) {
    const feature = merged.get(tag) ?? new Map<string, number[]>();
    for (const [key, indices] of registrations) {
      feature.set(key, [...(feature.get(key) ?? []), ...indices.map(indexOf)]);
    }
    merged.set(tag, feature);
  }
  return merged;
}

/** Glyph classes from the anchors win over those the feature code implies, and its GlyphClassDef over both. */
function buildGdef(glyphs: CompiledGlyph[], fea: FeaLayout | null, variationStore: Uint8Array | undefined): Uint8Array | null {
  const fromAnchors = glyphClassesFromAnchors(glyphs);
  const fromCode = fea?.glyphClasses ?? new Map<number, number>();
  return encodeGdef({
    glyphClasses: new Map(fea?.glyphClassesExplicit ? [...fromAnchors, ...fromCode] : [...fromCode, ...fromAnchors]),
    ...(fea && { markAttachClasses: fea.markAttachClasses, markFilterSets: fea.markFilterSets }),
    ...(variationStore && { variationStore }),
  });
}
