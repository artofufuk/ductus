/** Bringing what is drawn on Illustrator's artboards into a project. */
import { verticalFields } from "@ductus/compiler";
import type { FontProject, GlyphContour, GlyphData, IllustratorDrawing } from "@ductus/shared";
import { illustratorDrawingToContours } from "./convert.js";
import { hasOutline, withOutline } from "./packed-glyph.js";
import { isPart } from "./part-names.js";
import { codepointForGlyphName } from "./glyph-names.js";
import { defaultLayer, defaultMasterId } from "./interpolation/masters.js";

/** A glyph artboard as the host script reads it. */
export interface DrawnArtboard {
  glyphName: string;
  advanceWidthPt: number;
  drawing: IllustratorDrawing;
}

/** An artboard that shows what the project has already. */
export interface UnchangedArtboard {
  glyphName: string;
  unchanged: true;
}

/** An artboard that is there but has not been read yet, as in a large font. */
export interface PendingArtboard {
  glyphName: string;
  pending: true;
}

export interface SyncResult {
  /** The project given, itself, when nothing on the artboards is new. */
  project: FontProject;
  /** How many artboards have an outline. */
  drawnCount: number;
  changed: boolean;
}

/** Whether two outlines are the same, point by point. */
export function hasSameContours(a: GlyphContour[], b: GlyphContour[]): boolean {
  return (
    a.length === b.length &&
    a.every(({ closed, nodes, fill, gradient, blend }, i) => {
      const other = b[i];
      return (
        closed === other.closed &&
        fill === other.fill &&
        blend === other.blend &&
        JSON.stringify(gradient) === JSON.stringify(other.gradient) &&
        nodes.length === other.nodes.length &&
        nodes.every((node, k) => {
          const { x, y, inX, inY, outX, outY, degree, smooth } = other.nodes[k];
          return (
            node.x === x &&
            node.y === y &&
            node.inX === inX &&
            node.inY === inY &&
            node.outX === outX &&
            node.outY === outY &&
            node.degree === degree &&
            Boolean(node.smooth) === Boolean(smooth)
          );
        })
      );
    })
  );
}

function sameGlyph(a: GlyphData, b: GlyphData): boolean {
  return (
    a.unicode === b.unicode &&
    a.character === b.character &&
    a.status === b.status &&
    a.advanceWidth === b.advanceWidth &&
    hasSameContours(a.contours, b.contours) &&
    JSON.stringify(a.sourceDrawing) === JSON.stringify(b.sourceDrawing)
  );
}

function emptySpace(): GlyphData {
  return { name: "space", unicode: 0x20, character: " ", status: "approved", advanceWidth: 260, contours: [], anchors: [], components: [] };
}

/** Illustrator's artboards are not narrower than this, in points; marks without a width have one all the same. */
const NARROWEST = 8;

function drawnGlyph({ glyphName, advanceWidthPt, drawing }: DrawnArtboard, existing: GlyphData | undefined, masterId: string | null): GlyphData {
  if (masterId !== null) return drawnInMaster({ glyphName, advanceWidthPt, drawing }, existing, masterId);
  const contours = drawing.paths.length > 0 ? illustratorDrawingToContours(drawing, true) : [];
  const unicode = existing?.unicode ?? codepointForGlyphName(glyphName);
  const character = unicode !== null ? String.fromCodePoint(unicode) : existing?.character;
  const own = existing?.advanceWidth ?? NaN;
  const isNarrower = advanceWidthPt <= NARROWEST + 0.01 && own / drawing.unitsPerPoint < NARROWEST;
  const next: GlyphData = {
    anchors: [],
    components: [],
    // Metrics keys, further code points, notes and the layers of other masters are not on the artboard.
    ...existing,
    name: glyphName,
    unicode,
    ...(character !== undefined && { character }),
    // A part of letters is none itself
    ...(!existing && isPart(glyphName) && { export: false }),
    status: contours.length > 0 ? (existing?.status === "approved" ? "approved" : "review") : "draft",
    advanceWidth: isNarrower ? own : Math.round(advanceWidthPt * drawing.unitsPerPoint),
    contours,
    sourceDrawing: drawing,
  };
  return existing && sameGlyph(existing, next) ? existing : next;
}

/** An artboard of a master other than the default one. A letter that is new begins in this master, and is empty in the others. */
function drawnInMaster(artboard: DrawnArtboard, existing: GlyphData | undefined, masterId: string): GlyphData {
  const layer = existing?.layers?.[masterId];
  const known: GlyphData | undefined = existing && { ...existing, ...(layer ?? { ...defaultLayer(existing), contours: [] }), layers: undefined };
  const { advanceWidth, contours, status, sourceDrawing, ...drawn } = drawnGlyph(artboard, known, null);
  if (existing && !layer && contours.length === 0) return existing.sourceDrawing ? existing : { ...existing, ...(sourceDrawing && { sourceDrawing }) };
  const next: GlyphData = {
    ...drawn,
    ...(existing ? defaultLayer(existing) : { advanceWidth, contours: [], anchors: [], components: [] }),
    status: existing?.status ?? status,
    ...(sourceDrawing && { sourceDrawing }),
    layers: { ...existing?.layers, [masterId]: { ...(layer && verticalFields(layer)), advanceWidth, contours, anchors: layer?.anchors ?? existing?.anchors ?? [], components: layer?.components ?? [] } },
  };
  const isSame = existing && layer && layer.advanceWidth === advanceWidth && hasSameContours(layer.contours, contours) && JSON.stringify(existing.sourceDrawing) === JSON.stringify(sourceDrawing);
  return isSame ? existing : next;
}

/** The master whose letters are on the artboards. */
export function artboardMasterId(project: FontProject): string {
  const { artboardMasterId: id, masters } = project;
  return id !== undefined && masters.some((master) => master.id === id) ? id : defaultMasterId(project);
}

/** Whether a glyph is built from others and was never on an artboard, so that a missing artboard says nothing about it. */
function isComposite(glyph: GlyphData): boolean {
  return glyph.components.length > 0 && !hasOutline(glyph) && !glyph.sourceDrawing;
}

/**
 * Replaces the outlines and advance widths of `project` with those on the
 * artboards. Glyphs whose artboard is gone are removed, apart from the space
 * and composites. Glyphs that did not change stay the same objects.
 */
export function mergeArtboards(project: FontProject, artboards: readonly (DrawnArtboard | UnchangedArtboard | PendingArtboard)[]): SyncResult {
  const onArtboards = artboardMasterId(project);
  const other = onArtboards === defaultMasterId(project) ? null : onArtboards;
  const glyphs: Record<string, GlyphData> = { space: project.glyphs.space ?? emptySpace() };
  for (const artboard of artboards) {
    const existing = project.glyphs[artboard.glyphName];
    if (!("unchanged" in artboard) && !("pending" in artboard)) glyphs[artboard.glyphName] = drawnGlyph(artboard, existing, other);
    else if (existing) glyphs[artboard.glyphName] = existing;
  }
  for (const [name, glyph] of Object.entries(project.glyphs)) {
    // One whose drawing came from an artboard goes with it; others never had one, as in a font that was opened
    if (!glyphs[name] && (isComposite(glyph) || !glyph.sourceDrawing)) glyphs[name] = glyph;
  }
  const names = Object.keys(glyphs);
  const changed = names.length !== Object.keys(project.glyphs).length || names.some((name) => glyphs[name] !== project.glyphs[name]);
  return {
    project: changed ? { ...project, glyphs } : project,
    drawnCount: artboards.filter(({ glyphName }) => ((other === null ? glyphs[glyphName] : glyphs[glyphName]?.layers?.[other])?.contours.length ?? 0) > 0).length,
    changed,
  };
}

/** Stands in for the drawing of a glyph that has an artboard. */
const ON_ARTBOARD: IllustratorDrawing = { origin: [0, 0], unitsPerPoint: 1, yDown: false, paths: [] };

/** `glyph` after its outline was drawn on an artboard, which from then on holds it. */
export function onArtboard(glyph: GlyphData): GlyphData {
  return { ...glyph, sourceDrawing: ON_ARTBOARD };
}

/**
 * The project without what the artboards hold: the drawings, and the outlines
 * that come from them. With the artboards, mergeArtboards() makes it whole.
 */
export function withoutDrawings(project: FontProject): FontProject {
  const isDefault = artboardMasterId(project) === defaultMasterId(project);
  const glyphs: Record<string, GlyphData> = {};
  for (const [name, glyph] of Object.entries(project.glyphs)) glyphs[name] = glyph.sourceDrawing ? withoutDrawing(glyph, isDefault) : glyph;
  return { ...project, glyphs };
}

/** The same object as long as the glyph is the same, so that what did not change can be told by the object. */
function withoutDrawing(glyph: GlyphData, isDefault: boolean): GlyphData {
  const known = undrawn.get(glyph);
  if (known?.isDefault === isDefault) return known.glyph;
  // The artboards have one master only, and the others are nowhere else than here
  const own: GlyphData = { ...(isDefault ? withOutline(glyph, []) : glyph), sourceDrawing: ON_ARTBOARD };
  undrawn.set(glyph, { isDefault, glyph: own });
  return own;
}

const undrawn = new WeakMap<GlyphData, { isDefault: boolean; glyph: GlyphData }>();
