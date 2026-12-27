/**
 * Puts what was changed in a panel on the artboards: outlines and widths, of one
 * letter or of all. There is one queue per panel. Of a letter that is changed
 * again before its turn only the latest state is drawn, and meanwhile no panel
 * reads the artboards, which would bring the old letters back.
 */
import type { FontProject } from "@ductus/shared";
import { artboardMasterId, contoursBounds, masterLayer } from "@ductus/font-engine";
import { LARGE_FONT } from "./font-data";
import { isRunningInIllustrator, onWritingElsewhere, tellWriting } from "./cep";
import { replaceOutlinesInIllustrator, type WrittenGlyph } from "./illustrator";
import { shownLayerName } from "./master-layers";

const DELAY_MS = 120;
const RETRY_MS = 700;
const MAX_TRIES = 5;
/** Illustrator stands still for each part. It looks through the document for each as well, so they are not too small either. */
const MOST_GLYPHS = 120;
const MOST_NODES = 5000;
/** A panel that was closed while it wrote does not say when it is done. */
const LONGEST_SILENCE_MS = 12_000;

let latest: FontProject | null = null;
let timer: number | null = null;
let isWriting = false;
let failures = 0;
let quietUntil = 0;
const pending = new Set<string>();
/** Runs when Illustrator's canvas has no room for all artboards. */
let whenCrowded = (): void => {};

export function onCrowdedCanvas(action: () => void): void {
  whenCrowded = action;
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
  return now !== null && (old?.contours !== now.contours || old.advanceWidth !== now.advanceWidth);
}

/** The glyphs that look different on the artboards after a change of the font. */
export function changedOnArtboards(before: FontProject, after: FontProject): string[] {
  const masterId = artboardMasterId(after);
  // Of a large font most letters have no artboard
  const isLarge = Object.keys(after.glyphs).length >= LARGE_FONT;
  return Object.keys(after.glyphs).filter((name) => isRedrawn(before, after, name, masterId) && (!isLarge || after.glyphs[name].sourceDrawing));
}

function writtenGlyph(project: FontProject, name: string): WrittenGlyph | null {
  const layer = masterLayer(project, name, artboardMasterId(project));
  if (!layer) return null;
  const { advanceWidth, contours } = layer;
  const box = contoursBounds(contours);
  return { glyphName: name, contours, advanceWidth, ...(box && { room: { left: box.xMin, right: box.xMax, top: box.yMax, bottom: -box.yMin } }) };
}

/** The next letters of the queue, as many as Illustrator draws in one go. */
function nextPart(project: FontProject): WrittenGlyph[] {
  const part: WrittenGlyph[] = [];
  let nodes = 0;
  for (const name of pending) {
    const glyph = writtenGlyph(project, name);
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

async function flush(): Promise<void> {
  timer = null;
  if (isWriting) return;
  isWriting = true;
  try {
    while (pending.size > 0 && latest) {
      const project = latest;
      const glyphs = nextPart(project);
      if (glyphs.length === 0) break;
      tellWriting(true);
      try {
        const { isCrowded } = await replaceOutlinesInIllustrator({ glyphs, unitsPerEm: project.metrics.unitsPerEm, descender: project.metrics.descender, layerName: shownLayerName(project) });
        failures = 0;
        if (isCrowded) whenCrowded();
      } catch {
        // Illustrator is busy, for example during a drag: once more in a moment, before the next sync brings the old outlines back
        if (++failures > MAX_TRIES) {
          failures = 0;
          pending.clear();
          break;
        }
        for (const { glyphName } of glyphs) pending.add(glyphName);
        if (timer === null) timer = window.setTimeout(() => void flush(), RETRY_MS);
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

/** Draws letters of `project` again on their artboards. Calls in quick succession, as from a held arrow, go together. */
export function writeGlyphsBack(project: FontProject, names: Iterable<string>): void {
  if (!isRunningInIllustrator()) return;
  const before = pending.size;
  for (const name of names) pending.add(name);
  if (pending.size === 0) return;
  latest = project;
  // The other panels hear of the change after this, and do not read before it is drawn
  if (before === 0 && !isWriting) tellWriting(true);
  if (isWriting) return;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), DELAY_MS);
}

/** Puts on the artboards whatever has changed from `before` to `after`. Every edit of outlines or widths in a panel ends here. */
export function writeChangesBack(before: FontProject, after: FontProject): void {
  writeGlyphsBack(after, changedOnArtboards(before, after));
}
