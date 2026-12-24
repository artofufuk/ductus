/** Mark anchors that move between masters. */
import type { AnchorVariation } from "../otl/anchors.js";
import type { AnchorVariations } from "../positioning/index.js";
import { encodeItemVariationStore, regionKey, variationIndex } from "./item-variations.js";
import type { DesignSpace, MasterProjects } from "./masters.js";
import type { RegionDelta, VariationModel } from "./model.js";

/** Rows of an ItemVariationStore; equal rows are stored once. */
class VariationRows {
  readonly rows: RegionDelta[][] = [];
  private readonly known = new Map<string, number>();

  constructor(private readonly axes: string[]) {}

  /** The VariationIndex of a row with these deltas. */
  add(deltas: RegionDelta[]): number {
    const key = JSON.stringify(deltas.map(({ support, delta }) => [regionKey(support, this.axes), delta]));
    const index = this.known.get(key) ?? this.rows.push(deltas) - 1;
    this.known.set(key, index);
    return variationIndex(index);
  }
}

/**
 * Device-table rows for the anchors whose position differs between masters,
 * as varLib's GPOS merger makes them: master positions are rounded as the
 * static compiler rounds them, and each varying coordinate gets the deltas of
 * the glyph's (sub)model. A master that draws the glyph but lacks the anchor
 * is left out of that anchor's model, with a warning.
 */
export function anchorVariations(
  { projects, present }: MasterProjects,
  { masters, defaultIndex }: DesignSpace,
  model: VariationModel,
  warnings: string[]
): AnchorVariations | undefined {
  const rows = new VariationRows(model.axisOrder);
  const byAnchor = new Map<string, AnchorVariation>();
  const keyOf = (glyph: string, anchor: string) => `${glyph}\0${anchor}`;
  // The static compiler keeps the last anchor of a name; so does this.
  const positions = projects.map(
    ({ glyphs }) => new Map(Object.entries(glyphs).map(([name, { anchors }]) => [name, new Map((anchors ?? []).map((a) => [a.name, a]))]))
  );
  for (const [glyph, anchors] of positions[defaultIndex]) {
    const drawn = present.get(glyph)!;
    for (const name of anchors.keys()) {
      const found = positions.map((master, i) => {
        if (!drawn[i]) return null;
        const anchor = master.get(glyph)?.get(name);
        if (anchor) return { x: Math.round(anchor.x), y: Math.round(anchor.y) };
        warnings.push(`glyph '${glyph}' has no anchor '${name}' in master '${masters[i].name}'; the other masters place it there`);
        return null;
      });
      const { model: sub, items } = model.subModel(found);
      const variation: AnchorVariation = {};
      for (const axis of ["x", "y"] as const) {
        const values = items.map((position) => position[axis]);
        if (values.some((v) => v !== values[0])) variation[axis] = rows.add(sub.regionDeltas(values));
      }
      if (Object.keys(variation).length > 0) byAnchor.set(keyOf(glyph, name), variation);
    }
  }
  if (byAnchor.size === 0) return undefined;
  return {
    indices: (glyph, anchor) => byAnchor.get(keyOf(glyph, anchor)),
    varStore: encodeItemVariationStore(rows.rows, model.axisOrder),
  };
}
