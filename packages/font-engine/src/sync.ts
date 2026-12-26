/** Bringing what is drawn on Illustrator's artboards into a project. */
import type { FontProject, GlyphContour, GlyphData, IllustratorDrawing } from "@ductus/shared";
import { illustratorDrawingToContours } from "./convert.js";
import { codepointForGlyphName } from "./glyph-names.js";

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

function sameContours(a: GlyphContour[], b: GlyphContour[]): boolean {
  return (
    a.length === b.length &&
    a.every(({ closed, nodes, fill }, i) => {
      const other = b[i];
      return (
        closed === other.closed &&
        fill === other.fill &&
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
    sameContours(a.contours, b.contours) &&
    JSON.stringify(a.sourceDrawing) === JSON.stringify(b.sourceDrawing)
  );
}

function emptySpace(): GlyphData {
  return { name: "space", unicode: 0x20, character: " ", status: "approved", advanceWidth: 260, contours: [], anchors: [], components: [] };
}

/** Illustrator's artboards are not narrower than this, in points; marks without a width have one all the same. */
const NARROWEST = 8;

function drawnGlyph({ glyphName, advanceWidthPt, drawing }: DrawnArtboard, existing: GlyphData | undefined): GlyphData {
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
    status: contours.length > 0 ? "review" : "draft",
    advanceWidth: isNarrower ? own : Math.round(advanceWidthPt * drawing.unitsPerPoint),
    contours,
    sourceDrawing: drawing,
  };
  return existing && sameGlyph(existing, next) ? existing : next;
}

/** Whether a glyph is built from others and was never on an artboard, so that a missing artboard says nothing about it. */
function isComposite({ components, contours, sourceDrawing }: GlyphData): boolean {
  return components.length > 0 && contours.length === 0 && !sourceDrawing;
}

/**
 * Replaces the outlines and advance widths of `project` with those on the
 * artboards. Glyphs whose artboard is gone are removed, apart from the space
 * and composites. Glyphs that did not change stay the same objects.
 */
export function mergeArtboards(project: FontProject, artboards: readonly (DrawnArtboard | UnchangedArtboard | PendingArtboard)[]): SyncResult {
  const glyphs: Record<string, GlyphData> = { space: project.glyphs.space ?? emptySpace() };
  for (const artboard of artboards) {
    const existing = project.glyphs[artboard.glyphName];
    if (!("unchanged" in artboard) && !("pending" in artboard)) glyphs[artboard.glyphName] = drawnGlyph(artboard, existing);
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
    drawnCount: artboards.filter(({ glyphName }) => (glyphs[glyphName]?.contours.length ?? 0) > 0).length,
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
  const glyphs = Object.entries(project.glyphs).map(([name, glyph]): [string, GlyphData] => {
    if (!glyph.sourceDrawing) return [name, glyph];
    return [name, { ...glyph, contours: [], sourceDrawing: ON_ARTBOARD }];
  });
  return { ...project, glyphs: Object.fromEntries(glyphs) };
}
