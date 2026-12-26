/** Sidebearings and advance widths. */
import type { FontProject, FontVerticalMetrics, GlyphContour, GlyphLayer } from "@ductus/shared";
import { decomposeGlyph } from "../components.js";
import { defaultMasterId, masterLayer } from "../interpolation/index.js";
import { contoursBounds, slantContours, transformContours, type BoundingBox } from "../outline/index.js";

/** Exact bounding box of a glyph (own contours + resolved components) for the given master. */
export function glyphBounds(project: FontProject, glyphName: string, masterId?: string): BoundingBox | null {
  return contoursBounds(decomposeGlyph(project, glyphName, masterId));
}

/** The metrics of one master. */
export const masterMetrics = ({ masters, metrics }: FontProject, masterId: string): FontVerticalMetrics => masters.find(({ id }) => id === masterId)?.metrics ?? metrics;

/**
 * An italic outline set upright. The sides of a slanted letter are measured along
 * its slope, about half the height of small letters, so that an H has the same
 * room on both sides as in the upright.
 */
export function upright(contours: GlyphContour[], { italicAngle, xHeight, unitsPerEm }: FontVerticalMetrics): GlyphContour[] {
  return italicAngle ? slantContours(contours, italicAngle, (xHeight || unitsPerEm / 2) / 2) : contours;
}

/** The box that sidebearings are measured from. */
const spacingBounds = (project: FontProject, glyphName: string, masterId: string): BoundingBox | null =>
  contoursBounds(upright(decomposeGlyph(project, glyphName, masterId), masterMetrics(project, masterId)));

export interface Sidebearings {
  lsb: number;
  rsb: number;
  advanceWidth: number;
}

/** Returns left sidebearing, right sidebearing, and advance width for a glyph. */
export function getSidebearings(project: FontProject, glyphName: string, masterId = defaultMasterId(project)): Sidebearings {
  const advanceWidth = masterLayer(project, glyphName, masterId)?.advanceWidth ?? 0;
  const bounds = spacingBounds(project, glyphName, masterId);
  return bounds ? { lsb: bounds.xMin, rsb: advanceWidth - bounds.xMax, advanceWidth } : { lsb: 0, rsb: 0, advanceWidth };
}

/** The project with the outline of one glyph in one master replaced; as it is when there is no such outline. */
function withLayer(project: FontProject, glyphName: string, masterId: string, update: (layer: GlyphLayer) => GlyphLayer): FontProject {
  const layer = masterLayer(project, glyphName, masterId);
  if (!layer) return project;
  const glyph = project.glyphs[glyphName];
  const updated = update(layer);
  const nextGlyph =
    masterId === defaultMasterId(project)
      ? { ...glyph, ...updated, components: updated.components ?? [] }
      : { ...glyph, layers: { ...glyph.layers, [masterId]: updated } };
  return { ...project, glyphs: { ...project.glyphs, [glyphName]: nextGlyph } };
}

/** Sets left and/or right sidebearings of a glyph immutably. */
export function setSidebearings(
  project: FontProject,
  glyphName: string,
  { lsb, rsb }: { lsb?: number | undefined; rsb?: number | undefined },
  masterId = defaultMasterId(project)
): FontProject {
  const bounds = spacingBounds(project, glyphName, masterId);
  if (!bounds) return project;
  const dx = lsb === undefined ? 0 : lsb - bounds.xMin;
  return withLayer(project, glyphName, masterId, (layer) => {
    const { contours, anchors, components = [] } = layer;
    return {
      ...layer,
      advanceWidth: rsb === undefined ? layer.advanceWidth + dx : bounds.xMax + dx + rsb,
      contours: dx === 0 ? contours : transformContours(contours, [1, 0, 0, 1, dx, 0]),
      anchors: dx === 0 ? anchors : anchors.map((anchor) => ({ ...anchor, x: anchor.x + dx })),
      components: dx === 0 ? components : components.map((component) => ({ ...component, xOffset: component.xOffset + dx })),
    };
  });
}

/** Sets advance width of a glyph immutably. */
export function setAdvanceWidth(project: FontProject, glyphName: string, width: number, masterId = defaultMasterId(project)): FontProject {
  return withLayer(project, glyphName, masterId, (layer) => ({ ...layer, advanceWidth: width }));
}
