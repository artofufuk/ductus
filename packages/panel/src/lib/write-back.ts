/**
 * Puts what was changed in a panel on the artboards: outlines and widths, of one
 * letter or of all. There is one queue per panel. Of a letter that is changed
 * again before its turn only the latest state is drawn, and meanwhile no panel
 * reads the artboards, which would bring the old letters back.
 */
import type { FontProject, GlyphContour, GlyphData } from "@ductus/shared";
import { artboardMasterId, contoursBounds, hasSameOutline, masterLayer, matrixBetween } from "@ductus/font-engine";
import { LARGE_FONT } from "./font-data";
import { reasonOf } from "./alert";
import { IllustratorBusy, isRunningInIllustrator, onWritingElsewhere, tellWriting } from "./cep";
import { replaceOutlinesInIllustrator, type WrittenGlyph } from "./illustrator";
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
/** Runs when Illustrator's canvas has no room for all artboards. */
let whenCrowded = (): void => {};
/** Runs with a reason when letters could not be put on their artboards. */
let whenRefused = (_reason: string): void => {};
/** Runs with the previous glyph snapshots for letters that Illustrator refused. */
let whenRevertGlyphs = (_glyphs: Record<string, GlyphData | undefined>): void => {};

export function onCrowdedCanvas(action: () => void): void {
  whenCrowded = action;
}

export function onRefusedLetters(action: (reason: string) => void): void {
  whenRefused = action;
}

export function onRevertGlyphs(action: (glyphs: Record<string, GlyphData | undefined>) => void): void {
  whenRevertGlyphs = action;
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

function lockedMessage(refused: readonly string[]): string {
  const shown = refused.slice(0, 4).join(", ");
  const more = refused.length > 4 ? ` and ${refused.length - 4} more` : "";
  return refused.length === 1 && !more
    ? `${shown} is locked and stays as it was`
    : `${shown}${more} are locked and stay as they were`;
}

async function flush(): Promise<void> {
  timer = null;
  if (isWriting) return;
  isWriting = true;
  try {
    while (pending.size > 0 && latest) {
      const project = latest;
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
          for (const name of refused) revert[name] = before.get(name)?.beforeGlyph;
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
        if (timer === null) timer = window.setTimeout(() => void flush(), retryMs);
        if (isBusy) retryMs = Math.min(LONGEST_RETRY_MS, retryMs * 2);
        break;
      }
    }
  } finally {
    isWriting = false;
    if (pending.size === 0 && timer === null) {
      latest = null;
      tellWriting(false);
    }
  }
}

/**
 * Puts on the artboards whatever has changed from `before` to `after`. Every edit
 * of outlines or widths in a panel ends here. Calls in quick succession, as from a
 * held arrow, go together.
 */
export function writeChangesBack(before: FontProject, after: FontProject): void {
  if (!isRunningInIllustrator()) return;
  const wasIdle = pending.size === 0;
  const masterId = artboardMasterId(before);
  for (const name of changedOnArtboards(before, after)) {
    if (!pending.has(name)) {
      pending.set(name, {
        contours: masterLayer(before, name, masterId)?.contours ?? [],
        beforeGlyph: before.glyphs[name],
      });
    }
  }
  if (pending.size === 0) return;
  latest = after;
  // The other panels hear of the change after this, and do not read before it is drawn
  if (wasIdle && !isWriting) tellWriting(true);
  if (isWriting) return;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), DELAY_MS);
}
