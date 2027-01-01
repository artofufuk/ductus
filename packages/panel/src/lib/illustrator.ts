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
import { pause } from "./slices";

export type PulledArtboard = {
  glyphName: string;
  /** Changes with the artwork; give it back as `known` to skip the artboard while it is the same. */
  key: string;
} & ({ advanceWidthPt: number; drawing: IllustratorDrawing; isUnread?: boolean } | { unchanged: true; /** Why it could not be read. */ reason?: string } | { pending: true });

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

/** Letters of other masters behind those on the artboards. The first part clears all that was there, others only what was there for the same letters and for those that are `gone`. */
export async function showBehindInIllustrator(opts: { glyphs: { glyphName: string; contours: GlyphContour[] }[]; gone?: string[]; isFirst: boolean; unitsPerEm: number; descender: number }): Promise<{ shown: number }> {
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

/** What to read, and how much of it at once. */
export interface PullRequest {
  unitsPerEm: number;
  descender?: number;
  /** The layer of the master on the artboards, and those of the others. */
  layerName?: string;
  otherLayers?: string[];
  /** The keys of what the panel has. Left out once `names` have come: from there on the host knows them. */
  known?: Record<string, string>;
  /** The last answer had artboards pending, and this is for those. */
  isMore?: boolean;
  /** Nobody has asked for it: a document without a font has no artboards then. */
  isLooking?: boolean;
  /** The document that the first part came from. */
  document?: string;
  /** How long Illustrator may stand still. */
  budgetMs?: number;
}

/** One part of the artboards. */
export interface PulledPart {
  artboards: PulledArtboard[];
  /** How many are still to be read. */
  pending: number;
  /** How much of the artwork was looked at, from 0 to 1, as long as no letter was read. */
  share?: number;
  /** All artboards that are letters, with the first part that has any. */
  names?: string[];
  /** Artboards with a drawing and no name of a letter: how many, and what the first are called. */
  unnamedCount?: number;
  unnamed?: string[];
  /** The document was changed since the last part, and it has to be begun anew. */
  isOver?: boolean;
  /** Another document is in front now. */
  isElsewhere?: boolean;
  /** This is no document with a font. */
  isNoFont?: boolean;
}

export async function pullPartFromIllustrator(opts: PullRequest): Promise<PulledPart> {
  const part = await callHost<PulledPart>("pullArtboards", opts);
  for (const artboard of part.artboards) {
    if (!("drawing" in artboard)) continue;
    artboard.drawing.paths = artboard.drawing.paths.map((path) => ("points" in path ? unpackPath(path as unknown as FlatPath) : path));
  }
  return part;
}

/** How long Illustrator may stand still for the first part of a reading, in which a small font is whole, and for each further one. */
export const FIRST_PART_MS = 800;
export const PART_MS = 250;
/** Between two parts, for the user to go on. */
export const PART_PAUSE_MS = 100;
const MOST_BEGINNINGS = 5;

/** All artboards, for an MCP client. */
export async function pullArtboardsFromIllustrator(opts: PullRequest): Promise<{ artboards: PulledArtboard[] }> {
  for (let beginnings = 0; beginnings < MOST_BEGINNINGS; beginnings++) {
    const artboards: PulledArtboard[] = [];
    let hasNames = false;
    for (let isMore = false; ; isMore = true) {
      const part = await pullPartFromIllustrator({ ...opts, ...(!hasNames && { known: {} }), isMore, budgetMs: isMore ? PART_MS : FIRST_PART_MS });
      if (part.isOver) break;
      artboards.push(...part.artboards);
      if (part.pending === 0) return { artboards };
      hasNames ||= part.names !== undefined;
      await pause(PART_PAUSE_MS);
    }
  }
  throw new Error("The document changes all the time. Try again in a moment");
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

/** The fixed places of the usual letters, `[row, column]` by their names, and how many rows there are; see lib/chart. */
export interface Chart {
  seats: Record<string, readonly [number, number]>;
  rows: number;
}

/** Puts all letters into the places of the chart, and those that it does not have below it in the given order. `reason` says why nothing was moved. */
export async function arrangeArtboardsInIllustrator(opts: { chart: Chart; order: readonly string[]; unitsPerEm: number; descender: number }): Promise<{ moved: number; reason: string }> {
  return callHost<{ moved: number; reason: string }>("arrangeArtboards", opts);
}

/** Takes away the artboards of as many as `count` of `names`, in that order, whose letters stay in the font. Those with anything else on them stay. */
export async function putAwayArtboardsInIllustrator(opts: { names: readonly string[]; count: number; /** Of all masters. */ layers: readonly string[]; unitsPerEm: number; descender: number }): Promise<{ gone: string[] }> {
  return callHost<{ gone: string[] }>("putAwayArtboards", opts);
}

/** `full`: the document has no room for another artboard, for the reason given. */
export interface OpenedArtboard {
  action: "created" | "focused" | "full";
  /** The document made for the first letter when the panel was opened on Home. */
  newDocument?: string;
  glyphName: string;
  index: number;
  reason?: string;
}

export async function openOrCreateGlyphArtboardInIllustrator(opts: {
  familyName?: string;
  glyphName: string;
  glyphChar?: string;
  metrics: FontVerticalMetrics;
  layerName?: string;
  cellSizePt?: number;
  cellHeightPt?: number;
  advanceWidth?: number;
  contours?: GlyphContour[];
  room?: GlyphRoom;
  /** Without it a new artboard goes after the last one. */
  chart?: Chart;
}): Promise<OpenedArtboard> {
  return callHost<OpenedArtboard>("openOrCreateGlyphArtboard", opts);
}

export async function autoFitArtboardsInIllustrator(opts: {
  unitsPerEm: number;
  descender: number;
  padPt?: number;
  gapX?: number;
  /** How long Illustrator may stand still. When that is not enough the answer is `pending`, and it has to be asked again. */
  budgetMs?: number;
}): Promise<{ resized: number; pending?: boolean; share?: number }> {
  return callHost<{ resized: number; pending?: boolean; share?: number }>("autoFitArtboards", opts);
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
