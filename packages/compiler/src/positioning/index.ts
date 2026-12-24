/** GDEF and GPOS from the project's kerning and anchors, combined with positioning from feature code. */
import type { FontProject } from "@ductus/shared";
import type { FeaLayout } from "../fea/index.js";
import type { CompiledGlyphInfo } from "../glyf.js";
import { encodeLayoutTable, encodeUniformLayoutTable } from "../otl/features.js";
import { encodeGdef } from "../otl/gdef.js";
import type { LayoutLookup } from "../otl/layout.js";
import { kerningSubtables } from "./kerning.js";
import { glyphClassesFromAnchors, markSubtables, type AnchorVariations } from "./marks.js";

export type { AnchorVariations } from "./marks.js";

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

export function buildPositioning(
  project: FontProject,
  glyphs: CompiledGlyphInfo[],
  glyphIds: ReadonlyMap<string, number>,
  sources: PositioningSources,
  layout: FeaLayout | null,
  variations?: AnchorVariations
): PositioningTables {
  // Feature code that neither positions nor skips glyphs by class adds nothing here.
  const fea = layout && (layout.gpos.count > 0 || layout.needsGlyphClasses) ? layout : null;
  const attaches = sources.mark || sources.mkmk;
  const gdef = attaches || fea?.needsGlyphClasses ? buildGdef(glyphs, fea, attaches ? variations?.varStore : undefined) : null;

  const kerning = sources.kern ? kerningSubtables(project, glyphIds) : { subtables: [], pairCount: 0 };
  // Sorted by feature tag, with the GPOS lookup type of each.
  const fromData = [
    { tag: "kern", type: 2, subtables: kerning.subtables },
    { tag: "mark", type: 4, subtables: sources.mark ? markSubtables(glyphs, "base", variations) : [] },
    { tag: "mkmk", type: 6, subtables: sources.mkmk ? markSubtables(glyphs, "mark", variations) : [] },
  ].filter(({ subtables }) => subtables.length > 0);
  const lookups: LayoutLookup[] = fromData.map(({ type, subtables }) => ({ type, flag: 0, subtables }));
  const features = fromData.map(({ tag }, i) => ({ tag, lookups: [i] }));

  let gpos: Uint8Array | null = null;
  if (fea && fea.gpos.count > 0) {
    gpos = encodeLayoutTable([...lookups, ...fea.gpos.encode(lookups.length)], mergeFeatures(features, fea, lookups.length), "GPOS");
  } else if (lookups.length > 0) {
    gpos = encodeUniformLayoutTable(lookups, features, "GPOS");
  }
  return { gdef, gpos, kerningPairs: kerning.pairCount };
}

/**
 * Positioning from the feature source follows the data lookups, from index
 * `base` on, and every feature is registered under the language systems the
 * source declares.
 */
function mergeFeatures(fromData: { tag: string; lookups: number[] }[], fea: FeaLayout, base: number): Map<string, Map<string, number[]>> {
  const merged = new Map(fromData.map(({ tag, lookups }) => [tag, new Map(fea.languageSystems.map((key) => [key, lookups]))]));
  for (const [tag, registrations] of fea.gpos.features) {
    const feature = merged.get(tag) ?? new Map<string, number[]>();
    for (const [key, indices] of registrations) {
      feature.set(key, [...(feature.get(key) ?? []), ...indices.map((i) => i + base)]);
    }
    merged.set(tag, feature);
  }
  return merged;
}

/** Glyph classes from the anchors win over those the feature code implies, and its GlyphClassDef over both. */
function buildGdef(glyphs: CompiledGlyphInfo[], fea: FeaLayout | null, variationStore: Uint8Array | undefined): Uint8Array | null {
  const fromAnchors = glyphClassesFromAnchors(glyphs);
  const fromCode = fea?.glyphClasses ?? new Map<number, number>();
  return encodeGdef({
    glyphClasses: new Map(fea?.glyphClassesExplicit ? [...fromAnchors, ...fromCode] : [...fromCode, ...fromAnchors]),
    ...(fea && { markAttachClasses: fea.markAttachClasses, markFilterSets: fea.markFilterSets }),
    ...(variationStore && { variationStore }),
  });
}
