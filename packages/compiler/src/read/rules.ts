/** The rules of GSUB and GPOS as feature code: named lookups, and features that refer to them. */
import type { View } from "../validate/context.js";
import { at as itemAt } from "./present.js";
import { list16, membersOf, readClasses, readCoverage, tail, type FeatureUse, type LayoutTable, type Lookup } from "./layout.js";

export interface GlyphNames {
  nameOf(gid: number): string;
  glyphCount: number;
  /** The mark glyphs of an attachment class or a filtering set of GDEF. */
  markClass(value: number): number[];
  markSet(index: number): number[];
}

/** The names of the lookups that a lookup is written as; none when it has no rules. */
export type Call = (lookup: number) => string[];

export interface RuleWriter {
  names: GlyphNames;
  /** Glyphs as they stand in a rule: a name, or a class. */
  group(gids: readonly number[]): string;
  /** Puts a statement before the lookup that is being written. */
  define(statement: string): void;
  call: Call;
}

/** The rules of a lookup. More than one list is more than one lookup, to be run in that order. */
export type RulesOf = (lookup: Lookup, index: number, writer: RuleWriter) => string[][];

/** Larger groups of glyphs are written once, as a class with a name. */
const INLINE = 6;
const MAX_LINE = 4000;

/** Classes with a name, by what is in them. */
export class ClassNames {
  private readonly known = new Map<string, string>();

  constructor(private readonly nameOf: (gid: number) => string) {}

  group(gids: readonly number[], define: (statement: string) => void): string {
    if (gids.length === 1) return this.nameOf(itemAt(gids, 0));
    const members = gids.map((gid) => this.nameOf(gid)).join(" ");
    if (gids.length <= INLINE) return `[${members}]`;
    let name = this.known.get(members);
    if (!name) {
      name = `@set_${this.known.size + 1}`;
      this.known.set(members, name);
      define(`${name} = [${wrap(members)}];`);
    }
    return name;
  }
}

/** Breaks a long list into lines. */
function wrap(members: string): string {
  if (members.length < MAX_LINE) return members;
  return members.replace(/(.{1,120})(?: |$)/g, "\n  $1").trimEnd();
}

/** Writes the lookups of a table that features use, and those that they call. */
export class LookupWriter {
  readonly blocks: string[] = [];
  readonly warnings: string[] = [];
  private readonly written = new Map<number, string[]>();

  constructor(
    private readonly lookups: readonly Lookup[],
    private readonly names: GlyphNames,
    private readonly classes: ClassNames,
    private readonly rulesOf: RulesOf,
    private readonly kind: { prefix: string; title: string }
  ) {}

  /** Writes a lookup after those that it calls, and gives its names. */
  write(index: number, calling: ReadonlySet<number> = new Set()): string[] {
    const known = this.written.get(index);
    if (known) return known;
    const lookup = this.lookups[index];
    if (!lookup || calling.has(index)) return [];
    const definitions: string[] = [];
    const define = (statement: string) => void definitions.push(statement);
    let lists: string[][] = [];
    try {
      lists = this.rulesOf(lookup, index, {
        names: this.names,
        group: (gids) => this.classes.group(gids, define),
        define,
        call: (other) => this.write(other, new Set([...calling, index])),
      });
    } catch (error) {
      this.warnings.push(`${this.kind.title} lookup ${index} could not be read: ${(error as Error).message || "it is damaged"}`);
    }
    const own = lists.filter((rules) => rules.length > 0);
    const names = own.map((_, i) => `${this.kind.prefix}_${index}${i === 0 ? "" : `_${i + 1}`}`);
    this.written.set(index, names);
    const flag = own.length > 0 ? flagOf(lookup, this.names, (gids) => this.classes.group(gids, define)) : "";
    if (own.length > 0) this.blocks.push(...definitions);
    own.forEach((rules, i) => {
      this.blocks.push([`lookup ${names[i]} {`, ...[...(flag ? [flag] : []), ...rules].map((line) => `  ${line}`), `} ${names[i]};`].join("\n"));
    });
    return names;
  }
}

/** The lookups that features with these tags use, in the order in which they run. */
export function lookupsUsed({ uses }: LayoutTable, has: (tag: string) => boolean): number[] {
  return [...new Set(uses.filter(({ tag }) => has(tag)).flatMap(({ lookups }) => lookups))].sort((a, b) => a - b);
}

/** The lookups of a feature, for every script and language that has it. */
export function featureCode(uses: FeatureUse[], call: Call): string {
  const systems = uses.flatMap(({ script, language, lookups, required }) => {
    const calls = [...lookups].sort((a, b) => a - b).flatMap(call);
    return calls.length > 0 ? [{ script, language, calls, required }] : [];
  });
  const lines: string[] = [];
  const scripts = [...new Set(systems.map(({ script }) => script))].sort((a, b) => (a === "DFLT" ? -1 : b === "DFLT" ? 1 : a < b ? -1 : 1));
  for (const script of scripts) {
    const own = systems.filter((system) => system.script === script);
    lines.push(`script ${script.trim()};`);
    for (const { language, calls, required } of [...own].sort((a, b) => Number(b.language === "dflt") - Number(a.language === "dflt"))) {
      if (required) {
        lines.push(language !== "dflt" ? `language ${language.trim()} exclude_dflt required;` : `language dflt required;`);
      } else if (language !== "dflt") {
        lines.push(`language ${language.trim()} exclude_dflt;`);
      }
      lines.push(...calls.map((name) => `lookup ${name};`));
    }
  }
  return lines.join("\n");
}

function flagOf({ flag, markSet }: Lookup, names: GlyphNames, group: (gids: readonly number[]) => string): string {
  // A class even of one glyph
  const classOf = (gids: number[]) => (gids.length === 1 ? `[${names.nameOf(itemAt(gids, 0))}]` : group(gids));
  const parts = ["RightToLeft", "IgnoreBaseGlyphs", "IgnoreLigatures", "IgnoreMarks"].filter((_, bit) => flag & (1 << bit));
  const attachment = names.markClass(flag >> 8);
  if (flag >> 8 !== 0 && attachment.length > 0) parts.push(`MarkAttachmentType ${classOf(attachment)}`);
  const filter = markSet >= 0 ? names.markSet(markSet) : [];
  if (filter.length > 0) parts.push(`UseMarkFilteringSet ${classOf(filter)}`);
  return parts.length > 0 ? `lookupflag ${parts.join(" ")};` : "";
}

/** A context: glyphs before, those that change, those after, and the lookups to run on them. */
interface Rule {
  back: number[][];
  input: number[][];
  ahead: number[][];
  calls: [position: number, lookup: number][];
}

/** Contexts of either table; `keyword` is sub or pos. */
export function contextRules(t: View, isChained: boolean, keyword: "sub" | "pos", { names, group, call }: RuleWriter): string[] {
  const format = t.u16(0);
  const rules: Rule[] = [];
  const callsAt = (view: View, at: number, count: number): Rule["calls"] =>
    Array.from({ length: count }, (_, i) => [view.u16(at + i * 4), view.u16(at + i * 4 + 2)]);

  if (format === 3) {
    let at = 2;
    const sets = () => {
      const count = t.u16(at);
      const read = list16(t, at + 2, count).map((offset) => readCoverage(t, offset));
      at += 2 + count * 2;
      return read;
    };
    if (isChained) {
      const [back, input, ahead] = [sets(), sets(), sets()];
      rules.push({ back, input, ahead, calls: callsAt(t, at + 2, t.u16(at)) });
    } else {
      const count = t.u16(2);
      const input = list16(t, 6, count).map((offset) => readCoverage(t, offset));
      rules.push({ back: [], input, ahead: [], calls: callsAt(t, 6 + count * 2, t.u16(4)) });
    }
  } else {
    // Sets of rules by the first glyph, or by its class
    const covered = readCoverage(t, t.u16(2));
    const byClass = format === 2;
    /** The glyphs that a number in a rule stands for: a class of the table at `at`, or one glyph. */
    const glyphsBy = (at: number): ((value: number) => number[]) => {
      if (!byClass) return (gid) => [gid];
      const own = readClasses(t, t.u16(at));
      const members = membersOf(own);
      return (value) => (value !== 0 ? (members.get(value) ?? []) : Array.from({ length: names.glyphCount }, (_, gid) => gid).filter((gid) => !own.has(gid)));
    };
    const backOf = glyphsBy(4);
    const [inputOf, aheadOf] = isChained ? [glyphsBy(6), glyphsBy(8)] : [backOf, backOf];
    const setsAt = byClass ? (isChained ? 10 : 6) : 4;
    list16(t, setsAt + 2, t.u16(setsAt)).forEach((setOffset, index) => {
      const glyph = covered[index];
      // Nothing leads to a set without a glyph
      if (setOffset === 0 || (!byClass && glyph === undefined)) return;
      const set = tail(t, setOffset);
      const first = byClass ? inputOf(index).filter((gid) => covered.includes(gid)) : glyph === undefined ? [] : [glyph];
      for (const offset of list16(set, 2, set.u16(0))) {
        let at = offset;
        const values = (count: number) => {
          const read = list16(set, at, count);
          at += count * 2;
          return read;
        };
        const next = () => itemAt(values(1), 0);
        if (isChained) {
          const back = values(next()).map(backOf);
          const input = [first, ...values(next() - 1).map(inputOf)];
          const ahead = values(next()).map(aheadOf);
          rules.push({ back, input, ahead, calls: callsAt(set, at + 2, set.u16(at)) });
        } else {
          const [glyphCount, callCount] = [next(), next()];
          const input = [first, ...values(glyphCount - 1).map(inputOf)];
          rules.push({ back: [], input, ahead: [], calls: callsAt(set, at, callCount) });
        }
      }
    });
  }

  return rules.flatMap(({ back, input, ahead, calls }) => {
    const all = [...back, ...input, ...ahead];
    if (input.length === 0 || all.some((set) => set.length === 0)) return [];
    const called = calls.map(([position, lookup]) => [position, call(lookup)] as const);
    const marked = input.map((set, i) => {
      const own = called.flatMap(([position, found]) => (position === i ? found.map((name) => ` lookup ${name}`) : []));
      return `${group(set)}'${own.join("")}`;
    });
    // One that calls nothing that is there only keeps later rules away
    const isIgnore = called.every(([, found]) => found.length === 0);
    // Stored from the input outwards, written in reading order
    const words = [...[...back].reverse().map((set) => group(set)), ...marked, ...ahead.map((set) => group(set))];
    return [`${isIgnore ? `ignore ${keyword}` : keyword} ${words.join(" ")};`];
  });
}
