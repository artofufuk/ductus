/**
 * Edits that begin with what was measured: a stem gets a width and not an
 * offset, and an outline so many nodes or contours. Nodes and contours change
 * in every master alike, as long as the masters have the same points.
 */
import { contoursBounds, correctDirection, deleteNode, flattenContour, hasOutline, masterLayer, measureStems, outlineOf, roundContours, splitSegment, transformContours, transformGlyphs, type StemWidths } from "@ductus/font-engine";
import type { FontProject, GlyphContour, GlyphLayer } from "@ductus/shared";
import { activeDrawing } from "../state/project-store";
import { offsetContourAnisotropic } from "./offset-contour";

export type StemKind = keyof StemWidths;

/** So often the weight is corrected. An offset moves slanted lines and corners less far than it says. */
const MOST_TRIES = 6;

/** Outlines whose upright or level strokes are `wanted` units wide, as closely as it goes. Null for one without such strokes. */
export function withStem(contours: GlyphContour[], kind: StemKind, wanted: number): GlyphContour[] | null {
  const was = measureStems(contours)[kind];
  if (was === null || wanted <= 0) return null;
  if (was === wanted) return contours;
  const turned = correctDirection(contours);
  const at = (offset: number) => roundContours(offsetContourAnisotropic(turned, kind === "vertical" ? offset : 0, kind === "horizontal" ? offset : 0));
  let best = { contours, off: Math.abs(wanted - was) };
  let [low, high] = [{ offset: 0, width: was }, { offset: (wanted - was) / 2, width: NaN }];
  for (let i = 0; i < MOST_TRIES && best.off > 0; i++) {
    const made = at(high.offset);
    const width = measureStems(made)[kind];
    if (width === null) {
      // Too far: the strokes have run into each other
      high = { offset: (low.offset + high.offset) / 2, width: NaN };
      continue;
    }
    high.width = width;
    if (Math.abs(wanted - width) < best.off) best = { contours: made, off: Math.abs(wanted - width) };
    const slope = (high.width - low.width) / (high.offset - low.offset);
    const next = Number.isFinite(slope) && slope > 0.1 ? high.offset + (wanted - high.width) / slope : high.offset + (wanted - high.width) / 2;
    [low, high] = [high, { offset: next, width: NaN }];
  }
  return best.contours;
}

/** The font with the strokes of these letters `by` units wider. Letters without such strokes stay, and are not counted. */
export function withStems(project: FontProject, names: readonly string[], kind: StemKind, by: number): { project: FontProject; changed: number } {
  let changed = 0;
  const next = transformGlyphs(
    project,
    names.filter((name) => project.glyphs[name] && hasOutline(activeDrawing(project, project.glyphs[name]))),
    {
      reshape: (contours) => {
        const was = measureStems(contours)[kind];
        const made = was === null ? null : withStem(contours, kind, Math.max(1, was + by));
        if (!made || made === contours) return contours;
        changed++;
        return made;
      }
    },
    { masterId: project.activeMasterId }
  );
  return { project: changed > 0 ? next : project, changed };
}

/** The masters in which a letter has the same contours with as many nodes each as in the active one, that one first. */
export function alikeMasters(project: FontProject, name: string): string[] {
  const { activeMasterId } = project;
  const shape = (masterId: string) => masterLayer(project, name, masterId)?.contours.map(({ closed, nodes }) => `${closed}${nodes.length}`).join() ?? "";
  const own = shape(activeMasterId);
  return own === "" ? [] : [activeMasterId, ...project.masters.map(({ id }) => id).filter((id) => id !== activeMasterId && shape(id) === own)];
}

/** Whether other masters have an outline of this letter that cannot go along. */
export const hasOtherShapes = (project: FontProject, name: string): boolean => {
  const alike = new Set(alikeMasters(project, name));
  return project.masters.some(({ id }) => !alike.has(id) && (masterLayer(project, name, id)?.contours.length ?? 0) > 0);
};

/** `project` with the contours of a letter changed in each of `masterIds`. */
function reshaped(project: FontProject, name: string, masterIds: readonly string[], change: (contours: GlyphContour[], masterId: string) => GlyphContour[]): FontProject {
  return masterIds.reduce((font, masterId) => transformGlyphs(font, [name], { reshape: (contours) => change(contours, masterId) }, { masterId }), project);
}

const contoursIn = (project: FontProject, name: string, masterId: string): GlyphContour[] => (masterLayer(project, name, masterId) as GlyphLayer).contours;

/** How long each segment is, about. */
const segmentLengths = ({ closed, nodes }: GlyphContour): number[] =>
  nodes.slice(0, closed ? undefined : -1).map((node, i) => {
    const next = nodes[(i + 1) % nodes.length];
    return Math.hypot(node.outX - node.x, node.outY - node.y) + Math.hypot(next.inX - node.outX, next.inY - node.outY) + Math.hypot(next.x - next.inX, next.y - next.inY);
  });

function distanceTo(line: readonly (readonly [number, number])[], [x, y]: readonly [number, number]): number {
  let nearest = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [[x0, y0], [x1, y1]] = [line[i], line[i + 1]];
    const length = (x1 - x0) ** 2 + (y1 - y0) ** 2;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / length));
    nearest = Math.min(nearest, Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0)));
  }
  return nearest;
}

const STEPS = 12;
/** `contour` from the node before `index` to the one after it, as a line. */
function around({ closed, nodes }: GlyphContour, index: number, count: number): (readonly [number, number])[] {
  const n = nodes.length;
  const own = Array.from({ length: count + 1 }, (_, i) => nodes[(index - 1 + i + n) % n]);
  const line = flattenContour({ closed: false, nodes: own }, STEPS);
  return closed && line.length === 0 ? [] : line.map((point) => [point[0], point[1]] as const);
}

/** How far the outline moves, at most, when a node is taken out. */
export function damageOf(contour: GlyphContour, index: number): number {
  const before = around(contour, index, 2);
  const after = around(deleteNode(contour, index), index % (contour.nodes.length - 1), 1);
  if (before.length < 2 || after.length < 2) return Infinity;
  return Math.max(...before.map((point) => distanceTo(after, point)));
}

/** A closed contour needs an area. */
const LEAST_NODES = 3;
/** Upper bound on nodes created in a single edit so mistyped numbers do not stall the panel. */
export const MAX_NODES = 2000;

export interface NodeEdit {
  project: FontProject;
  /** Nodes that were added, or taken out when below 0. */
  changed: number;
  /** How far the outline has moved, at most, in units. */
  moved: number;
}

/**
 * A letter with more or fewer nodes. New ones halve the longest segments and move
 * nothing. The ones that are missed least go first, in all masters alike; the ends
 * of an open path stay.
 */
export function withNodeCount(project: FontProject, name: string, count: number): NodeEdit {
  const masters = alikeMasters(project, name);
  // The letter alone, for every step copies the list of the glyphs
  let font: FontProject = { ...project, glyphs: { [name]: project.glyphs[name] } };
  let [changed, moved] = [0, 0];
  const total = () => contoursIn(font, name, masters[0]).reduce((sum, { nodes }) => sum + nodes.length, 0);
  if (masters.length === 0) return { project, changed, moved };
  const current = total();
  const target = count > current ? Math.min(Math.max(current, MAX_NODES), Math.round(count)) : Math.max(0, Math.round(count));
  for (let now = current; now < target; now++, changed++) {
    let longest = { contour: -1, segment: 0, length: 0 };
    contoursIn(font, name, masters[0]).forEach((contour, c) => segmentLengths(contour).forEach((length, segment) => length > longest.length && (longest = { contour: c, segment, length })));
    if (longest.contour < 0) break;
    font = reshaped(font, name, masters, (contours) => contours.map((contour, c) => (c === longest.contour ? splitSegment(contour, longest.segment, 0.5) : contour)));
  }
  for (let now = total(); now > target; now--, changed--) {
    let least = { contour: -1, node: 0, damage: Infinity };
    const all = masters.map((masterId) => contoursIn(font, name, masterId));
    all[0].forEach(({ closed, nodes }, c) => {
      if (nodes.length <= LEAST_NODES) return;
      for (let node = closed ? 0 : 1; node < nodes.length - (closed ? 0 : 1); node++) {
        const damage = Math.max(...all.map((contours) => damageOf(contours[c], node)));
        if (damage < least.damage) least = { contour: c, node, damage };
      }
    });
    if (least.contour < 0) break;
    font = reshaped(font, name, masters, (contours) => contours.map((contour, c) => (c === least.contour ? deleteNode(contour, least.node) : contour)));
    moved = Math.max(moved, least.damage);
  }
  return { project: changed === 0 ? project : { ...project, glyphs: { ...project.glyphs, [name]: font.glyphs[name] } }, changed, moved };
}

/** A new contour: a copy of one that is there, or a simple shape. */
export type NewContour = { copyOf: number } | "rectangle" | "ellipse";

/** The part of an em that a new contour is large, or a copy lies away from the first one. */
const NEW_SIZE = 0.12;
const COPY_OFFSET = 0.05;
/** Handles of a quarter of a circle. */
const ROUND = 0.5523;

function shapeAt(kind: "rectangle" | "ellipse", x: number, y: number, radius: number): GlyphContour {
  const r = Math.round(radius);
  if (kind === "rectangle") return { closed: true, nodes: [[-r, -r], [r, -r], [r, r], [-r, r]].map(([dx, dy]) => ({ x: x + dx, y: y + dy, inX: x + dx, inY: y + dy, outX: x + dx, outY: y + dy, degree: 1 as const })) };
  const h = Math.round(radius * ROUND);
  return {
    closed: true,
    nodes: [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([cos, sin]) => {
      const [px, py] = [x + cos * r, y + sin * r];
      return { x: px, y: py, inX: px + sin * h, inY: py - cos * h, outX: px - sin * h, outY: py + cos * h, degree: 3 as const, smooth: true };
    })
  };
}

export function withContour(project: FontProject, name: string, what: NewContour): FontProject {
  const alike = alikeMasters(project, name);
  const { unitsPerEm } = project.metrics;
  // A letter without an outline gets its first one in the master that is worked on
  const masters = alike.length > 0 ? alike : [project.activeMasterId];
  return reshaped(project, name, masters, (contours) => {
    if (typeof what === "object") {
      const offset = Math.round(unitsPerEm * COPY_OFFSET);
      return contours[what.copyOf] ? [...contours, ...transformContours([contours[what.copyOf]], [1, 0, 0, 1, offset, offset])] : contours;
    }
    const box = contoursBounds(contours) ?? { xMin: 0, xMax: unitsPerEm * 0.6, yMin: 0, yMax: unitsPerEm * 0.7 };
    return [...contours, shapeAt(what, Math.round((box.xMin + box.xMax) / 2), Math.round((box.yMin + box.yMax) / 2), (unitsPerEm * NEW_SIZE) / 2)];
  });
}

export const withoutContour = (project: FontProject, name: string, index: number): FontProject => reshaped(project, name, alikeMasters(project, name), (contours) => contours.filter((_, i) => i !== index));

/** Of the master that is worked on. */
export function contoursOf(project: FontProject, name: string): GlyphContour[] {
  const glyph = project.glyphs[name];
  return glyph ? outlineOf(activeDrawing(project, glyph)) : [];
}

