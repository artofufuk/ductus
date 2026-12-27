/** The font in Adobe's fonts folder, to type with in Illustrator while it is drawn. */
import { hasOutline } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { messageOf } from "../lib/alert";
import { insertLiveTypeSampleInIllustrator } from "../lib/illustrator";
import { pause } from "../lib/slices";

/** After the last change on the artboards. */
const DELAY_MS = 700;
/** Adobe takes a moment to notice a new font file. */
const FONT_WAIT_MS = 900;
const FONT_TRIES = 4;
const SAMPLE_LETTERS = 12;

/** The font compiler, loaded when the first live font is made. */
const loadCompiler = () => import("../lib/live-font");

export class LiveFont {
  /** What Adobe's fonts folder has. */
  private installed: FontProject | null = null;
  private timer = 0;

  /** `currentFont` gives null while there is none to install. */
  constructor(
    private readonly currentFont: () => FontProject | null,
    private readonly report: (message: string) => void
  ) {}

  async install(font: FontProject) {
    const { hotInstallLiveFont } = await loadCompiler();
    const result = hotInstallLiveFont(font);
    this.installed = result.ok ? font : null;
    return result;
  }

  /** Not with every stroke: a font is made of the letters when the hand rests. */
  installLater(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      const font = this.currentFont();
      if (font && font !== this.installed) void this.install(font);
    }, DELAY_MS);
  }

  /** Puts a line of the font's first letters on an artboard, set in the live font. */
  typeOnArtboard = async (font: FontProject): Promise<void> => {
    const { ok, error, familyName, postscriptName } = await this.install(font);
    if (!ok) return this.report(error ?? "Live font install failed.");
    this.report(`Loading '${familyName}'...`);
    // Only letters that the font has: others would show as empty boxes
    const text = Object.values(font.glyphs)
      .filter((glyph) => glyph.character?.trim() && (hasOutline(glyph) || glyph.components.length > 0))
      .slice(0, SAMPLE_LETTERS)
      .map(({ character }) => character)
      .join("");
    if (!text) return this.report("Draw a glyph first");
    try {
      for (let attempt = 0; attempt < FONT_TRIES; attempt++) {
        await pause(FONT_WAIT_MS);
        const { foundFont } = await insertLiveTypeSampleInIllustrator({ postscriptName, familyName, text });
        if (foundFont) return this.report(`Typing live with '${familyName}'`);
      }
      this.report(`Illustrator has not loaded '${familyName}' yet`);
    } catch (reason) {
      this.report(messageOf(reason));
    }
  };
}
