/** Reading the artboards takes a while, in which somebody may go on in a panel. */
import type { FontProject } from "@ductus/shared";
import { mergeArtboards, type SyncResult } from "@ductus/font-engine";
import type { PulledArtboard } from "./illustrator";

/**
 * The font after the artboards were read. `start` is the font when that began,
 * `read` the same with what earlier parts of the reading have brought, and `now`
 * the font as it is by now. A letter that was changed in a panel meanwhile stays
 * as it is there: it is about to be drawn, and the artboard had the old one.
 */
export function mergeReading(start: FontProject, read: FontProject, now: FontProject, artboards: readonly PulledArtboard[]): SyncResult & { keys: Map<string, string> } {
  const isEdited = (name: string) => now.glyphs[name] !== start.glyphs[name];
  const base = withRead(start, read, now);
  const fresh = now === start ? artboards : artboards.map((artboard) => (isEdited(artboard.glyphName) ? { glyphName: artboard.glyphName, key: "", unchanged: true as const } : artboard));
  const keys = new Map(fresh.flatMap(({ glyphName, key }) => (key ? [[glyphName, key] as const] : [])));
  return { ...mergeArtboards(base, fresh), keys };
}

/** `now` with the letters that `read` has more or other than `start`, apart from those that were changed in a panel since. */
export function withRead(start: FontProject, read: FontProject, now: FontProject): FontProject {
  if (now === start) return read;
  if (read === start) return now;
  const glyphs = { ...now.glyphs };
  for (const [name, glyph] of Object.entries(read.glyphs)) if (glyph !== start.glyphs[name] && now.glyphs[name] === start.glyphs[name]) glyphs[name] = glyph;
  return { ...now, glyphs };
}
