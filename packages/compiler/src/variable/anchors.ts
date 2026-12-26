/** Mark anchors that move between masters. */
import type { AnchorVariation } from "../otl/anchors.js";
import type { LayoutVariations } from "../positioning/index.js";
import type { DesignSpace, MasterProjects } from "./masters.js";
import type { VariationModel } from "./model.js";
import type { VariationRows } from "./variation-rows.js";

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
  rows: VariationRows,
  warnings: string[]
): LayoutVariations["anchorIndices"] | undefined {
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
  return (glyph, anchor) => byAnchor.get(keyOf(glyph, anchor));
}
