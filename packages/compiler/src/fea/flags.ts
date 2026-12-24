/** `lookupflag`, and the GDEF glyph sets it refers to. */
import type { Scope } from "./builder.js";
import type { Outcome } from "./diagnostics.js";
import type { GlyphScope } from "./glyphs.js";
import { LOOKUP_FLAG, USE_MARK_FILTERING_SET, type LookupFlags } from "./lookups.js";
import type { Statement } from "./statements.js";

const FLAG_NAMES: ReadonlyMap<string, number> = new Map(Object.entries(LOOKUP_FLAG));
/** The attachment class is a byte of the flag, and class 0 means none. */
const MAX_ATTACH_CLASSES = 255;

/**
 * GDEF mark attachment classes and mark glyph sets, numbered as feaLib
 * numbers them: one per distinct glyph set, in order of first use.
 */
export class MarkSets {
  /** Glyph -> mark attachment class (GDEF MarkAttachClassDef). */
  readonly attachClasses = new Map<number, number>();
  /** GDEF MarkGlyphSets, in index order. */
  readonly filterSets: number[][] = [];
  private readonly attachIds = new Map<string, number>();
  private readonly filterIds = new Map<string, number>();

  constructor(private readonly glyphs: GlyphScope) {}

  /**
   * `lookupflag` with names (RightToLeft, IgnoreBaseGlyphs, IgnoreLigatures,
   * IgnoreMarks, MarkAttachmentType @CLASS, UseMarkFilteringSet @CLASS) or a
   * number up to 15.
   */
  flagRule(scope: Scope, rule: Statement): Outcome {
    const flags = this.parse(rule);
    if (!flags) return "unsupported";
    scope.flags = flags;
    return "done";
  }

  private parse({ tokens }: Statement): LookupFlags | null {
    if (tokens.length === 2 && /^\d+$/.test(tokens[1].text)) {
      const bits = Number(tokens[1].text);
      return bits <= 0xf ? { bits } : null; // attachment types and filtering sets need their glyph classes
    }
    let bits = 0;
    let attach: number[] | null = null;
    let filter: number[] | null = null;
    let i = 1;
    while (i < tokens.length) {
      const name = tokens[i].text;
      if (name !== "MarkAttachmentType" && name !== "UseMarkFilteringSet") {
        const bit = FLAG_NAMES.get(name);
        if (bit === undefined) return null;
        bits |= bit;
        i++;
        continue;
      }
      const set = this.glyphs.idSet(tokens, i + 1);
      if (!set) return null;
      if (set.value.length === 0) {
        if (!this.glyphs.isSubset) return null;
        // A subset left out every mark of the class: the lookup skips all marks.
        bits |= LOOKUP_FLAG.IgnoreMarks;
      } else if (name === "MarkAttachmentType") attach = set.value;
      else filter = set.value;
      i = set.next;
    }
    if (attach) {
      const id = this.attachClass(attach);
      if (id === null) return null;
      bits |= id << 8;
    }
    if (!filter) return { bits };
    const markFilterSet = this.filterSet(filter);
    return markFilterSet === null ? null : { bits: bits | USE_MARK_FILTERING_SET, markFilterSet };
  }

  private attachClass(glyphs: number[]): number | null {
    const key = glyphs.join(",");
    const known = this.attachIds.get(key);
    if (known !== undefined) return known;
    // feaLib refuses a glyph in two attachment classes.
    if (glyphs.some((g) => this.attachClasses.has(g)) || this.attachIds.size >= MAX_ATTACH_CLASSES) return null;
    const id = this.attachIds.size + 1;
    this.attachIds.set(key, id);
    for (const g of glyphs) this.attachClasses.set(g, id);
    return id;
  }

  private filterSet(glyphs: number[]): number | null {
    const key = glyphs.join(",");
    const known = this.filterIds.get(key);
    if (known !== undefined) return known;
    if (this.filterSets.length >= 0xffff) return null;
    const id = this.filterSets.push(glyphs) - 1;
    this.filterIds.set(key, id);
    return id;
  }
}
