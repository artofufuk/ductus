/** What Illustrator is asked for and told: calls of the script that runs inside it, see packages/host-jsx. */
import type {
  BlendMode,
  FontVerticalMetrics,
  GlyphContour,
  Gradient,
  IllustratorDocumentStatus,
  IllustratorDrawing,
  IllustratorPath,
  IllustratorPathPoint
} from "@ductus/shared";
import type { Matrix } from "@ductus/font-engine";
import { callHost, isRunningInIllustrator } from "./cep";
import type { PartsAnswer, WriteParts } from "./font-data";

export type PulledArtboard = {
  glyphName: string;
  /** Changes with the artwork; give it back as `known` to skip the artboard while it is the same. */
  key: string;
} & ({ advanceWidthPt: number; drawing: IllustratorDrawing; isUnread?: boolean } | { unchanged: true } | { pending: true });

export async function getIllustratorStatus(): Promise<IllustratorDocumentStatus> {
  if (!isRunningInIllustrator()) {
    return {
      connected: false,
      appVersion: "Standalone",
      documentName: "KesitSans-Master.ai",
      artboardName: "A",
      selectionCount: 0,
      layers: ["Master_Regular", "Master_Bold", "Ductus_Metrics"],
      guidesFound: {
        baseline: 0,
        xHeight: 520,
        capHeight: 720,
        ascender: 800,
        descender: -200
      }
    };
  }
  return callHost<IllustratorDocumentStatus>("getStatus");
}

export async function pullSelectionFromIllustrator(
  unitsPerEm: number,
  descender = -200
): Promise<IllustratorDrawing> {
  return callHost<IllustratorDrawing>("pullSelection", { unitsPerEm, descender });
}

export interface DocumentSignature {
  /** Changes with every edit that changes the font; empty while the kerning preview is in front. */
  sig: string;
  /** A large document is looked at in parts, and this was not the last one. */
  pending?: boolean;
  /** What the active document is known by, and all open ones. */
  document?: string;
  open?: string[];
}

/** `budgetMs` is how long Illustrator may stand still for it. */
export async function getDocumentSignatureFromIllustrator(budgetMs?: number): Promise<DocumentSignature> {
  return callHost<DocumentSignature>("getDocumentSignature", { budgetMs });
}

/** A letter for its artboard, with the box of its outline. */
export interface WrittenGlyph {
  glyphName: string;
  contours: GlyphContour[];
  advanceWidth: number;
  room?: Pick<GlyphRoom, "left" | "right" | "top" | "bottom">;
  /** What was done to the outline that the artboard has, for a letter that somebody has drawn on meanwhile. Null when no matrix says it. */
  move: Matrix | null;
}

export async function replaceOutlinesInIllustrator(opts: {
  glyphs: WrittenGlyph[];
  unitsPerEm: number;
  descender: number;
  layerName?: string;
}): Promise<{ replaced: number; isCrowded?: boolean; refused?: string[]; reason?: string }> {
  return callHost<{ replaced: number; isCrowded?: boolean; refused?: string[]; reason?: string }>("replaceOutlines", opts);
}

/** Where artwork reaches, in units from the origin of the glyph. The artboard is made to show all of it. */
export interface GlyphRoom {
  /** Of the whole font, above and below the baseline, so that all artboards of a row are as high. */
  above: number;
  below: number;
  /** Of the glyph; below the baseline `bottom` is positive. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface DrawnGlyphs {
  drawn: number;
  artboards: number;
  /** Glyphs that found no place in the document, and the reason. */
  left: string[];
  reason: string;
}

export async function drawGlyphsInIllustrator(opts: {
  /** Without contours only the artboard changes, and what is drawn on it stays. */
  glyphs: { glyphName: string; advanceWidth: number; contours?: GlyphContour[]; room: GlyphRoom }[];
  metrics: FontVerticalMetrics;
  layerName?: string;
  /** The document was made for this font and has nothing else in it. */
  isNew?: boolean;
  /** Shows all artboards when done. */
  isLast: boolean;
}): Promise<DrawnGlyphs> {
  return callHost<DrawnGlyphs>("drawGlyphs", opts);
}

/** Shows the layer of one master and hides those of the others, see the host. */
export async function showMasterInIllustrator(opts: { layerName: string; more: string[]; masterLayers: string[] }): Promise<{ hidden: string[] }> {
  return callHost<{ hidden: string[] }>("showMaster", opts);
}

/** Letters of other masters behind those on the artboards, in parts of which the first clears the last ones. */
export async function showBehindInIllustrator(opts: { glyphs: { glyphName: string; contours: GlyphContour[] }[]; isFirst: boolean; unitsPerEm: number; descender: number }): Promise<{ shown: number }> {
  return callHost<{ shown: number }>("showBehind", opts);
}

export async function removeMasterLayerInIllustrator(layerName: string): Promise<{ removed: boolean }> {
  return callHost<{ removed: boolean }>("removeMasterLayer", { layerName });
}

/** Pathfinder > Add, Object > Path > Outline Stroke and Object > Path > Simplify. */
export type PathCommand = "unite" | "outlineStroke" | "simplify";

export async function runPathCommandInIllustrator(opts: {
  command: PathCommand;
  glyphs: { glyphName: string; contours: GlyphContour[] }[];
  unitsPerEm: number;
  descender: number;
}): Promise<{ changed: number; unread?: number; refused?: string[]; reason?: string }> {
  return callHost<{ changed: number; unread?: number; refused?: string[]; reason?: string }>("runPathCommand", opts);
}

export interface DocumentFontData {
  document: string;
  data: string;
  /** Names of all artboards. */
  artboards: string[];
}

export async function readFontDataFromIllustrator(): Promise<DocumentFontData> {
  const { document, data, artboards, length, reading } = await callHost<DocumentFontData & { length?: number; reading?: number }>("readFontData");
  // That of a large font comes in pieces
  const pieces = [data];
  for (let at = data.length; length !== undefined && at < length; at += pieces[pieces.length - 1].length) {
    const next = await callHost<{ data: string }>("readFontData", { from: at, reading });
    if (!next.data) throw new Error("The font data of the document could not be read");
    pieces.push(next.data);
  }
  return { document, data: pieces.join(""), artboards };
}

/** What the document in front is known by. */
export async function documentNameFromIllustrator(): Promise<string> {
  return (await callHost<DocumentFontData>("readFontData", { isNameOnly: true })).document;
}

/** Puts parts of the data of a large font into the document; see FontParts. */
export async function writeFontPartsToIllustrator(document: string, opts: Parameters<WriteParts>[0]): Promise<PartsAnswer> {
  return (await callHost<{ answer: PartsAnswer }>("writeFontParts", { document, ...opts })).answer;
}

export async function writeFontDataToIllustrator(opts: {
  document: string;
  data: string;
}): Promise<{ written: boolean }> {
  return callHost<{ written: boolean }>("writeFontData", opts);
}

export interface ActiveIllustratorGlyph {
  glyphName: string | null;
  advanceWidth?: number;
  lsb?: number | null;
  rsb?: number | null;
  hasArtwork?: boolean;
  autoFit?: boolean;
}

export function focusExistingGlyphArtboardInIllustrator(glyphName: string): void {
  if (!isRunningInIllustrator() || !glyphName) return;
  const safe = JSON.stringify(glyphName).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  window.__adobe_cep__?.evalScript(
    `(function(){try{if(!app.documents.length)return;var d=app.activeDocument;for(var i=0;i<d.artboards.length;i++){if(d.artboards[i].name===${safe}){d.artboards.setActiveArtboardIndex(i);var r=d.artboards[i].artboardRect;d.activeView.centerPoint=[(r[0]+r[2])/2,(r[1]+r[3])/2];return;}}}catch(e){}})()`
  );
}

export async function getActiveGlyphFromIllustrator(
  unitsPerEm = 1000
): Promise<ActiveIllustratorGlyph> {
  return callHost<ActiveIllustratorGlyph>("getActiveGlyph", { unitsPerEm });
}

export async function setAutoFitInIllustrator(enabled: boolean): Promise<{ enabled: boolean }> {
  return callHost<{ enabled: boolean }>("setAutoFit", { enabled });
}

export async function previewVariableGlyphInIllustrator(opts: {
  glyphName: string;
  unitsPerEm: number;
  descender: number;
  contours: GlyphContour[];
}): Promise<{ rendered: number }> {
  return callHost<{ rendered: number }>("previewVariableGlyph", opts);
}

/** The key of artwork that the panel has just drawn and need not read back. */
export const TRUSTED_KEY = "drawn";
/** How long Illustrator may stand still for one part of a large font. */
const READING_MS = 400;
/** Cap on serialized path text per pull batch so older CEP runtimes do not stall. */
const READING_CHARS = 250_000;

/** A path as the host script writes it: anchor, left and right handle and 1 for a smooth point, seven numbers each. */
interface FlatPath {
  closed: boolean;
  fill?: string;
  gradient?: Gradient;
  blend?: BlendMode;
  points: number[];
}

function unpackPath({ closed, fill, gradient, blend, points }: FlatPath): IllustratorPath {
  const pathPoints: IllustratorPathPoint[] = [];
  for (let i = 0; i + 7 <= points.length; i += 7) {
    pathPoints.push({
      anchor: [points[i], points[i + 1]],
      leftDirection: [points[i + 2], points[i + 3]],
      rightDirection: [points[i + 4], points[i + 5]],
      pointType: points[i + 6] ? "smooth" : "corner"
    });
  }
  return { closed, ...(fill && { fill }), ...(gradient && { gradient }), ...(blend && { blend }), pathPoints };
}

export async function pullArtboardsFromIllustrator(opts: {
  unitsPerEm: number;
  descender?: number;
  /** The layer of the master on the artboards, and those of the others. */
  layerName?: string;
  otherLayers?: string[];
  known?: Record<string, string>;
  /** The last answer had artboards pending, and this is for those. */
  isMore?: boolean;
  /** Nobody has asked for it: a document without a font has no artboards then. */
  isLooking?: boolean;
}): Promise<{ artboards: PulledArtboard[]; pending: number }> {
  const { artboards, pending } = await callHost<{ artboards: PulledArtboard[]; pending?: number }>("pullArtboards", { ...opts, budgetMs: READING_MS, budgetChars: READING_CHARS });
  for (const artboard of artboards) {
    if (!("drawing" in artboard)) continue;
    artboard.drawing.paths = artboard.drawing.paths.map((path) => ("points" in path ? unpackPath(path as unknown as FlatPath) : path));
  }
  return { artboards, pending: pending ?? 0 };
}

/** The font has these letters now as they were read. Until then the host does not let a panel draw over them. */
export async function confirmReadingInIllustrator(glyphNames: string[]): Promise<void> {
  await callHost("confirmReading", { glyphNames });
}

export async function createGlyphArtboardsInIllustrator(opts: {
  glyphs: string[];
  metrics: FontVerticalMetrics;
  cellSizePt?: number;
  columns?: number;
}): Promise<{ created: number }> {
  return callHost<{ created: number }>("createGlyphArtboards", opts);
}

export async function newDocumentInIllustrator(opts: { title: string }): Promise<{ document: string }> {
  return callHost<{ document: string }>("newDocument", opts);
}

export async function prepareDocumentInIllustrator(opts: {
  familyName: string;
  layerName?: string;
  /** A document that has no font stays as it is. */
  isLooking?: boolean;
}): Promise<{ createdDoc: boolean; documentName: string; artboardCount: number }> {
  return callHost<{
    createdDoc: boolean;
    documentName: string;
    artboardCount: number;
  }>("prepareDocument", opts);
}

export async function openOrCreateGlyphArtboardInIllustrator(opts: {
  glyphName: string;
  glyphChar?: string;
  metrics: FontVerticalMetrics;
  layerName?: string;
  cellSizePt?: number;
  cellHeightPt?: number;
  advanceWidth?: number;
  contours?: GlyphContour[];
  room?: GlyphRoom;
}): Promise<{ action: "created" | "focused"; glyphName: string; index: number }> {
  return callHost<{ action: "created" | "focused"; glyphName: string; index: number }>("openOrCreateGlyphArtboard", opts);
}

export async function autoFitArtboardsInIllustrator(opts: {
  unitsPerEm: number;
  descender: number;
  padPt?: number;
  gapX?: number;
}): Promise<{ resized: number }> {
  return callHost<{ resized: number }>("autoFitArtboards", opts);
}

export async function pushGlyphToIllustrator(payload: {
  name: string;
  unitsPerEm: number;
  descender?: number;
  layerName?: string;
  contours: GlyphContour[];
}): Promise<{ createdContours: number; groupName: string }> {
  return callHost<{ createdContours: number; groupName: string }>("pushGlyph", payload);
}

export async function syncGuidesInIllustrator(metrics: {
  unitsPerEm: number;
  ascender: number;
  capHeight: number;
  xHeight: number;
  baseline: number;
  descender: number;
}, onlyStacked = false): Promise<Record<string, number>> {
  return callHost<Record<string, number>>("syncGuides", { ...metrics, onlyStacked });
}

export async function insertLiveTypeSampleInIllustrator(payload: {
  postscriptName: string;
  familyName: string;
  text: string;
}): Promise<{ foundFont: boolean; fontName: string | null }> {
  return callHost<{ foundFont: boolean; fontName: string | null }>("insertLiveTypeSample", payload);
}

export async function deleteGlyphArtboardInIllustrator(opts: {
  glyphName: string;
}): Promise<{ deleted: boolean; glyphName?: string }> {
  return callHost<{ deleted: boolean; glyphName?: string }>("deleteGlyphArtboard", opts);
}

export async function deleteGlyphArtboardsInIllustrator(opts: {
  glyphNames: string[];
}): Promise<{ deleted: string[] }> {
  return callHost<{ deleted: string[] }>("deleteGlyphArtboards", opts);
}
