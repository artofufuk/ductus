/**
 * Glyph names, classes, mark classes and anchors as feature code refers to
 * them, resolved against the glyphs of the font.
 */
import type { Anchor } from "../otl/anchors.js";
import type { Diagnostics, Outcome } from "./diagnostics.js";
import { integer, isSpecial, type Token } from "./lexer.js";
import { CID, cidGlyph, cidRange, glyphRange } from "./ranges.js";
import type { Statement } from "./statements.js";

/** Something read from a token list, and the index of the token after it. */
export interface Parsed<T> {
  value: T;
  next: number;
}

export interface MarkClass {
  glyphs: string[];
  anchors: Map<string, Anchor>;
}

const unescape = (name: string) => (name.startsWith("\\") ? name.slice(1) : name);

export class GlyphScope {
  /** Glyph classes by name, `@` included; a mark class is also a glyph class. */
  private readonly classes = new Map<string, string[]>();
  readonly markClasses = new Map<string, MarkClass>();
  private readonly anchorDefs = new Map<string, Anchor>();
  private readonly omitted: ReadonlySet<string>;

  constructor(
    private readonly glyphIds: ReadonlyMap<string, number>,
    omitGlyphs: Iterable<string>,
    private readonly diagnostics: Diagnostics
  ) {
    this.omitted = new Set(omitGlyphs);
  }

  /** Whether the font is a subset, in which rules quietly lose the glyphs left out. */
  get isSubset(): boolean {
    return this.omitted.size > 0;
  }

  /** A glyph a subset left out of the font. */
  isOmitted(name: string): boolean {
    return this.omitted.has(name) && !this.glyphIds.has(name);
  }

  /** The glyph ID of `name`; null, with a warning for `rule`, when the font does not have it. */
  id(name: string, rule: Statement): number | null {
    const id = this.glyphIds.get(name);
    if (id !== undefined) return id;
    if (!this.isOmitted(name)) this.diagnostics.warn(rule, `references glyph '${name}', which is not in the font; rule skipped`);
    return null;
  }

  /** Glyph IDs of `names` without those a subset left out; null when none is left or one is unknown. */
  ids(names: string[], rule: Statement): number[] | null {
    const kept = this.isSubset ? names.filter((n) => !this.isOmitted(n)) : names;
    if (kept.length === 0 && names.length > 0) return null;
    const out: number[] = [];
    for (const name of kept) {
      const id = this.id(name, rule);
      if (id === null) return null;
      out.push(id);
    }
    return out;
  }

  /** ids(), but null with a warning when `names` is empty. */
  nonEmptyIds(names: string[], rule: Statement): number[] | null {
    const ids = this.ids(names, rule);
    if (ids?.length === 0) {
      this.diagnostics.warn(rule, "has an empty glyph class; rule skipped");
      return null;
    }
    return ids;
  }

  /** The glyph or class at `at` as a sorted set of glyph IDs; null when it is not one or a glyph is unknown. */
  idSet(tokens: Token[], at: number): Parsed<number[]> | null {
    const names = this.names(tokens, at);
    if (!names) return null;
    const ids = new Set<number>();
    for (const name of names.value) {
      if (this.isOmitted(name)) continue;
      const id = this.glyphIds.get(name);
      if (id === undefined) return null;
      ids.add(id);
    }
    return { value: [...ids].sort((a, b) => a - b), next: names.next };
  }

  /** The glyph names that a glyph, CID, `[...]` list or `@CLASS` at `at` stands for; null for anything else. */
  names(tokens: Token[], at: number): Parsed<string[]> | null {
    const text = tokens[at]?.text;
    if (text === undefined) return null;
    if (text === "[") return this.listedNames(tokens, at + 1);
    if (text.startsWith("@")) {
      const members = this.classes.get(text);
      return members ? { value: [...members], next: at + 1 } : null;
    }
    if (isSpecial(text) || text === "by" || text === "lookup") return null;
    if (CID.test(text)) return { value: [cidGlyph(text)], next: at + 1 };
    // A number (a value record, or a glyph range bound) is not a glyph name.
    if (/^-?\d/.test(text) && !this.glyphIds.has(text)) return null;
    return { value: [unescape(text)], next: at + 1 };
  }

  /** The members of a `[...]` list whose first member is at `start`. */
  private listedNames(tokens: Token[], start: number): Parsed<string[]> | null {
    const glyphs: string[] = [];
    let i = start;
    while (i < tokens.length && tokens[i].text !== "]") {
      const member = this.listMember(tokens, i);
      if (!member) return null;
      glyphs.push(...member.value);
      i = member.next;
    }
    return i < tokens.length ? { value: glyphs, next: i + 1 } : null;
  }

  private listMember(tokens: Token[], at: number): Parsed<string[]> | null {
    const text = tokens[at].text;
    const one = (glyphs: string[] | null | undefined) => (glyphs ? { value: glyphs, next: at + 1 } : null);
    const spacedRange = (glyphs: string[] | null) => (glyphs ? { value: glyphs, next: at + 3 } : null);
    const limit = tokens[at + 1]?.text === "-" ? tokens[at + 2]?.text : undefined;

    if (text.startsWith("@")) return one(this.classes.get(text));
    if (/^\\\d+-\\\d+$/.test(text)) {
      // `\7-\9` without spaces: feaLib reads a CID, a hyphen and a CID.
      const [from, to] = text.split("-");
      return one(cidRange(from, to));
    }
    if (CID.test(text)) {
      return limit !== undefined && CID.test(limit) ? spacedRange(cidRange(text, limit)) : one([cidGlyph(text)]);
    }
    if (text === "-" || isSpecial(text)) return null;
    const glyph = unescape(text);
    if (glyph.includes("-") && !this.glyphIds.has(glyph)) return one(this.hyphenatedRange(glyph));
    if (tokens[at + 1]?.text !== "-") return one([glyph]);
    if (limit === undefined || isSpecial(limit) || limit.startsWith("@") || CID.test(limit)) return null;
    return spacedRange(glyphRange(glyph, unescape(limit)));
  }

  /** `a-z` written as one name: a range if exactly one split names two glyphs of the font. */
  private hyphenatedRange(name: string): string[] | null {
    const parts = name.split("-");
    const splits: [string, string][] = [];
    for (let k = 0; k < parts.length; k++) {
      const start = parts.slice(0, k).join("-");
      const limit = parts.slice(k).join("-");
      if (this.glyphIds.has(start) && this.glyphIds.has(limit)) splits.push([start, limit]);
    }
    return splits.length === 1 ? glyphRange(...splits[0]) : null;
  }

  /** The glyphs of every mark class that the font has. */
  markGlyphIds(): number[] {
    return [...this.markClasses.values()].flatMap(({ glyphs }) => glyphs.flatMap((name) => this.glyphIds.get(name) ?? []));
  }

  /** `@NAME = [...];` */
  defineClass(statement: Statement): Outcome {
    const t = statement.tokens;
    const members = this.names(t, 2);
    if (!members || members.next !== t.length) return "unsupported";
    this.classes.set(t[0].text, members.value);
    return "done";
  }

  /**
   * `markClass GLYPHS <anchor> @NAME;`. feaLib refuses a glyph defined twice
   * in one mark class; here the first definition stands, with a warning when
   * the second moves the anchor.
   */
  defineMarkClass(statement: Statement): Outcome {
    const t = statement.tokens;
    const target = this.names(t, 1);
    if (!target) return "unsupported";
    const anchor = this.anchor(t, target.next);
    if (!anchor?.value || anchor.next !== t.length - 1) return "unsupported";
    const name = t[anchor.next].text;
    if (!name.startsWith("@")) return "unsupported";
    if (this.classes.has(name) && !this.markClasses.has(name)) return "unsupported"; // a glyph class of that name
    const cls: MarkClass = this.markClasses.get(name) ?? { glyphs: [], anchors: new Map() };
    const { x, y, point } = anchor.value;
    for (const glyph of target.value) {
      const prev = cls.anchors.get(glyph);
      if (!prev) {
        cls.glyphs.push(glyph);
        cls.anchors.set(glyph, anchor.value);
      } else if (prev.x !== x || prev.y !== y || prev.point !== point) {
        this.diagnostics.warn(statement, `defines '${glyph}' in ${name} again with another anchor; kept the first`);
      }
    }
    this.markClasses.set(name, cls);
    this.classes.set(name, cls.glyphs);
    return "done";
  }

  /** `anchorDef x y NAME;` or `anchorDef x y contourpoint n NAME;` */
  defineAnchor(statement: Statement): Outcome {
    const t = statement.tokens;
    const position = anchorPosition(t, 1);
    if (!position || position.next !== t.length - 1) return "unsupported";
    const name = t[position.next].text;
    if (this.anchorDefs.has(name)) return "unsupported";
    this.anchorDefs.set(name, position.value);
    return "done";
  }

  /**
   * `<anchor x y>`, `<anchor x y contourpoint n>`, `<anchor NAME>`, or
   * `<anchor NULL>` (a null value). Null for anything else, anchors with
   * device tables (`<anchor 1 2 <device ...> ...>`) included.
   */
  anchor(tokens: Token[], at: number): Parsed<Anchor | null> | null {
    if (tokens[at]?.text !== "<" || tokens[at + 1]?.text !== "anchor") return null;
    const word = tokens[at + 2]?.text;
    const named = word === undefined ? undefined : this.anchorDefs.get(word);
    const parsed: Parsed<Anchor | null> | null =
      word === "NULL" ? { value: null, next: at + 3 } : (anchorPosition(tokens, at + 2) ?? (named ? { value: { ...named }, next: at + 3 } : null));
    if (!parsed || tokens[parsed.next]?.text !== ">" || !fitsAnchorTable(parsed.value)) return null;
    return { value: parsed.value, next: parsed.next + 1 };
  }
}

/** `x y` with an optional `contourpoint n`. */
function anchorPosition(tokens: Token[], at: number): Parsed<Anchor> | null {
  const x = integer(tokens[at]);
  const y = integer(tokens[at + 1]);
  if (x === null || y === null) return null;
  const point = tokens[at + 2]?.text === "contourpoint" ? integer(tokens[at + 3]) : null;
  return point === null ? { value: { x, y }, next: at + 2 } : { value: { x, y, point }, next: at + 4 };
}

function fitsAnchorTable(anchor: Anchor | null): boolean {
  if (!anchor) return true;
  const { x, y, point = 0 } = anchor;
  return Math.abs(x) <= 32767 && Math.abs(y) <= 32767 && point >= 0 && point <= 0xffff;
}
