/**
 * The font of the panel and the document in Illustrator, which belong together:
 * reads what was drawn, draws what was opened, and goes over to another
 * document or master. Illustrator does one thing at a time, and so does this.
 */
import {
  artboardMasterId,
  contoursBounds,
  createOutlineResolver,
  defaultMasterId,
  hasOutline,
  masterLayer,
  onArtboard,
  outlineOf,
  removeMaster,
  type BoundingBox
} from "@ductus/font-engine";
import type { FontProject, FontVerticalMetrics, GlyphData } from "@ductus/shared";
import { askUser, messageOf, reasonOf, showAlert } from "../lib/alert";
import { keepBackup, readBackup } from "../lib/backup";
import { IllustratorBusy, isRunningInIllustrator, readAutoFitSetting, reloadHost, showSheetIfHidden } from "../lib/cep";
import {
  arrangeArtboardsInIllustrator,
  autoFitArtboardsInIllustrator,
  confirmReadingInIllustrator,
  documentNameFromIllustrator,
  drawGlyphsInIllustrator,
  getDocumentSignatureFromIllustrator,
  newDocumentInIllustrator,
  prepareDocumentInIllustrator,
  FIRST_PART_MS,
  PART_MS,
  PART_PAUSE_MS,
  pullPartFromIllustrator,
  putAwayArtboardsInIllustrator,
  readFontDataFromIllustrator,
  removeMasterLayerInIllustrator,
  showMasterInIllustrator,
  syncGuidesInIllustrator,
  TRUSTED_KEY,
  type DocumentSignature,
  type OpenedArtboard
} from "../lib/illustrator";
import { chartOf } from "../lib/chart";
import { decodeFontData, encodeProject, FontParts, isSameFont } from "../lib/font-data";
import { roomOf } from "../lib/glyph-metrics";
import { chooseKernMaster } from "../lib/kern-master";
import { drawableLetters, lettersByNeed } from "../lib/letters";
import { layerNameOf, layersFor, layersToRead, withLayerNames } from "../lib/master-layers";
import { mergeReading } from "../lib/merge-reading";
import { openArtboardOf } from "../lib/new-glyph";
import { pause } from "../lib/slices";
import { isWritingBack, lockedMessage } from "../lib/write-back";
import { activeDrawing, createBlankProject, getActiveGlyphLayer, isDrawn, type StudioAction } from "../state/project-store";
import type { GlyphSlot } from "../views/GlyphsView";
import { ArtboardReading, namingNote } from "./artboard-reading";
import { FontKeeper, rest } from "./font-keeper";
import { LiveFont } from "./live-font";

/** What Illustrator answers while no document is open. */
const NO_DOCUMENT = "empty";
/** Between two looks at the document, for changes. */
const LOOK_INTERVAL_MS = 1200;
/** How long Illustrator may stand still to tell whether something was drawn. */
const LOOKING_MS = 60;
const LONGEST_LOOK_PAUSE_MS = 4000;
const DRAW_BATCH = 12;
/** A batch has no more points than this, unless a single letter does. */
const DRAW_BATCH_NODES = 1200;
/** So many artboards are taken away while Illustrator stands still. */
const PUT_AWAY_BATCH = 60;
/** So many letters make room for one, which may be wider than each of them. */
const MOST_FOR_ONE = 8;

/** What came of drawing a font. */
export interface Drawing {
  drawn: number;
  artboards?: number;
  /** Letters that found no artboard, and why. */
  left?: string[];
  reason?: string;
  /** Somebody has stopped it before all had an artboard. */
  isStopped?: boolean;
  document?: string;
  note?: string;
}

/** The heights that the guides show. */
export const metricsOnArtboards = (font: FontProject): FontVerticalMetrics => font.masters.find(({ id }) => id === artboardMasterId(font))?.metrics ?? font.metrics;

const UNREADABLE =
  "The kerning, features and names in this document are damaged, or were saved by a later version of Ductus. Do you want to begin anew with the letters on the artboards? They take the place of what is there. With No the document keeps its data, and what you change in the panel is not saved in it.";

export class ArtboardSession {
  /** The font as the panel shows it, or is about to. */
  font: FontProject;
  /** A font is being opened. */
  isOpening = false;
  readonly keeper: FontKeeper;
  readonly liveFont: LiveFont;

  private isSyncing = false;
  /** The font of the document is being read, of a large one for seconds. */
  private isLoading = false;
  private isSwitching = false;
  private lastSignature = "";
  private firstDocument = "";
  /** The font that the panel began with while no document was open, until there is one. */
  private fontOfHome: FontProject | null = null;
  /** What all open documents are known by, as of the last look. */
  openDocuments: string[] = [];
  /** What the artboard of a glyph looked like when the glyph was read from it; a changed glyph has none. */
  private readonly artboardKeys = new WeakMap<GlyphData, string>();
  /** The artboards that are being read, and the timer for the next part of them. */
  private reading: ArtboardReading | null = null;
  private nextPart = 0;
  /** Why the last reading did not bring all that is on the artboards, or null. */
  private missed: string | null = null;
  /** Somebody wanted to have a document read that is not in front any more, or was saved under another name. */
  private isCutOff = false;
  private isStopped = false;
  /** When each letter was worked on last, for those to make room that nobody needs. */
  private readonly usedAt = new Map<string, number>();
  private uses = 0;

  constructor(
    font: FontProject,
    private readonly dispatch: (action: StudioAction) => void
  ) {
    this.font = font;
    this.keeper = new FontKeeper(() => this.font, this.report);
    this.liveFont = new LiveFont(() => (this.isOpening ? null : this.font), this.report, () => this.keeper.document);
  }

  /** Whether Illustrator has no time for anything that can wait. */
  isBusyNow = (): boolean => this.isSyncing || this.isLoading || this.isSwitching || this.isOpening || this.reading !== null || isWritingBack();

  /** With `canStop` the message has a button that calls stop(). */
  report = (message: string, canStop = false): void => this.dispatch({ type: "SET_STATUS", message, ...(canStop && { stop: this.stop }) });

  documentName = (): string => this.keeper.document;

  /** Whoever opens a font or puts letters on artboards comes to an end as soon as possible. */
  stop = (): void => {
    this.isStopped = true;
  };

  /** Whether somebody has asked for that since the work began. */
  get hasStopped(): boolean {
    return this.isStopped;
  }

  /** Work begins that can be stopped. */
  beginStoppable(): void {
    this.isStopped = false;
  }

  /** Saves the font in the document, which has to wait until all of it is read. */
  save = async (): Promise<void> => {
    while (this.isSyncing || this.reading) await pause(100);
    await this.keeper.save();
  };

  /**
   * Waits until the font has everything: edits of the panel are on the artboards,
   * and what was drawn there is read. Throws when Illustrator does not let it
   * be read, for whoever would save half of it.
   */
  upToDate = async (): Promise<void> => {
    if (!isRunningInIllustrator()) return;
    await this.settle();
    // Somebody may have gone on to another document since the last look
    const look = await this.look();
    // Without one the font in the panel is all there is
    if (look?.sig === NO_DOCUMENT) return;
    if (look) await this.follow(look);
    await this.settle();
    await this.sync(true);
    await this.settle();
    if (this.missed !== null) throw new Error(this.missed);
  };

  /** Shows a font that differs from the last one only in what the artboards have. */
  private show(font: FontProject): void {
    this.font = font;
    this.dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: font });
  }

  /** Goes over to the font of `document`: what it has saved, or a new one. */
  private async loadFontOf(document: string, mayBeRenamed: boolean): Promise<void> {
    this.isLoading = true;
    try {
      await this.takeOver(document, mayBeRenamed);
    } finally {
      this.isLoading = false;
    }
  }

  /** What was edited while no document was open belongs to none, and would be gone once the panel shows another font. */
  private keepFontOfHome(): void {
    const { font, fontOfHome } = this;
    this.fontOfHome = null;
    if (!fontOfHome || font === fontOfHome || isSameFont(font, fontOfHome)) return;
    keepBackup(`${font.familyName || "Font"} without a document ${new Date().toISOString().slice(0, 16)}`, encodeProject(font));
    void showAlert("Your Last Font Is Kept", `"${font.familyName}" was edited while no document was open, and the panel shows another font now. Recover Project… in the menu of the panel opens it.`, false);
  }

  private async takeOver(document: string, mayBeRenamed: boolean): Promise<void> {
    this.stopReading();
    if (!mayBeRenamed) await this.save().catch(() => {});
    this.keepFontOfHome();
    const { document: inFront, data, artboards } = await readFontDataFromIllustrator();
    // Somebody has gone on to another document meanwhile, and this is what that one has
    if (inFront !== document) throw new Error("Another document is in front");
    const hasOurGlyphs = artboards.some((name) => this.font.glyphs[name]);
    if (mayBeRenamed && hasOurGlyphs) this.keeper.hasNothing();
    else {
      const large = await FontParts.read(data, rest).catch(() => null);
      const own = large?.project ?? decodeFontData(data);
      const copy = await recovered(document, data, own, artboards);
      // Data that is damaged, or from a later version: a new font must not take its place unasked
      const isUnreadable = data !== "" && !own && !copy && !(await askUser("Font Data Could Not Be Read", UNREADABLE));
      const stored = copy ?? own ?? createBlankProject();
      const loaded = { ...stored, activeMasterId: artboardMasterId(stored) };
      this.font = loaded;
      if (isUnreadable) this.keeper.leavesAlone(loaded);
      else if (copy) this.keeper.hasNothing();
      else this.keeper.hasSaved(loaded, large?.parts ?? null);
      this.dispatch({ type: "LOAD_PROJECT", project: loaded });
      chooseKernMaster("");
    }
    this.keeper.document = document;
    const { font } = this;
    if (artboards.length > 0) await syncGuidesInIllustrator(metricsOnArtboards(font), true).catch(() => {});
  }

  /** Takes over a font and draws it, or the letters of `names`, a few at a time so that Illustrator stays responsive. */
  async draw(font: FontProject, names?: readonly string[], newDocument = false): Promise<Drawing> {
    // It begins with the default master on the artboards
    const next = { ...withLayerNames(font), activeMasterId: defaultMasterId(font), artboardMasterId: undefined };
    if (!isRunningInIllustrator()) {
      this.dispatch({ type: "COMMIT_PROJECT", project: next, message: `Received '${next.familyName}'` });
      return { drawn: 0, note: "The panel runs outside Illustrator; the project was taken over." };
    }
    while (this.isSyncing || this.isLoading) await pause(50);
    // Whoever opens a font has begun already, and may have been stopped since
    if (!this.isOpening) this.beginStoppable();
    this.isSyncing = true;
    this.stopReading();
    try {
      if (newDocument) {
        // What was not saved yet belongs to the document in front now
        await this.keeper.save();
        this.keepFontOfHome();
        await newDocumentInIllustrator({ title: next.familyName });
      }
      const layerName = layerNameOf(next, next.activeMasterId);
      await prepareDocumentInIllustrator({ familyName: next.familyName, layerName });
      if (next.masters.length > 1) await showMasterInIllustrator(layersFor(next, next.activeMasterId));
      this.keeper.document = await documentNameFromIllustrator();
      this.keeper.hasNothing();
      this.font = next;
      // Edit > Undo does not lead to the font of another document
      this.dispatch(newDocument ? { type: "LOAD_PROJECT", project: next } : { type: "COMMIT_PROJECT", project: next });
      chooseKernMaster("");

      const boxes = boxesOf(next, names);
      const drawable = [...boxes.keys()].map((name) => next.glyphs[name]);
      const { artboards, left, reason, isStopped } = await this.drawBatches(next, drawable, boxes, { layerName, isNew: newDocument });
      this.trustDrawn(next, drawable, left);
      this.report(isStopped ? `Stopped. ${drawable.length - left.length} of ${drawable.length} glyphs are on artboards, and the others are in the font` : `'${next.familyName}' is on ${artboards} artboards`);
      if (left.length > 0 && !isStopped) {
        await showAlert(`${left.length} ${left.length === 1 ? "Glyph Has" : "Glyphs Have"} No Artboard`, `${reason}.\n\nNothing is lost: they are in the font, and only without an artboard. The first are ${left.slice(0, 12).join(", ")}.`, false);
      }
      return { drawn: drawable.length - left.length, artboards, ...(left.length > 0 && { left, reason }), ...(isStopped && { isStopped }), document: this.keeper.document };
    } catch (error) {
      this.report("Could not draw glyphs");
      throw error;
    } finally {
      this.isSyncing = false;
      // Learns at once what the artboards look like, or the first edit after this would be taken for a part of it
      window.setTimeout(() => void this.sync(true), 0);
    }
  }

  private async drawBatches(
    font: FontProject,
    glyphs: readonly GlyphData[],
    boxes: ReadonlyMap<string, BoundingBox>,
    { layerName, isNew }: { layerName: string; isNew: boolean }
  ): Promise<{ artboards: number; left: string[]; reason: string; isStopped: boolean }> {
    // As high as the font needs; a single ornament of several ems gets a larger artboard of its own
    const { unitsPerEm } = font.metrics;
    const highest = (by: (box: BoundingBox) => number) => [...boxes.values()].reduce((most, box) => Math.max(most, by(box)), 0);
    const above = Math.min(1.25 * unitsPerEm, highest((box) => box.yMax));
    const below = Math.min(0.6 * unitsPerEm, highest((box) => -box.yMin));
    const outcome = { artboards: 0, left: [] as string[], reason: "", isStopped: false };
    for (let i = 0; i < glyphs.length; ) {
      if (this.isStopped) {
        outcome.isStopped = true;
        outcome.left.push(...glyphs.slice(i).map(({ name }) => name));
        // The window shows what there is
        if (i > 0) await drawGlyphsInIllustrator({ glyphs: [], metrics: font.metrics, layerName, isNew, isLast: true });
        break;
      }
      const batch: { name: string; advanceWidth: number; contours: GlyphData["contours"] }[] = [];
      for (let nodes = 0; i < glyphs.length && batch.length < DRAW_BATCH; i++) {
        const { advanceWidth, contours } = getActiveGlyphLayer(font, glyphs[i]);
        nodes += contours.reduce((sum, contour) => sum + contour.nodes.length, 0);
        if (batch.length > 0 && nodes > DRAW_BATCH_NODES) break;
        batch.push({ name: glyphs[i].name, advanceWidth, contours });
      }
      const { artboards, left, reason } = await drawGlyphsInIllustrator({
        glyphs: batch.map(({ name, advanceWidth, contours }) => ({ glyphName: name, advanceWidth, contours, room: { ...roomOf(boxes.get(name)), above, below } })),
        metrics: font.metrics,
        layerName,
        isNew,
        isLast: i >= glyphs.length
      });
      outcome.artboards = artboards;
      outcome.left.push(...left);
      outcome.reason = reason || outcome.reason;
      this.report(`Drawing ${i} of ${glyphs.length}`, i < glyphs.length);
    }
    return outcome;
  }

  /** Read back they would be the same, and that takes far longer than drawing them. What found no place, `left`, stays in the font. */
  private trustDrawn(font: FontProject, drawable: readonly GlyphData[], left: readonly string[]): void {
    const missing = new Set(left);
    this.trustArtboards(font, drawable.filter(({ name }) => !missing.has(name)));
  }

  /**
   * Goes to the artboard of a letter, or makes one. In a document that takes no
   * more, letters that nobody has worked on for the longest time make room: they
   * stay in the font, and only their artboards go.
   */
  openArtboard = async (slot: GlyphSlot, project: FontProject): Promise<OpenedArtboard & { putAway: string[] }> => {
    const { document } = this.keeper;
    this.use(slot.name);
    const putAway: string[] = [];
    let opened = await openArtboardOf(slot, project);
    if (opened.newDocument) {
      // Follow the new document without loading a blank font over the first letter.
      this.keeper.document = opened.newDocument;
      this.keeper.hasNothing();
      this.firstDocument = opened.newDocument;
      this.fontOfHome = null;
      // The artboards of other letters were in a document that is closed. Without one here they would count as deleted
      const placed = Object.values(this.font.glyphs).filter(({ sourceDrawing }) => sourceDrawing).map(({ name }) => name);
      if (placed.length > 0) this.show(changed(this.font, placed, withoutDrawing));
    }
    while (opened.action === "full" && putAway.length < MOST_FOR_ONE) {
      await this.settle();
      // Somebody may have gone to another document in the meantime, where nothing has to make room
      if (this.keeper.document !== document || (await documentNameFromIllustrator()) !== document) throw new Error("Another document is in front now");
      const gone = await this.whileSyncing(() => this.putAway(this.leastNeeded(slot.name), 1));
      if (gone.length === 0) break;
      putAway.push(...gone);
      opened = await openArtboardOf(slot, project);
    }
    return { ...opened, putAway };
  };

  /** Somebody works on a letter. */
  use = (name: string): void => {
    this.usedAt.set(name, ++this.uses);
  };

  /** Letters on artboards, first those that make room before others: not worked on, and the least common ones. */
  private leastNeeded(except: string): string[] {
    const { glyphs } = this.font;
    const names = lettersByNeed(Object.values(glyphs).filter(({ name, sourceDrawing }) => sourceDrawing && name !== except)).reverse();
    return names.map((name, i) => ({ name, i, used: this.usedAt.get(name) ?? 0 })).sort((a, b) => a.used - b.used || a.i - b.i).map(({ name }) => name);
  }

  private async whileSyncing<T>(work: () => Promise<T>): Promise<T> {
    this.isSyncing = true;
    this.stopReading();
    try {
      return await work();
    } finally {
      this.isSyncing = false;
      window.setTimeout(() => void this.sync(true), 0);
    }
  }

  /**
   * Takes artboards away and keeps their letters in the font. The font says first
   * that the letters have none: a missing artboard of a letter that has one means
   * that somebody has deleted the letter.
   */
  private async putAway(names: readonly string[], count: number): Promise<string[]> {
    const before = this.font;
    const candidates = names.filter((name) => before.glyphs[name]?.sourceDrawing);
    const { unitsPerEm, descender } = metricsOnArtboards(before);
    const layers = [...new Set(before.masters.flatMap((master) => [layerNameOf(before, master.id), ...(master.moreLayers ?? [])]))];
    this.show(changed(before, candidates, withoutDrawing));
    let gone: string[] = [];
    try {
      ({ gone } = await putAwayArtboardsInIllustrator({ names: candidates, count, layers, unitsPerEm, descender }));
    } finally {
      const isGone = new Set(gone);
      this.show(
        changed(this.font, candidates.filter((name) => !isGone.has(name)), (glyph, name) => {
          const drawing = before.glyphs[name]?.sourceDrawing;
          if (!drawing) return glyph;
          const own = Object.create(Object.getPrototypeOf(glyph) as object, Object.getOwnPropertyDescriptors(glyph)) as GlyphData;
          own.sourceDrawing = drawing;
          return own;
        })
      );
    }
    return gone;
  }

  /** Puts other letters of the font on the artboards, in the place of those that are there. */
  changeLetters = async (names: readonly string[]): Promise<void> => {
    if (!isRunningInIllustrator() || this.isOpening) return;
    this.isOpening = true;
    this.beginStoppable();
    try {
      // What is on the artboards comes into the font before they go
      await this.upToDate();
      const { drawn, kept, left, reason, isStopped } = await this.whileSyncing(() => this.replaceLetters(names));
      await this.keeper.save();
      const total = drawableLetters(this.font).length;
      this.report(isStopped ? `Stopped with ${drawn} glyphs on artboards. All ${total} are in the font` : `${drawn + kept} of ${total} glyphs are on artboards`);
      if (left.length > 0 && !isStopped) await showAlert(`${left.length} ${left.length === 1 ? "Glyph Has" : "Glyphs Have"} No Artboard`, `${reason}.\n\nNothing is lost: they are in the font, and only without an artboard.`, false);
    } catch (error) {
      this.report("The glyphs could not be changed");
      await showAlert("The Glyphs Could Not Be Changed", `${reasonOf(error)} Nothing is lost: all glyphs are in the font.`);
    } finally {
      this.isOpening = false;
    }
  };

  private async replaceLetters(names: readonly string[]): Promise<{ drawn: number; kept: number; left: string[]; reason: string; isStopped: boolean }> {
    const wanted = new Set(names);
    const others = Object.values(this.font.glyphs).filter(({ name, sourceDrawing }) => sourceDrawing && !wanted.has(name)).map(({ name }) => name);
    let kept = 0;
    for (let i = 0; i < others.length && !this.isStopped; i += PUT_AWAY_BATCH) {
      const part = others.slice(i, i + PUT_AWAY_BATCH);
      kept += part.length - (await this.putAway(part, part.length)).length;
      this.report(`Making room: ${Math.min(i + PUT_AWAY_BATCH, others.length)} of ${others.length}`, true);
    }
    const next = withLayerNames(this.font);
    const boxes = boxesOf(next, names.filter((name) => next.glyphs[name] && !next.glyphs[name].sourceDrawing));
    const drawable = [...boxes.keys()].map((name) => next.glyphs[name]);
    const { left, reason, isStopped } = await this.drawBatches(next, drawable, boxes, { layerName: layerNameOf(next, artboardMasterId(next)), isNew: false });
    this.trustDrawn(next, drawable, left);
    // A document has one artboard at least, so the last one could not go before
    if (kept > 0 && !isStopped) kept -= (await this.putAway(others, kept)).length;
    return { drawn: drawable.length - left.length, kept, left, reason, isStopped: isStopped || this.isStopped };
  }

  /** Puts the artboards of all letters in the order of the alphabet, with a place for those that are still to come. */
  arrange = async (): Promise<void> => {
    if (!isRunningInIllustrator()) return this.report("Artboards are arranged in Illustrator.");
    try {
      await this.settle();
      const { font } = this;
      const { unitsPerEm, descender } = metricsOnArtboards(font);
      const { moved, reason } = await this.whileSyncing(() => arrangeArtboardsInIllustrator({ chart: chartOf(font), order: lettersByNeed(Object.values(font.glyphs).filter(({ sourceDrawing }) => sourceDrawing)), unitsPerEm, descender }));
      if (reason) await showAlert("The Artboards Were Not Arranged", `${reasonOf(reason)} They stand where they were.`, false);
      else this.report(moved > 0 ? `Arranged ${moved} artboard(s). Edit > Undo in Illustrator brings them back` : "The artboards are arranged already");
    } catch (error) {
      await showAlert("The Artboards Could Not Be Arranged", reasonOf(error));
    }
  };

  /** `glyphs` of `font` have artboards that show them as they are; those that `mayTrust` leaves out are read. */
  private trustArtboards(font: FontProject, glyphs: readonly GlyphData[], mayTrust: (font: FontProject, name: string) => boolean = () => true): void {
    const placed = { ...font, glyphs: { ...font.glyphs, ...Object.fromEntries(glyphs.map((glyph) => [glyph.name, onArtboard(glyph)])) } };
    for (const { name } of glyphs) if (mayTrust(placed, name)) this.artboardKeys.set(placed.glyphs[name], TRUSTED_KEY);
    this.show(placed);
  }

  deleteMaster = async (masterId: string): Promise<void> => {
    const before = this.font;
    const gone = before.masters.find(({ id }) => id === masterId);
    if (!gone || masterId === defaultMasterId(before)) return;
    if (before.activeMasterId === masterId) await this.showMaster(defaultMasterId(before));
    const next = removeMaster(isRunningInIllustrator() ? this.font : { ...before, activeMasterId: defaultMasterId(before) }, masterId);
    this.dispatch({ type: "COMMIT_PROJECT", project: next, message: `Deleted ${gone.name}` });
    if (isRunningInIllustrator()) await removeMasterLayerInIllustrator(layerNameOf(before, masterId)).catch(() => {});
  };

  /**
   * Puts the letters of a master on the artboards, each master on a layer of its
   * own. After an edit in the panel, `isRedrawn`, the artboards are not read before.
   */
  showMaster = async (masterId: string, isRedrawn = false): Promise<void> => {
    if (!isRunningInIllustrator()) {
      this.dispatch({ type: "SET_ACTIVE_MASTER", masterId });
      chooseKernMaster(masterId);
      return;
    }
    if (this.isSwitching) return;
    this.isSwitching = true;
    try {
      // The last strokes of the master that is in front belong to it
      await this.settle();
      if (!isRedrawn) {
        await this.sync(true);
        await this.settle();
      }
      this.isSyncing = true;
      if (!(await this.changeMaster(masterId))) return;
    } catch (error) {
      // The font still has the last one on the artboards
      await showMasterInIllustrator(layersFor(this.font, artboardMasterId(this.font))).catch(() => {});
      await showAlert("The Master Could Not Be Shown", reasonOf(error));
    } finally {
      this.isSyncing = false;
      this.isSwitching = false;
    }
    void this.sync(true);
  };

  private async settle(): Promise<void> {
    while (this.isSyncing || isWritingBack() || this.reading) await pause(50);
  }

  /** False when the font does not have the master. */
  private async changeMaster(masterId: string): Promise<boolean> {
    const from = withLayerNames(this.font);
    const target = from.masters.find(({ id }) => id === masterId);
    if (!target) return false;
    const leavingId = artboardMasterId(from);
    const { hidden } = await showMasterInIllustrator(layersFor(from, masterId));
    const next = {
      ...from,
      activeMasterId: masterId,
      artboardMasterId: masterId === defaultMasterId(from) ? undefined : masterId,
      masters: from.masters.map((master) => (master.id === leavingId && leavingId !== masterId ? { ...master, moreLayers: hidden } : master))
    };
    const locked: string[] = [];
    const onBoards = Object.values(next.glyphs).filter(({ sourceDrawing }) => sourceDrawing);
    for (let i = 0; i < onBoards.length; i += DRAW_BATCH) {
      const glyphs = onBoards.slice(i, i + DRAW_BATCH).map((glyph) => {
        const layer = masterLayer(next, glyph.name, masterId);
        const contours = layer && layer.contours.length > 0 ? layer.contours : undefined;
        return { glyphName: glyph.name, advanceWidth: layer?.advanceWidth ?? glyph.advanceWidth, contours, room: roomOf(contoursBounds(contours ?? [])) };
      });
      const { left = [] } = await drawGlyphsInIllustrator({ glyphs, metrics: target.metrics, layerName: layerNameOf(from, masterId), isLast: false });
      locked.push(...left);
      if (onBoards.length > DRAW_BATCH) this.report(`Drawing ${Math.min(i + DRAW_BATCH, onBoards.length)} of ${onBoards.length}`);
    }
    const leaving = from.masters.find(({ id }) => id === leavingId);
    const isSameHeight = (["ascender", "descender", "capHeight", "xHeight"] as const).every((key) => target.metrics[key] === leaving?.metrics[key]);
    if (!isSameHeight) await syncGuidesInIllustrator(target.metrics);
    // Those without an outline are read: what is on the layer belongs to the font
    const isLeft = new Set(locked);
    this.trustArtboards(next, onBoards, (font, name) => !isLeft.has(name) && (masterLayer(font, name, masterId)?.contours.length ?? 0) > 0);
    chooseKernMaster(masterId);
    this.report(locked.length > 0 ? `${target.name}. ${lockedMessage(locked)}` : target.name);
    return true;
  }

  /** Reads what was drawn. When `silent`, only the letters in the panel tell that something has come. */
  sync = async (silent = false): Promise<void> => {
    if (!isRunningInIllustrator()) {
      if (!silent) this.report("Sync reads glyph artboards in Illustrator.");
      return;
    }
    // Whoever asks while it is being read is told at the end
    if (this.reading && !silent) this.reading.isAsked = true;
    if (this.isSyncing) return;
    window.clearTimeout(this.nextPart);
    this.isSyncing = true;
    const reading = (this.reading ??= new ArtboardReading(this.font, !silent));
    try {
      while (isWritingBack()) await pause(100);
      const drawnCount = await this.readPart(reading);
      if (drawnCount === null) this.goOnIn(PART_PAUSE_MS);
      else {
        this.reading = null;
        await this.tellRead(reading, drawnCount);
      }
    } catch (error) {
      this.stumble(reading, error);
    } finally {
      this.isSyncing = false;
    }
  };

  private goOnIn(ms: number): void {
    this.nextPart = window.setTimeout(() => void this.sync(true), ms);
  }

  /** Ends a reading where it is. What was read is in the font. */
  private stopReading(): void {
    const { reading } = this;
    if (!reading) return;
    window.clearTimeout(this.nextPart);
    this.takeIn(reading);
    this.reading = null;
  }

  /** Shows what was read so far. */
  private takeIn(reading: ArtboardReading): void {
    const read = reading.fontFor(this.font);
    if (read === this.font) return;
    this.show(read);
    reading.base = reading.read = read;
  }

  /** An error in the middle of a reading: Illustrator was busy, or something is wrong. It goes on in a moment, with what is missing. */
  private stumble(reading: ArtboardReading, error: unknown): void {
    this.takeIn(reading);
    const isBusy = error instanceof IllustratorBusy;
    // Who has just pressed Sync hears at once what is the matter
    const retryMs = reading.isUnderWay || (isBusy && !reading.isAsked) ? reading.retryAfter(isBusy) : null;
    if (retryMs !== null) {
      if (!isBusy) reading.beginAnew();
      return this.goOnIn(retryMs);
    }
    this.reading = null;
    this.missed = messageOf(error);
    if (reading.isAsked || reading.isUnderWay) this.report(this.missed);
  }

  private async tellRead(reading: ArtboardReading, drawnCount: number): Promise<void> {
    if (drawnCount > 0 && !reading.isAsked) this.liveFont.installLater();
    const [first] = reading.unread;
    this.missed = reading.isCutShort ? "Another document came to the front before all artboards were read" : first ? `${first[0]} could not be read: ${reasonOf(first[1])}` : null;
    if (first) this.report(`${reading.unread.size === 1 ? `${first[0]} was` : `${first[0]} and ${reading.unread.size - 1} more were`} not read: ${reasonOf(first[1])}`);
    if (!reading.isAsked) return;
    const note = namingNote(reading, this.font);
    if (!first) {
      const more = note ? ` · ${note.short}` : "";
      if (drawnCount === 0) this.report(`No drawn artboards yet${more}`);
      else this.report(`Synced ${drawnCount} glyph(s)${more}${(await this.liveFont.install(this.font)).ok ? " · Live font ready" : ""}`);
    }
    if (note?.isMost) void showAlert(note.title, note.message, false);
  }

  /** Reads as much as Illustrator has time for. How many artboards have a drawing, or null while there is more to read. */
  private async readPart(reading: ArtboardReading): Promise<number | null> {
    const { unitsPerEm, descender } = this.font.metrics;
    const budgetMs = reading.isBegun ? PART_MS : FIRST_PART_MS;
    if (readAutoFitSetting() && !reading.isFitted) {
      const { pending, share } = await autoFitArtboardsInIllustrator({ padPt: 10, gapX: 24, unitsPerEm, descender, budgetMs }).catch(() => ({ pending: false, share: 0 }));
      if (pending) return this.waitForMore(reading, share);
    }
    reading.isFitted = true;

    const start = this.font;
    const known = reading.fontFor(start);
    const isMore = reading.isBegun;
    const part = await pullPartFromIllustrator({
      unitsPerEm,
      descender,
      ...layersToRead(known),
      ...(!reading.names && { known: this.keysOf(known) }),
      isMore,
      isLooking: !reading.isAsked,
      document: this.keeper.document,
      budgetMs
    });
    if (part.isNoFont) return 0;
    if (part.isElsewhere) {
      // The next look finds the font of the document that is in front now
      this.lastSignature = "";
      reading.isCutShort = true;
      this.takeIn(reading);
      if (reading.names) this.report(`Read ${reading.count} of ${reading.names.length}. Sync goes on`);
      this.isCutOff = reading.isAsked;
      reading.isAsked = false;
      return 0;
    }
    if (part.isOver) {
      reading.beginAnew();
      return null;
    }
    const artboards = reading.artboardsWith(part);
    if (!artboards) return this.waitForMore(reading, part.share);

    const { project: read, drawnCount, keys } = mergeReading(start, known, this.font, artboards);
    for (const [name, key] of keys) if (read.glyphs[name]) this.artboardKeys.set(read.glyphs[name], key);
    reading.begin();
    reading.base = this.font;
    reading.read = read;
    const isWhole = part.pending === 0;
    reading.count = Math.max(0, artboards.length - part.pending);
    if (!isWhole) this.report(`Reading ${reading.count} of ${artboards.length}`);
    if (isWhole || (reading.fontFor(this.font) !== this.font && reading.isDue())) {
      this.takeIn(reading);
      if (reading.drawnOn.length > 0) await confirmReadingInIllustrator(reading.drawnOn.splice(0));
    }
    if (!isWhole) return null;
    if (reading.unread.size > 0 && !reading.isRepeated) {
      // Most often something was deleted since it was looked at
      reading.isRepeated = true;
      reading.beginAnew();
      return null;
    }
    return drawnCount;
  }

  private waitForMore(reading: ArtboardReading, share = 0): null {
    reading.begin();
    this.report(`Looking at the artwork: ${Math.floor(share * 100)}%`);
    return null;
  }

  /** What the artboards looked like that the letters of `font` were read from. */
  private keysOf(font: FontProject): Record<string, string> {
    const keys: Record<string, string> = {};
    for (const [name, glyph] of Object.entries(font.glyphs)) {
      const key = this.artboardKeys.get(glyph);
      if (key) keys[name] = key;
    }
    return keys;
  }

  /** Loads the font of the document in front, and looks again and again whether something has changed there. Returns what stops it. */
  watch(): () => void {
    void this.begin().catch(() => {});
    void import("../lib/live-font").then((m) => m.pruneOldLiveFonts(30)).catch(() => {});
    void import("../lib/private-files").then((m) => m.removeOldPrivateFiles()).catch(() => {});
    let isAsking = false;
    let nextAsk = 0;
    const interval = window.setInterval(async () => {
      // A busy Illustrator answers late; asking again meanwhile only makes a queue
      if (this.isSyncing || this.reading || this.isLoading || isAsking || Date.now() < nextAsk) return;
      isAsking = true;
      const asked = Date.now();
      let answered = asked;
      try {
        const look = await this.look();
        answered = Date.now();
        if (look) await this.follow(look);
        // It answers again, so it may also take what it has refused before
        if (look && this.keeper.isOverdue) await this.save();
      } catch {
        // Ignore transient busy states while user is mid-drag in Illustrator
      } finally {
        isAsking = false;
        // Illustrator stands still while it answers, longer the larger the font: never for more than a tenth of the time
        nextAsk = Date.now() + Math.min(LONGEST_LOOK_PAUSE_MS, (answered - asked) * 9 + (Date.now() - answered));
      }
    }, LOOK_INTERVAL_MS);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(this.nextPart);
    };
  }

  private async begin(): Promise<void> {
    // Nobody looks at the document before its font is here, or it would be read twice at once
    this.isLoading = true;
    try {
      await reloadHost();
      const prepared = await prepareDocumentInIllustrator({ familyName: this.font.familyName, layerName: layerNameOf(this.font, this.font.activeMasterId), isLooking: true });
      if (!prepared.documentName) {
        this.lastSignature = NO_DOCUMENT;
        this.fontOfHome = this.font;
        return;
      }
      await this.takeOver(await documentNameFromIllustrator(), false);
    } finally {
      this.isLoading = false;
    }
    // Read before the sync, so that the first tick of the timer does not repeat it
    const { sig, open = [] } = await getDocumentSignatureFromIllustrator().catch(() => ({ sig: "", open: [] }));
    this.lastSignature = sig;
    this.openDocuments = open;
    await this.sync(true);
  }

  /** What the document looks like. A document with hundreds of letters is looked at bit by bit, and not while something else goes on. */
  private async look(): Promise<DocumentSignature | null> {
    if (isWritingBack()) return null;
    let look = await getDocumentSignatureFromIllustrator(LOOKING_MS);
    while (look.pending) {
      await pause(LOOKING_MS * 4);
      if (isWritingBack() || this.isSyncing || this.reading) return null;
      look = await getDocumentSignatureFromIllustrator(LOOKING_MS);
    }
    return look;
  }

  private async follow({ sig, document, open = [] }: DocumentSignature): Promise<void> {
    if (!sig || sig === this.lastSignature || isWritingBack()) return;
    this.lastSignature = sig;
    if (sig === NO_DOCUMENT) {
      this.openDocuments = [];
      return;
    }
    // Wait for Illustrator to report the document in front. Earlier it can still be on Home.
    if (this.firstDocument) {
      if (document === this.firstDocument) showSheetIfHidden();
      this.firstDocument = "";
    }
    let isSame = document === this.keeper.document;
    if (document && !isSame) {
      // Saved under a (new) name, and not another document
      const isRenamed = !open.includes(this.keeper.document) && !this.openDocuments.includes(document) && open.length === this.openDocuments.length;
      isSame = isRenamed;
      try {
        await this.loadFontOf(document, isRenamed);
      } catch (error) {
        // Not yet: once more with the next look
        this.lastSignature = "";
        throw error;
      }
    }
    this.openDocuments = open;
    const isWanted = this.isCutOff && isSame;
    this.isCutOff = false;
    await this.sync(!isWanted);
  }
}

/** A letter that stays in the font and has no artboard. */
function withoutDrawing(glyph: GlyphData): GlyphData {
  const own = Object.create(Object.getPrototypeOf(glyph) as object, Object.getOwnPropertyDescriptors(glyph)) as GlyphData;
  delete own.sourceDrawing;
  return own;
}

/** `font` with some of its letters changed, if there are any. */
function changed(font: FontProject, names: readonly string[], change: (glyph: GlyphData, name: string) => GlyphData): FontProject {
  if (names.length === 0) return font;
  const glyphs = { ...font.glyphs };
  for (const name of names) if (glyphs[name]) glyphs[name] = change(glyphs[name], name);
  return { ...font, glyphs };
}

/**
 * The boxes of all letters that are drawn, or of those in `names`, in the order
 * of these. Of one that is made of others, it is the box of these: they are shown
 * behind its artboard, where they are no paths.
 */
function boxesOf(font: FontProject, names?: readonly string[]): Map<string, BoundingBox> {
  const outlineWithParts = createOutlineResolver();
  const wanted = names ? names.flatMap((name) => font.glyphs[name] ?? []) : Object.values(font.glyphs);
  return new Map(
    wanted.flatMap((glyph) => {
      if (!isDrawn(font, glyph)) return [];
      const drawing = activeDrawing(font, glyph);
      const isWhole = hasOutline(drawing) && (drawing.components?.length ?? 0) === 0;
      const box = contoursBounds(isWhole ? outlineOf(drawing) : outlineWithParts(font, glyph.name, font.activeMasterId));
      return box ? [[glyph.name, box] as const] : [];
    })
  );
}

/** After a crash: the copy of the font, if the document that Illustrator brought back has less. */
async function recovered(document: string, data: string, stored: FontProject | null, artboards: readonly string[]): Promise<FontProject | null> {
  const isRecovered = /\[[^\]]+\]/.test(document.split("#")[0]);
  if (data !== "" && !isRecovered) return null;
  const copy = decodeFontData(readBackup(document) ?? "");
  if (!copy || !artboards.some((name) => copy.glyphs[name])) return null;
  if (stored && isSameFont(copy, stored)) return null;
  const question = `Ductus kept a copy of the kerning, features and names of "${copy.familyName}". Do you want to use it with this document?`;
  return (await askUser("Font Data Recovered", question)) ? copy : null;
}
