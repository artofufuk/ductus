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

/** The glyphs that each glyph is a part of in one master. */
export type PartUsers = ReadonlyMap<string, readonly string[]>;

export function partUsers(project: FontProject, masterId: string): PartUsers {
  const users = new Map<string, string[]>();
  for (const name in project.glyphs) {
    const parts = new Set(masterLayer(project, name, masterId)?.components?.map(({ baseGlyph }) => baseGlyph));
    for (const part of parts) users.set(part, [...(users.get(part) ?? []), name]);
  }
  return users;
}

/** `names` with parts before the glyphs that are made of them, which move along with their parts. */
export function partsFirst(project: FontProject, names: Iterable<string>, masterId: string): string[] {
  const order = new Set<string>();
  const wanted = new Set(names);
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const { baseGlyph } of masterLayer(project, name, masterId)?.components ?? []) visit(baseGlyph);
    if (wanted.has(name)) order.add(name);
  };
  for (const name of wanted) visit(name);
  return [...order];
}

/**
 * Moves what is drawn in a glyph sideways, with its anchors, and gives it another
 * width. An accented letter follows the letter that it is made of, its first part,
 * and keeps its accent where it is on it. A glyph that has the moved one as
 * another part, as an accent, stays as it is.
 */
export function placeGlyph(
  project: FontProject,
  glyphName: string,
  { shift, advanceWidth }: { shift: number; advanceWidth: number },
  masterId = defaultMasterId(project),
  users = partUsers(project, masterId)
): FontProject {
  const from = masterLayer(project, glyphName, masterId)?.advanceWidth;
  // A font has no letters that are narrower than nothing
  const to = Math.max(0, advanceWidth);
  if (from === undefined || (shift === 0 && to === from)) return project;
  const placed = withLayer(project, glyphName, masterId, (layer) => ({ ...moved(layer, shift, glyphName, 0), advanceWidth: to }));
  return withUsersPlaced(placed, glyphName, { shift, from, to }, masterId, users, new Set([glyphName]));
}

/** `part` has brought `partShift` along already. */
function moved(layer: GlyphLayer, shift: number, part: string, partShift: number): GlyphLayer {
  const { contours, anchors, components } = layer;
  if (shift === 0 && partShift === 0) return layer;
  return {
    ...layer,
    ...(shift !== 0 && {
      contours: transformContours(contours, [1, 0, 0, 1, shift, 0]),
      anchors: anchors.map((anchor) => ({ ...anchor, x: anchor.x + shift })),
    }),
    ...(components && {
      components: components.map((component) => {
        const brought = component.baseGlyph === part ? partShift : 0;
        const [xOffset, yOffset] = [component.xOffset + shift - brought * (component.xScale ?? 1), component.yOffset - brought * (component.xyScale ?? 0)];
        return xOffset === component.xOffset && yOffset === component.yOffset ? component : { ...component, xOffset, yOffset };
      }),
    }),
  };
}

function withUsersPlaced(project: FontProject, part: string, { shift, from, to }: { shift: number; from: number; to: number }, masterId: string, users: PartUsers, seen: ReadonlySet<string>): FontProject {
  let next = project;
  for (const name of users.get(part) ?? []) {
    const layer = masterLayer(next, name, masterId);
    const [first] = layer?.components ?? [];
    if (!layer || !first || seen.has(name)) continue;
    const follows = first.baseGlyph === part;
    const own = follows ? shift * (first.xScale ?? 1) : 0;
    const advanceWidth = follows && layer.advanceWidth === from ? to : layer.advanceWidth;
    next = withLayer(next, name, masterId, (before) => ({ ...moved(before, own, part, shift), advanceWidth }));
    if (follows) next = withUsersPlaced(next, name, { shift: own, from: layer.advanceWidth, to: advanceWidth }, masterId, users, new Set([...seen, name]));
  }
  return next;
}

/** Sets left and/or right sidebearings of a glyph immutably. */
export function setSidebearings(
  project: FontProject,
  glyphName: string,
  { lsb, rsb }: { lsb?: number | undefined; rsb?: number | undefined },
  masterId = defaultMasterId(project),
  users?: PartUsers
): FontProject {
  const bounds = spacingBounds(project, glyphName, masterId);
  const layer = masterLayer(project, glyphName, masterId);
  if (!bounds || !layer) return project;
  const shift = lsb === undefined ? 0 : lsb - bounds.xMin;
  return placeGlyph(project, glyphName, { shift, advanceWidth: rsb === undefined ? layer.advanceWidth + shift : bounds.xMax + shift + rsb }, masterId, users);
}

/** Sets advance width of a glyph immutably. */
export function setAdvanceWidth(project: FontProject, glyphName: string, width: number, masterId = defaultMasterId(project), users?: PartUsers): FontProject {
  return placeGlyph(project, glyphName, { shift: 0, advanceWidth: width }, masterId, users);
}
