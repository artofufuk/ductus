/** Keeps kerning, features, names and drawings in the document, and a copy outside of it. */
import { withoutDrawings } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { reasonOf } from "../lib/alert";
import { keepBackup, keepLargeBackup } from "../lib/backup";
import { writeFontDataToIllustrator, writeFontPartsToIllustrator } from "../lib/illustrator";
import { encodeFontData, encodeProject, FontParts, isLargeFont } from "../lib/font-data";
import { pause } from "../lib/slices";

const SAVE_DELAY_MS = 900;
/** Illustrator may stand still for saving a large font for a twentieth of the time, but none waits longer than this. */
const SAVE_SHARE = 20;
const LONGEST_SAVE_DELAY_MS = 20_000;
/** What a busy Illustrator has refused is tried again after this, and after twice as long each time. */
const RETRY_MS = 2000;
const LONGEST_RETRY_MS = 60_000;
/** Between two parts of long work, for the panel to answer a click. */
const REST_MS = 6;
/** Between two copies of the font outside of the document. */
const BACKUP_INTERVAL_MS = 15_000;
const LARGE_BACKUP_INTERVAL_MS = 60_000;

export const rest = () => pause(REST_MS);

export class FontKeeper {
  /** The document that the font belongs to, empty until it is loaded. */
  document = "";
  /** How long to wait after an edit. */
  delayMs = SAVE_DELAY_MS;

  /** What a document has of a font that is not large. */
  private savedData = "";
  /** The document has data that nobody could read, and keeps it. */
  private isLeftAlone = false;
  /** The font as it was last saved, and the parts of a large one that the document has. */
  private savedFont: FontProject | null = null;
  private parts: FontParts | null = null;
  private saving: Promise<void> | null = null;
  private copiedAt = 0;
  private copyTimer = 0;
  /** When to try once more what could not be saved, and how long that was put off. */
  private retry: { at: number; delayMs: number } | null = null;

  constructor(
    private readonly currentFont: () => FontProject,
    private readonly report: (message: string) => void
  ) {}

  /** Whether the next save may be far off, so that somebody who leaves the panel should not wait for it. */
  get isSlow(): boolean {
    return this.delayMs > SAVE_DELAY_MS;
  }

  /** Whether it is time to try once more what could not be saved. */
  get isOverdue(): boolean {
    return this.retry !== null && Date.now() >= this.retry.at;
  }

  /** `font` is what the document has, `parts` for a large one. */
  hasSaved(font: FontProject, parts: FontParts | null): void {
    window.clearTimeout(this.copyTimer);
    this.copyTimer = 0;
    this.copiedAt = 0;
    this.isLeftAlone = false;
    this.parts = parts;
    this.savedData = isLargeFont(font) ? "" : encodeFontData(font);
    this.savedFont = font;
    this.retry = null;
  }

  /** The document has something else than the font, all of which is saved next. */
  hasNothing(): void {
    window.clearTimeout(this.copyTimer);
    this.copyTimer = 0;
    this.copiedAt = 0;
    this.isLeftAlone = false;
    this.parts = null;
    this.savedData = "";
    this.savedFont = null;
    this.retry = null;
  }

  /** Nothing of `font` is saved in the document. */
  leavesAlone(font: FontProject): void {
    this.hasSaved(font, null);
    this.isLeftAlone = true;
  }

  async save(): Promise<void> {
    // One after the other: the second would not know what the first has written
    while (this.saving) await this.saving;
    const font = this.currentFont();
    if (!this.document || this.isLeftAlone || font === this.savedFont) return;
    this.saving = isLargeFont(font) ? this.saveLarge(this.document, font) : this.saveSmall(this.document, font);
    try {
      await this.saving;
    } finally {
      this.saving = null;
    }
  }

  private async saveSmall(document: string, font: FontProject): Promise<void> {
    this.parts = null;
    this.delayMs = SAVE_DELAY_MS;
    const data = encodeFontData(font);
    this.savedFont = font;
    // Default-master outlines are stripped from `data`, so schedule recovery copies even when `data` matches
    this.copySoon(document);
    if (data === this.savedData) return;
    this.savedData = data;
    const forget = () => {
      if (this.document === document) [this.savedData, this.savedFont] = ["", null];
    };
    try {
      const { written } = await writeFontDataToIllustrator({ document, data });
      if (!written) forget();
      if (this.document === document) this.settle();
    } catch (error) {
      // Tried again in a moment; the copy has it until then
      forget();
      try {
        keepBackup(document, encodeProject(this.currentFont()));
      } catch {
        // Backup failures must not prevent scheduling a retry
      }
      this.putOff(document, error);
    }
  }

  /** Copies the font now, or once the last copy is old enough: the last edits before a crash are those that somebody misses. */
  private copySoon(document: string): void {
    window.clearTimeout(this.copyTimer);
    const wait = this.copiedAt + BACKUP_INTERVAL_MS - Date.now();
    if (wait > 0) {
      this.copyTimer = window.setTimeout(() => {
        // A font of another document has copies of its own, and a large one is copied with its parts
        if (this.document === document && !isLargeFont(this.currentFont())) this.copySoon(document);
      }, wait);
      return;
    }
    this.copiedAt = Date.now();
    try {
      keepBackup(document, encodeProject(this.currentFont()));
    } catch {
      // Backup failures must not prevent saving in the document
    }
  }

  /** Writes the parts of a large font that have changed, with pauses in which the panel stays awake. */
  private async saveLarge(document: string, font: FontProject): Promise<void> {
    const parts = (this.parts ??= new FontParts());
    this.savedData = "";
    this.savedFont = font;
    let longest = 0;
    /** Whether `parts` has all of the font, which it does before anything is written. */
    let isWhole = false;
    try {
      const written = await parts.save(
        withoutDrawings(font),
        async (opts) => {
          isWhole = true;
          const began = Date.now();
          const answer = await writeFontPartsToIllustrator(document, opts);
          longest = Math.max(longest, Date.now() - began);
          return answer;
        },
        rest
      );
      this.delayMs = Math.min(LONGEST_SAVE_DELAY_MS, Math.max(SAVE_DELAY_MS, longest * SAVE_SHARE));
      isWhole = true;
      if (!written && this.document === document) this.savedFont = null;
      if (this.document === document) this.settle();
    } catch (error) {
      // Tried again in a moment; the copy has it until then
      if (this.document === document) this.savedFont = null;
      this.copiedAt = 0;
      this.putOff(document, error);
    }
    // Above all when the document has refused it
    if (isWhole && Date.now() - this.copiedAt > LARGE_BACKUP_INTERVAL_MS) {
      this.copiedAt = Date.now();
      await keepLargeBackup(document, parts.copy(font));
    }
  }

  /** The document has the font, or is gone. */
  private settle(): void {
    if (this.retry && this.savedFont) this.report("Saved in the document");
    this.retry = null;
  }

  /** Illustrator had no time for it, and is asked again later. */
  private putOff(document: string, error: unknown): void {
    this.report(`Not saved in the document yet: ${reasonOf(error)}`);
    if (this.document !== document) return;
    const delayMs = this.retry ? Math.min(LONGEST_RETRY_MS, this.retry.delayMs * 2) : RETRY_MS;
    this.retry = { at: Date.now() + delayMs, delayMs };
  }
}
