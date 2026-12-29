/**
 * Puts what was changed in a panel on the artboards: outlines and widths, of one
 * letter or of all. There is one queue per panel. Of a letter that is changed
 * again before its turn only the latest state is drawn, and meanwhile no panel
 * reads the artboards, which would bring the old letters back.
 */
import type { FontProject, GlyphContour, GlyphData, KerningPair } from "@ductus/shared";
import { artboardMasterId, contoursBounds, hasSameOutline, masterLayer, matrixBetween } from "@ductus/font-engine";
import { LARGE_FONT } from "./font-data";
import { reasonOf } from "./alert";
import { IllustratorBusy, isRunningInIllustrator, onWritingElsewhere, tellWriting } from "./cep";
import { roomOf } from "./glyph-metrics";
import { deleteGlyphArtboardsInIllustrator, drawGlyphsInIllustrator, replaceOutlinesInIllustrator, type WrittenGlyph } from "./illustrator";
import { shownLayerName } from "./master-layers";

const DELAY_MS = 120;
const RETRY_MS = 700;
/** Somebody may leave a dialog open for a while. Less than LONGEST_SILENCE_MS, for the other panels to know that it goes on. */
const LONGEST_RETRY_MS = 3000;
/** So often a script may fail that Illustrator does run. */
const MAX_TRIES = 5;
/** Illustrator stands still for each part. It looks through the document for each as well, so they are not too small either. */
const MOST_GLYPHS = 120;
const MOST_NODES = 5000;
/** A panel that was closed while it wrote does not say when it is done. */
const LONGEST_SILENCE_MS = 12_000;

interface PendingOutline {
  contours: readonly GlyphContour[];
  beforeGlyph: GlyphData | undefined;
}

let latest: FontProject | null = null;
let timer: number | null = null;
let isWriting = false;
let failures = 0;
let retryMs = RETRY_MS;
let quietUntil = 0;
/** Letters by name, each with the outline that its artboard has as far as this panel knows. */
const pending = new Map<string, PendingOutline>();
/** Letters removed from the project whose artboards still need to be deleted. */
const pendingDeletes = new Set<string>();
const deleteSnapshots = new Map<string, FontProject>();
/** Letters restored by undo that need their artboards drawn again. */
const pendingRestores = new Set<string>();
/** Those of them that Illustrator is drawing now. What is edited meanwhile is not in that drawing. */
let underWay: ReadonlySet<string> = new Set();
/** Runs when Illustrator's canvas has no room for all artboards. */
let whenCrowded = (): void => {};
/** Runs with a reason when letters could not be put on their artboards. */
let whenRefused = (_reason: string): void => {};
/** Runs with the previous glyph snapshots for letters that Illustrator refused. */
let whenRevertGlyphs = (_glyphs: Record<string, GlyphData | undefined>): void => {};
/** Runs when restored letters could not get an artboard (for example at the 1000-artboard limit). */
let whenUnboarded = (_names: string[]): void => {};
/** Runs when deleting artboards failed permanently so the font keeps the letters and kerning; withLettersBack() makes it whole. */
let whenRollbackDeletes = (_names: string[], _snapshot: FontProject): void => {};

export function onCrowdedCanvas(action: () => void): void {
  whenCrowded = action;
}

export function onRefusedLetters(action: (reason: string) => void): void {
  whenRefused = action;
}

export function onRevertGlyphs(action: (glyphs: Record<string, GlyphData | undefined>) => void): void {
  whenRevertGlyphs = action;
}

export function onUnboardedLetters(action: (names: string[]) => void): void {
  whenUnboarded = action;
}

export function onRollbackDeletes(action: (names: string[], snapshot: FontProject) => void): void {
  whenRollbackDeletes = action;
}

if (typeof window !== "undefined" && isRunningInIllustrator()) onWritingElsewhere((isBusy) => (quietUntil = isBusy ? Date.now() + LONGEST_SILENCE_MS : 0));

/** True while letters are on their way to the artboards, from this panel or another; a sync would bring back the old ones. */
export function isWritingBack(): boolean {
  return timer !== null || isWriting || Date.now() < quietUntil;
}

/** Whether a letter has another outline or width on the artboards in `after`. */
function isRedrawn(before: FontProject, after: FontProject, name: string, masterId: string): boolean {
  if (before.glyphs[name] === after.glyphs[name]) return false;
  const [old, now] = [masterLayer(before, name, masterId), masterLayer(after, name, masterId)];
  return now !== null && (!old || old.advanceWidth !== now.advanceWidth || !hasSameOutline(old, now, Object.is));
}

/** The glyphs that look different on the artboards after a change of the font. */
export function changedOnArtboards(before: FontProject, after: FontProject): string[] {
  const masterId = artboardMasterId(after);
  // Of a large font most letters have no artboard
  const isLarge = Object.keys(after.glyphs).length >= LARGE_FONT;
  return Object.keys(after.glyphs).filter((name) => (!isLarge || after.glyphs[name].sourceDrawing) && isRedrawn(before, after, name, masterId));
}

function writtenGlyph(project: FontProject, name: string, onArtboard: readonly GlyphContour[]): WrittenGlyph | null {
  const layer = masterLayer(project, name, artboardMasterId(project));
  if (!layer) return null;
  const { advanceWidth, contours } = layer;
  const box = contoursBounds(contours);
  return { glyphName: name, contours, advanceWidth, move: matrixBetween(onArtboard, contours), ...(box && { room: { left: box.xMin, right: box.xMax, top: box.yMax, bottom: -box.yMin } }) };
}

/** The next letters of the queue, as many as Illustrator draws in one go. */
function nextPart(project: FontProject): WrittenGlyph[] {
  const part: WrittenGlyph[] = [];
  let nodes = 0;
  for (const [name, entry] of pending) {
    const glyph = writtenGlyph(project, name, entry.contours);
    if (glyph) {
      nodes += glyph.contours.reduce((sum, contour) => sum + contour.nodes.length, 0);
      if (part.length > 0 && nodes > MOST_NODES) break;
      part.push(glyph);
    }
    pending.delete(name);
    if (part.length >= MOST_GLYPHS) break;
  }
  return part;
}

/** What the status line says of letters with something locked in them. */
export function lockedMessage(refused: readonly string[]): string {
  const shown = refused.slice(0, 4).join(", ");
  const more = refused.length > 4 ? ` and ${refused.length - 4} more` : "";
  return refused.length === 1 && !more
    ? `${shown} is locked and stays as it was`
    : `${shown}${more} are locked and stay as they were`;
}

function scheduleRetry(isBusy: boolean): void {
  if (timer === null) timer = window.setTimeout(() => void flush(), retryMs);
  if (isBusy) retryMs = Math.min(LONGEST_RETRY_MS, retryMs * 2);
}

const isAbout = (names: ReadonlySet<string>) => (pair: KerningPair) => names.has(pair.left) || names.has(pair.right);

/** `project` with letters that `snapshot` still has, and their kerning. What was done since then stays. */
export function withLettersBack(project: FontProject, names: readonly string[], snapshot: FontProject): FontProject {
  const back = new Set(names.filter((name) => snapshot.glyphs[name] && !project.glyphs[name]));
  if (back.size === 0) return project;
  const isTheirs = isAbout(back);
  const withPairs = (now: KerningPair[], then: KerningPair[] = []) => [...now, ...then.filter(isTheirs)];
  const mastersThen = new Map(snapshot.masters.map((master) => [master.id, master.kerning]));
  return {
    ...project,
    glyphs: { ...project.glyphs, ...Object.fromEntries([...back].map((name) => [name, snapshot.glyphs[name]])) },
    kerning: withPairs(project.kerning, snapshot.kerning),
    masters: project.masters.map((master) => (mastersThen.get(master.id)?.some(isTheirs) ? { ...master, kerning: withPairs(master.kerning ?? [], mastersThen.get(master.id)) } : master)),
  };
}

async function flush(): Promise<void> {
  timer = null;
  if (isWriting) return;
  isWriting = true;
  try {
    while ((pendingDeletes.size > 0 || pendingRestores.size > 0 || pending.size > 0) && latest) {
      const project = latest;
      if (pendingDeletes.size > 0) {
        const names = [...pendingDeletes];
        tellWriting(true);
        try {
          await deleteGlyphArtboardsInIllustrator({ glyphNames: names });
          for (const name of names) {
            pendingDeletes.delete(name);
            deleteSnapshots.delete(name);
          }
          failures = 0;
          retryMs = RETRY_MS;
        } catch (error) {
          const isBusy = error instanceof IllustratorBusy;
          if (!isBusy && ++failures > MAX_TRIES) {
            failures = 0;
            // Those that were brought back meanwhile are in the font already
            const kept = names.filter((name) => pendingDeletes.has(name));
            const snapshot = kept.length > 0 ? deleteSnapshots.get(kept[0]) : undefined;
            for (const name of names) {
              pendingDeletes.delete(name);
              deleteSnapshots.delete(name);
            }
            if (snapshot) {
              latest = withLettersBack(latest ?? project, kept, snapshot);
              // Some may have lost their drawing or the whole artboard before it went wrong
              for (const name of kept) if (snapshot.glyphs[name]?.sourceDrawing) pendingRestores.add(name);
              whenRollbackDeletes(kept, snapshot);
            }
            whenRefused(reasonOf(error));
            continue;
          }
          scheduleRetry(isBusy);
          break;
        }
        continue;
      }

      if (pendingRestores.size > 0) {
        const names = [...pendingRestores];
        const masterId = artboardMasterId(project);
        const metrics = project.masters.find(({ id }) => id === masterId)?.metrics ?? project.metrics;
        const glyphs = names.flatMap((name) => {
          const layer = masterLayer(project, name, masterId);
          if (!layer) return [];
          return [{ glyphName: name, advanceWidth: layer.advanceWidth, contours: layer.contours, room: roomOf(contoursBounds(layer.contours)) }];
        });
        if (glyphs.length === 0) {
          for (const name of names) pendingRestores.delete(name);
          continue;
        }
        tellWriting(true);
        try {
          underWay = new Set(names);
          // Not the last ones of a font that is opened, after which the window shows all artboards
          const { left } = await drawGlyphsInIllustrator({ glyphs, metrics, layerName: shownLayerName(project), isLast: false });
          for (const name of names) pendingRestores.delete(name);
          failures = 0;
          retryMs = RETRY_MS;
          if (left && left.length > 0) whenUnboarded(left);
        } catch (error) {
          const isBusy = error instanceof IllustratorBusy;
          if (!isBusy && ++failures > MAX_TRIES) {
            failures = 0;
            for (const name of names) pendingRestores.delete(name);
            whenUnboarded(names);
            whenRefused(reasonOf(error));
            continue;
          }
          scheduleRetry(isBusy);
          break;
        } finally {
          underWay = new Set();
        }
        continue;
      }

      const before = new Map(pending);
      const glyphs = nextPart(project);
      if (glyphs.length === 0) break;
      tellWriting(true);
      try {
        const { isCrowded, refused } = await replaceOutlinesInIllustrator({ glyphs, unitsPerEm: project.metrics.unitsPerEm, descender: project.metrics.descender, layerName: shownLayerName(project) });
        failures = 0;
        retryMs = RETRY_MS;
        if (refused && refused.length > 0) {
          const revert: Record<string, GlyphData | undefined> = {};
          for (const name of refused) {
            const entry = before.get(name);
            revert[name] = entry?.beforeGlyph;
            // Edited again meanwhile: the artboard still has what it had before the first edit
            if (entry && pending.has(name)) pending.set(name, entry);
          }
          whenRevertGlyphs(revert);
          whenRefused(lockedMessage(refused));
        }
        if (isCrowded) whenCrowded();
      } catch (error) {
        // A busy Illustrator is asked until it has time. Nothing is read before that, which would bring the old outlines back
        const isBusy = error instanceof IllustratorBusy;
        if (!isBusy && ++failures > MAX_TRIES) {
          failures = 0;
          pending.clear();
          whenRefused(reasonOf(error));
          break;
        }
        for (const { glyphName } of glyphs) {
          const entry = before.get(glyphName);
          if (entry) pending.set(glyphName, entry);
        }
        scheduleRetry(isBusy);
        break;
      }
    }
  } finally {
    isWriting = false;
    if (pendingDeletes.size === 0 && pendingRestores.size === 0 && pending.size === 0 && timer === null) {
      latest = null;
      tellWriting(false);
    }
  }
}

/**
 * Puts on the artboards whatever has changed from `before` to `after`. Every edit
 * of outlines or widths in a panel ends here. Calls in quick succession, as from a
 * held arrow, go together. Letters that `after` does not have lose their artboards,
 * but not when it `isUndo`: that takes away a letter that an edit had added, and
 * what somebody has drawn for it since then is no part of that edit.
 */
export function writeChangesBack(before: FontProject, after: FontProject, isUndo = false): void {
  if (!isRunningInIllustrator()) return;
  const wasIdle = pendingDeletes.size === 0 && pendingRestores.size === 0 && pending.size === 0;
  const masterId = artboardMasterId(before);
  for (const name of Object.keys(before.glyphs)) {
    if (!(name in after.glyphs)) {
      pending.delete(name);
      pendingRestores.delete(name);
      if (isUndo) continue;
      pendingDeletes.add(name);
      if (!deleteSnapshots.has(name)) deleteSnapshots.set(name, before);
    }
  }
  for (const name of Object.keys(after.glyphs)) {
    if (!(name in before.glyphs) && after.glyphs[name].sourceDrawing) {
      pendingDeletes.delete(name);
      deleteSnapshots.delete(name);
      pendingRestores.add(name);
    }
  }
  for (const name of changedOnArtboards(before, after)) {
    if ((!pendingRestores.has(name) || underWay.has(name)) && !pending.has(name)) {
      pending.set(name, {
        contours: masterLayer(before, name, masterId)?.contours ?? [],
        beforeGlyph: before.glyphs[name],
      });
    }
  }
  if (pendingDeletes.size === 0 && pendingRestores.size === 0 && pending.size === 0) return;
  latest = after;
  // The other panels hear of the change after this, and do not read before it is drawn
  if (wasIdle && !isWriting) tellWriting(true);
  if (isWriting) return;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), DELAY_MS);
}
