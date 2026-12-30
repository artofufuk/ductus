/** One reading of all artboards. That of a large font has many parts, between which Illustrator has time for the user. */
import { codepointForGlyphName, isPart } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import type { PulledArtboard, PulledPart } from "../lib/illustrator";
import { withRead } from "../lib/merge-reading";

/** What was read is shown so often while there is more to come. */
const SHOW_INTERVAL_MS = 1000;
const FIRST_RETRY_MS = 500;
const LONGEST_RETRY_MS = 3000;
/** So often in a row a part may fail, and so often Illustrator may be busy, for example with an open dialog, before it is given up. */
const MOST_FAILURES = 3;
const MOST_BUSY = 100;

export class ArtboardReading {
  /** The font when the last part came, and the same with what was read. */
  base: FontProject;
  read: FontProject;
  /** The first part has come, of the reading or of what was begun anew. */
  isBegun = false;
  /** Illustrator has answered at least once. */
  isUnderWay = false;
  /** The artboards fit their letters, as far as that is wanted. */
  isFitted = false;
  /** All artboards that are letters. Null as long as the artwork is only looked at. */
  names: string[] | null = null;
  /** So many of them were read. */
  count = 0;
  /** Letters that somebody has drawn on, to be confirmed when the font has them. */
  drawnOn: string[] = [];
  /** Letters that could not be read, and why. */
  readonly unread = new Map<string, string>();
  /** Artboards with a drawing and no name of a letter. */
  unnamed: { count: number; first: string[] } = { count: 0, first: [] };
  /** The letters that could not be read were tried once more. */
  isRepeated = false;

  /** Another document came to the front in the middle of it. */
  isCutShort = false;

  private shownAt = 0;
  private failures = 0;
  private busy = 0;

  /** `isAsked` when somebody wants to have the document read, whatever is in it. */
  constructor(
    font: FontProject,
    public isAsked: boolean
  ) {
    this.base = this.read = font;
  }

  /** `now`, the font as it is in the panel, with what was read. */
  fontFor = (now: FontProject): FontProject => withRead(this.base, this.read, now);

  begin(): void {
    this.isBegun = this.isUnderWay = true;
  }

  /** Begins anew after the document was changed. The keys of what was read say that it need not be read again. */
  beginAnew(): void {
    this.isBegun = false;
    this.names = null;
    this.drawnOn = [];
    this.unread.clear();
  }

  /** All artboards, those that `part` does not have as pending. Null as long as nobody knows them. */
  artboardsWith(part: PulledPart): PulledArtboard[] | null {
    this.failures = this.busy = 0;
    if (part.names) {
      this.names = [...new Set(part.names)];
      this.unnamed = { count: part.unnamedCount ?? 0, first: part.unnamed ?? [] };
    }
    if (!this.names) return null;
    const own = new Map(part.artboards.map((artboard) => [artboard.glyphName, artboard]));
    for (const artboard of part.artboards) {
      if ("reason" in artboard && artboard.reason) this.unread.set(artboard.glyphName, artboard.reason);
      if ("isUnread" in artboard && artboard.isUnread) this.drawnOn.push(artboard.glyphName);
    }
    return this.names.map((glyphName) => own.get(glyphName) ?? { glyphName, key: "", pending: true });
  }

  /** Whether it is time to show what was read. The first letters come at once. */
  isDue(): boolean {
    if (Date.now() - this.shownAt < SHOW_INTERVAL_MS) return false;
    this.shownAt = Date.now();
    return true;
  }

  /** How long to wait after an error, or null to give up. */
  retryAfter(isBusy: boolean): number | null {
    const count = isBusy ? ++this.busy : ++this.failures;
    if (count > (isBusy ? MOST_BUSY : MOST_FAILURES)) return null;
    return Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** (count - 1));
  }
}

/** A name that a letter without a character does not have by chance: a number, or words. */
const isUnclear = (name: string): boolean => /^\d+$|\s/.test(name) || (/[^\x00-\x7f]/.test(name) && !/[._]/.test(name));

export interface NamingNote {
  /** Nothing much was read for it, so that it needs a window. */
  isMost: boolean;
  /** For the status line. */
  short: string;
  title: string;
  message: string;
}

/** What to say about artboards whose names tell no character. Null when all is well. */
export function namingNote({ names, unnamed }: Pick<ArtboardReading, "names" | "unnamed">, font: FontProject): NamingNote | null {
  const all = names ?? [];
  const unclear = all.filter((name) => (font.glyphs[name]?.unicode ?? codepointForGlyphName(name)) === null && !isPart(name) && isUnclear(name));
  const count = unnamed.count + unclear.length;
  if (count === 0) return null;
  const [called, artboards] = [[...unnamed.first, ...unclear].slice(0, 3).map((name) => `"${name}"`).join(", "), count === 1 ? "1 artboard" : `${count} artboards`];
  return {
    isMost: count > all.length - unclear.length,
    short: `${artboards} without a character`,
    title: `${count === 1 ? "1 Artboard Has" : `${count} Artboards Have`} No Character`,
    message: `The name of an artboard says which character is drawn on it. ${count === 1 ? "This one is" : "The first of these are"} called ${called}.\n\nName each artboard after its character in Window > Artboards, for example \u6c38 or uni6C38, and press Sync again. The artwork and the artboards stay as they are.`
  };
}
