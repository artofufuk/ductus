/**
 * The font of the panel and the document in Illustrator, which belong together:
 * reads what was drawn, draws what was opened, and goes over to another
 * document or master. Illustrator does one thing at a time, and so does this.
 */
import {
  artboardMasterId,
  contoursBounds,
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
import { readBackup } from "../lib/backup";
import { IllustratorBusy, isRunningInIllustrator, readAutoFitSetting, reloadHost } from "../lib/cep";
import {
  autoFitArtboardsInIllustrator,
  confirmReadingInIllustrator,
  documentNameFromIllustrator,
  drawGlyphsInIllustrator,
  getDocumentSignatureFromIllustrator,
  newDocumentInIllustrator,
  prepareDocumentInIllustrator,
  pullArtboardsFromIllustrator,
  readFontDataFromIllustrator,
  removeMasterLayerInIllustrator,
  showMasterInIllustrator,
  syncGuidesInIllustrator,
  TRUSTED_KEY,
  type DocumentSignature
} from "../lib/illustrator";
import { decodeFontData, FontParts, isSameFont } from "../lib/font-data";
import { roomOf } from "../lib/glyph-metrics";
import { chooseKernMaster } from "../lib/kern-master";
import { layerNameOf, layersFor, layersToRead, withLayerNames } from "../lib/master-layers";
import { mergeReading } from "../lib/merge-reading";
import { pause } from "../lib/slices";
import { isWritingBack, lockedMessage } from "../lib/write-back";
import { activeDrawing, createBlankProject, getActiveGlyphLayer, type StudioAction } from "../state/project-store";
import { FontKeeper, rest } from "./font-keeper";
import { LiveFont } from "./live-font";

const READING_PAUSE_MS = 150;
/** Between two looks at the document, for changes. */
const LOOK_INTERVAL_MS = 1200;
/** How long Illustrator may stand still to tell whether something was drawn. */
const LOOKING_MS = 60;
const LONGEST_LOOK_PAUSE_MS = 4000;
const DRAW_BATCH = 12;
/** A batch has no more points than this, unless a single letter does. */
const DRAW_BATCH_NODES = 1200;

/** What came of drawing a font. */
export interface Drawing {
  drawn: number;
  artboards?: number;
  /** Letters that found no artboard, and why. */
  left?: string[];
  reason?: string;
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
  private openDocuments: string[] = [];
  /** What the artboard of a glyph looked like when the glyph was read from it; a changed glyph has none. */
  private readonly artboardKeys = new WeakMap<GlyphData, string>();
  /** A large font that is still being read: what has come so far, shown when it is whole. */
  private partlyRead: { base: FontProject; read: FontProject; drawnOn: string[] } | null = null;
  private readRetries = 0;

  constructor(
    font: FontProject,
    private readonly dispatch: (action: StudioAction) => void
  ) {
    this.font = font;
    this.keeper = new FontKeeper(() => this.font, this.report);
    this.liveFont = new LiveFont(() => (this.isOpening ? null : this.font), this.report, () => this.keeper.document);
  }

  /** Whether Illustrator has no time for anything that can wait. */
  isBusyNow = (): boolean => this.isSyncing || this.isLoading || this.isSwitching || this.isOpening || isWritingBack();

  report = (message: string): void => this.dispatch({ type: "SET_STATUS", message });

  /** Saves the font in the document. */
  save = async (): Promise<void> => {
    while (this.isSyncing) await pause(100);
    await this.keeper.save();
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

  private async takeOver(document: string, mayBeRenamed: boolean): Promise<void> {
    if (!mayBeRenamed) await this.save().catch(() => {});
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
    this.isSyncing = true;
    try {
      if (newDocument) {
        // What was not saved yet belongs to the document in front now
        await this.keeper.save();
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
      const { artboards, left, reason } = await this.drawBatches(next, drawable, boxes, { layerName, isNew: newDocument });
      // Read back they would be the same, and that takes far longer than drawing them. What found no place stays in the font
      const missing = new Set(left);
      this.trustArtboards(next, drawable.filter(({ name }) => !missing.has(name)));
      this.report(`'${next.familyName}' is on ${artboards} artboards`);
      if (left.length > 0) {
        await showAlert(`${left.length} ${left.length === 1 ? "Glyph Has" : "Glyphs Have"} No Artboard`, `${reason}.\n\nNothing is lost: they are in the font, and only without an artboard. The first are ${left.slice(0, 12).join(", ")}.`, false);
      }
      return { drawn: drawable.length - left.length, artboards, ...(left.length > 0 && { left, reason }), document: this.keeper.document };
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
  ): Promise<{ artboards: number; left: string[]; reason: string }> {
    // As high as the font needs; a single ornament of several ems gets a larger artboard of its own
    const { unitsPerEm } = font.metrics;
    const highest = (by: (box: BoundingBox) => number) => [...boxes.values()].reduce((most, box) => Math.max(most, by(box)), 0);
    const above = Math.min(1.25 * unitsPerEm, highest((box) => box.yMax));
    const below = Math.min(0.6 * unitsPerEm, highest((box) => -box.yMin));
    const outcome = { artboards: 0, left: [] as string[], reason: "" };
    for (let i = 0; i < glyphs.length; ) {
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
      this.report(`Drawing ${i} of ${glyphs.length}`);
    }
    return outcome;
  }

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
    while (this.isSyncing || isWritingBack() || this.partlyRead) await pause(50);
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
    if (this.isSyncing) return;
    this.isSyncing = true;
    try {
      while (isWritingBack()) await pause(100);
      const drawnCount = await this.read(silent);
      this.readRetries = 0;
      if (drawnCount === null) window.setTimeout(() => void this.sync(silent), READING_PAUSE_MS);
      else if (silent) {
        if (drawnCount > 0) this.liveFont.installLater();
      } else if (drawnCount === 0) this.report("No drawn artboards yet");
      else this.report(`Synced ${drawnCount} glyph(s)${(await this.liveFont.install(this.font)).ok ? " · Live font ready" : ""}`);
    } catch (error) {
      if (this.partlyRead) {
        if (error instanceof IllustratorBusy && this.readRetries < 3) {
          this.readRetries++;
          window.setTimeout(() => void this.sync(silent), READING_PAUSE_MS * 2);
          return;
        }
        if (this.partlyRead.read !== this.font) this.show(this.partlyRead.read);
      }
      this.partlyRead = null;
      this.readRetries = 0;
      if (!silent) this.report(messageOf(error));
    } finally {
      this.isSyncing = false;
    }
  };

  /** How many artboards have a drawing, or null while there is more to read, after Illustrator had time for the user. A document without a font is read only when somebody wants it, and not when `isLooking`. */
  private async read(isLooking: boolean): Promise<number | null> {
    const isMore = this.partlyRead !== null;
    if (readAutoFitSetting() && !isMore) {
      const { unitsPerEm, descender } = this.font.metrics;
      await autoFitArtboardsInIllustrator({ padPt: 10, gapX: 24, unitsPerEm, descender }).catch(() => {});
    }
    const start = this.font;
    const known = this.partlyRead?.base === start ? this.partlyRead.read : start;
    const keysKnown: Record<string, string> = {};
    for (const [name, glyph] of Object.entries(known.glyphs)) {
      const key = this.artboardKeys.get(glyph);
      if (key) keysKnown[name] = key;
    }
    const { unitsPerEm, descender } = known.metrics;
    const { artboards, pending } = await pullArtboardsFromIllustrator({ unitsPerEm, descender, ...layersToRead(known), known: keysKnown, isMore, isLooking });

    const { project: synced, drawnCount, changed, keys } = mergeReading(start, known, this.font, artboards);
    for (const [name, key] of keys) if (synced.glyphs[name]) this.artboardKeys.set(synced.glyphs[name], key);
    const drawnOn = [...(this.partlyRead?.base === start ? this.partlyRead.drawnOn : []), ...artboards.flatMap((own) => ("isUnread" in own && own.isUnread && keys.has(own.glyphName) ? [own.glyphName] : []))];
    if (pending > 0) {
      this.partlyRead = { base: this.font, read: synced, drawnOn };
      this.report(`Reading ${artboards.length - pending} of ${artboards.length}`);
      return null;
    }
    this.partlyRead = null;
    if (changed || synced !== this.font) this.show(synced);
    if (drawnOn.length > 0) await confirmReadingInIllustrator(drawnOn);
    return drawnCount;
  }

  /** Loads the font of the document in front, and looks again and again whether something has changed there. Returns what stops it. */
  watch(): () => void {
    void this.begin().catch(() => {});
    void import("../lib/live-font").then((m) => m.pruneOldLiveFonts(30)).catch(() => {});
    let isAsking = false;
    let nextAsk = 0;
    const interval = window.setInterval(async () => {
      // A busy Illustrator answers late; asking again meanwhile only makes a queue
      if (this.isSyncing || this.isLoading || this.partlyRead || isAsking || Date.now() < nextAsk) return;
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
    return () => window.clearInterval(interval);
  }

  private async begin(): Promise<void> {
    // Nobody looks at the document before its font is here, or it would be read twice at once
    this.isLoading = true;
    try {
      await reloadHost();
      await prepareDocumentInIllustrator({ familyName: this.font.familyName, layerName: layerNameOf(this.font, this.font.activeMasterId), isLooking: true });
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
      if (isWritingBack() || this.isSyncing) return null;
      look = await getDocumentSignatureFromIllustrator(LOOKING_MS);
    }
    return look;
  }

  private async follow({ sig, document, open = [] }: DocumentSignature): Promise<void> {
    if (!sig || sig === this.lastSignature || isWritingBack()) return;
    this.lastSignature = sig;
    if (document && document !== this.keeper.document) {
      // Saved under a (new) name, and not another document
      const isRenamed = !open.includes(this.keeper.document) && !this.openDocuments.includes(document) && open.length === this.openDocuments.length;
      try {
        await this.loadFontOf(document, isRenamed);
      } catch (error) {
        // Not yet: once more with the next look
        this.lastSignature = "";
        throw error;
      }
    }
    this.openDocuments = open;
    await this.sync(true);
  }
}

/** The boxes of all letters that are drawn, or of those in `names`. */
function boxesOf(font: FontProject, names?: readonly string[]): Map<string, BoundingBox> {
  const wanted = names && new Set(names);
  return new Map(
    Object.values(font.glyphs).flatMap((glyph) => {
      const drawing = activeDrawing(font, glyph);
      const box = hasOutline(drawing) && (!wanted || wanted.has(glyph.name)) ? contoursBounds(outlineOf(drawing)) : null;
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
