/** Sidebearings and advance widths. */
import type { FontProject, FontVerticalMetrics, GlyphContour, GlyphLayer } from "@ductus/shared";
import { decomposeGlyph } from "../components.js";
import { defaultMasterId, masterDrawing, masterLayer } from "../interpolation/index.js";
import { outlineOf } from "../packed-glyph.js";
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

/** Read-only outlines for measurements. A simple glyph needs no component transforms. */
export function spacingContours(project: FontProject, name: string, masterId: string): GlyphContour[] {
  const drawing = masterDrawing(project, name, masterId);
  if (!drawing) return [];
  const contours = drawing.components?.length ? decomposeGlyph(project, name, masterId) : outlineOf(drawing);
  return upright(contours, masterMetrics(project, masterId));
}

/** The box that sidebearings are measured from. */
const spacingBounds = (project: FontProject, glyphName: string, masterId: string): BoundingBox | null =>
  contoursBounds(spacingContours(project, glyphName, masterId));

export interface Sidebearings {
  lsb: number;
  rsb: number;
  advanceWidth: number;
}

/** Returns left sidebearing, right sidebearing, and advance width for a glyph. */
export function getSidebearings(project: FontProject, glyphName: string, masterId = defaultMasterId(project)): Sidebearings {
  const advanceWidth = masterDrawing(project, glyphName, masterId)?.advanceWidth ?? 0;
  const bounds = spacingBounds(project, glyphName, masterId);
  return bounds ? { lsb: bounds.xMin, rsb: advanceWidth - bounds.xMax, advanceWidth } : { lsb: 0, rsb: 0, advanceWidth };
}

/** The glyphs that each glyph is a part of in one master. */
export type PartUsers = ReadonlyMap<string, readonly string[]>;

export function partUsers(project: FontProject, masterId: string): PartUsers {
  const users = new Map<string, string[]>();
  for (const name in project.glyphs) {
    const parts = new Set(masterDrawing(project, name, masterId)?.components?.map(({ baseGlyph }) => baseGlyph));
    for (const part of parts) {
      const list = users.get(part);
      if (list) list.push(name);
      else users.set(part, [name]);
    }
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
    for (const { baseGlyph } of masterDrawing(project, name, masterId)?.components ?? []) visit(baseGlyph);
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
  placement: Placement,
  masterId = defaultMasterId(project),
  users?: PartUsers
): FontProject {
  const edit = new SpacingEdit(project, masterId, users);
  edit.place(glyphName, placement);
  return edit.project;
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

interface Placement {
  shift: number;
  advanceWidth: number;
}

type Sides = { lsb?: number | undefined; rsb?: number | undefined };

/**
 * One spacing operation, possibly on the whole font. Copy the glyph dictionary
 * on the first change only. Each replacement is a new glyph, so the project
 * kept for undo and all its layers stay intact. Read the evolving project for
 * component positions and metrics keys, and publish it only when done.
 */
export class SpacingEdit {
  private current: FontProject;
  private users: PartUsers | undefined;

  constructor(private readonly original: FontProject, private readonly masterId: string, users?: PartUsers) {
    this.current = original;
    this.users = users;
  }

  get project(): FontProject {
    return this.current;
  }

  private replace(name: string, layer: GlyphLayer): void {
    if (this.current === this.original) this.current = { ...this.original, glyphs: { ...this.original.glyphs } };
    const glyph = this.current.glyphs[name];
    this.current.glyphs[name] = this.masterId === defaultMasterId(this.current)
      ? { ...glyph, ...layer, components: layer.components ?? [] }
      : { ...glyph, layers: { ...glyph.layers, [this.masterId]: layer } };
  }

  place(name: string, { shift, advanceWidth }: Placement): void {
    const layer = masterLayer(this.current, name, this.masterId);
    const to = Math.max(0, advanceWidth);
    if (!layer || (shift === 0 && to === layer.advanceWidth)) return;
    // Spacing changes offsets, never the graph of components.
    this.users ??= partUsers(this.original, this.masterId);
    this.replace(name, { ...moved(layer, shift, name, 0), advanceWidth: to });
    if (this.users.has(name)) this.moveUsers(name, shift, layer.advanceWidth, to, new Set([name]));
  }

  private moveUsers(part: string, shift: number, from: number, to: number, path: Set<string>): void {
    for (const name of this.users?.get(part) ?? []) {
      const layer = masterLayer(this.current, name, this.masterId);
      const first = layer?.components?.[0];
      if (!layer || !first || path.has(name)) continue;
      const follows = first.baseGlyph === part;
      const own = follows ? shift * (first.xScale ?? 1) : 0;
      const advanceWidth = follows && layer.advanceWidth === from ? to : layer.advanceWidth;
      this.replace(name, { ...moved(layer, own, part, shift), advanceWidth });
      if (follows) {
        path.add(name);
        this.moveUsers(name, own, layer.advanceWidth, advanceWidth, path);
        path.delete(name);
      }
    }
  }

  setSides(name: string, { lsb, rsb }: Sides, bounds: Pick<BoundingBox, "xMin" | "xMax"> | null = spacingBounds(this.current, name, this.masterId)): void {
    const layer = masterDrawing(this.current, name, this.masterId);
    if (!bounds || !layer) return;
    const shift = lsb === undefined ? 0 : lsb - bounds.xMin;
    this.place(name, { shift, advanceWidth: rsb === undefined ? layer.advanceWidth + shift : bounds.xMax + shift + rsb });
  }
}

/** Sets left and/or right sidebearings of a glyph immutably. */
export function setSidebearings(
  project: FontProject,
  glyphName: string,
  sides: Sides,
  masterId = defaultMasterId(project),
  users?: PartUsers
): FontProject {
  const edit = new SpacingEdit(project, masterId, users);
  edit.setSides(glyphName, sides);
  return edit.project;
}

/** Sets advance width of a glyph immutably. */
export function setAdvanceWidth(project: FontProject, glyphName: string, width: number, masterId = defaultMasterId(project), users?: PartUsers): FontProject {
  return placeGlyph(project, glyphName, { shift: 0, advanceWidth: width }, masterId, users);
}
