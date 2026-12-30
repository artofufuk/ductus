/** Letters that only masters other than the default one have. */
import type { FontProject, GlyphData } from "@ductus/shared";

const isEmpty = ({ contours, components }: Pick<GlyphData, "contours"> & Partial<Pick<GlyphData, "components">>) => contours.length === 0 && (components ?? []).length === 0;

/** Whether the default master has nothing of a glyph, not even a width, that another master draws. */
export function isDrawnElsewhereOnly(glyph: GlyphData): boolean {
  return glyph.advanceWidth === 0 && isEmpty(glyph) && Object.values(glyph.layers ?? {}).some((layer) => !isEmpty(layer));
}

/**
 * The project without them: the default master is the font, and there is
 * nothing that their other drawings could vary from. A blank in their place
 * would hide that they are missing, from people and from programs that look
 * for another font then.
 */
export function withoutUndrawn(project: FontProject, warnings: string[]): FontProject {
  const undrawn = Object.keys(project.glyphs).filter((name) => isDrawnElsewhereOnly(project.glyphs[name]));
  if (undrawn.length === 0) return project;
  const more = undrawn.length > 8 ? ` and ${undrawn.length - 8} more` : "";
  warnings.push(`Not in the font, because the default master does not have them: ${undrawn.slice(0, 8).join(", ")}${more}`);
  const left = new Set(undrawn);
  return {
    ...project,
    glyphs: Object.fromEntries(Object.entries(project.glyphs).filter(([name]) => !left.has(name))),
    ...(project.glyphOrder && { glyphOrder: project.glyphOrder.filter((name) => !left.has(name)) }),
  };
}
