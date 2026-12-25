/** The substitutions of a GSUB table as feature code: named lookups, and features that refer to them. */
import type { OpenTypeFeatureSpec } from "@ductus/shared";
import type { View } from "../validate/context.js";
import { list16, membersOf, readClasses, readCoverage, tail, type FeatureUse, type LayoutTable, type Lookup } from "./layout.js";

export interface SubstitutionSource {
  /** Glyph classes and lookups, which the features refer to. */
  header: string;
  features: OpenTypeFeatureSpec[];
  warnings: string[];
}

/** Built again from the other features when a font is compiled. */
const LEFT_OUT = new Set(["aalt"]);

interface Names {
  nameOf(gid: number): string;
  glyphCount: number;
  /** The mark glyphs of an attachment class or a filtering set of GDEF. */
  markClass(value: number): number[];
  markSet(index: number): number[];
}

export function readSubstitutions({ lookups, uses }: LayoutTable, names: Names): SubstitutionSource {
  const warnings: string[] = [];
  const written = new Map<number, string>();
  const blocks: string[] = [];
  const nameOf = (index: number) => `sub_${index}`;

  /** Writes a lookup after those that it calls; false when it has nothing to write. */
  const write = (index: number, calling: Set<number>): boolean => {
    if (written.has(index)) return written.get(index) !== "";
    const lookup = lookups[index];
    if (!lookup || calling.has(index)) return false;
    let rules: string[] = [];
    try {
      const call = (other: number) => (write(other, new Set([...calling, index])) ? nameOf(other) : null);
      rules = lookup.subtables.flatMap((t) => rulesOf(lookup.type, t, names, call));
    } catch (error) {
      warnings.push(`Substitution lookup ${index} could not be read: ${(error as Error).message || "it is damaged"}`);
    }
    written.set(index, rules.length > 0 ? nameOf(index) : "");
    if (rules.length === 0) return false;
    const flag = flagOf(lookup, names);
    blocks.push([`lookup ${nameOf(index)} {`, ...[...(flag ? [flag] : []), ...rules].map((line) => `  ${line}`), `} ${nameOf(index)};`].join("\n"));
    return true;
  };

  const tags = [...new Set(uses.map(({ tag }) => tag))].filter((tag) => !LEFT_OUT.has(tag));
  // Lookups run in the order in which they are written, whatever the order of the features
  const used = new Set(uses.filter(({ tag }) => !LEFT_OUT.has(tag)).flatMap((use) => use.lookups));
  for (const index of [...used].sort((a, b) => a - b)) write(index, new Set());
  const features = tags.flatMap((tag): OpenTypeFeatureSpec[] => {
    const code = featureCode(uses.filter((use) => use.tag === tag), (index) => (write(index, new Set()) ? nameOf(index) : null));
    return code === "" ? [] : [{ tag, title: tag, enabled: true, autoGenerate: false, code }];
  });
  return { header: blocks.join("\n\n"), features, warnings };
}

/** The lookups of a feature, for every script and language that has it. */
function featureCode(uses: FeatureUse[], call: (index: number) => string | null): string {
  const systems = uses.flatMap(({ script, language, lookups }) => {
    const calls = [...lookups].sort((a, b) => a - b).flatMap((index) => call(index) ?? []);
    return calls.length > 0 ? [{ script, language, calls }] : [];
  });
  const lines: string[] = [];
  const scripts = [...new Set(systems.map(({ script }) => script))].sort((a, b) => (a === "DFLT" ? -1 : b === "DFLT" ? 1 : a < b ? -1 : 1));
  for (const script of scripts) {
    const own = systems.filter((system) => system.script === script);
    lines.push(`script ${script.trim()};`);
    for (const { language, calls } of [...own].sort((a, b) => Number(b.language === "dflt") - Number(a.language === "dflt"))) {
      if (language !== "dflt") lines.push(`language ${language.trim()} exclude_dflt;`);
      lines.push(...calls.map((name) => `lookup ${name};`));
    }
  }
  return lines.join("\n");
}

const group = (gids: number[], { nameOf }: Names) => (gids.length === 1 ? nameOf(gids[0]) : `[${gids.map(nameOf).join(" ")}]`);

function flagOf({ flag, markSet }: Lookup, names: Names): string {
  const parts = ["RightToLeft", "IgnoreBaseGlyphs", "IgnoreLigatures", "IgnoreMarks"].filter((_, bit) => flag & (1 << bit));
  const attachment = names.markClass(flag >> 8);
  if (flag >> 8 !== 0 && attachment.length > 0) parts.push(`MarkAttachmentType [${attachment.map(names.nameOf).join(" ")}]`);
  const filter = markSet >= 0 ? names.markSet(markSet) : [];
  if (filter.length > 0) parts.push(`UseMarkFilteringSet [${filter.map(names.nameOf).join(" ")}]`);
  return parts.length > 0 ? `lookupflag ${parts.join(" ")};` : "";
}

type Call = (lookup: number) => string | null;

function rulesOf(type: number, t: View, names: Names, call: Call): string[] {
  const { nameOf } = names;
  const format = t.u16(0);
  if (type === 5 || type === 6) return contextRules(t, format, type === 6, names, call);
  const covered = readCoverage(t, t.u16(2));
  switch (type) {
    case 1:
      return covered.map((gid, i) => `sub ${nameOf(gid)} by ${nameOf(format === 1 ? (gid + t.i16(4)) & 0xffff : t.u16(6 + i * 2))};`);
    case 2:
      return covered.map((gid, i) => {
        const at = t.u16(6 + i * 2);
        const output = list16(t, at + 2, t.u16(at));
        return `sub ${nameOf(gid)} by ${output.length > 0 ? output.map(nameOf).join(" ") : "NULL"};`;
      });
    case 3:
      return covered.map((gid, i) => {
        const at = t.u16(6 + i * 2);
        return `sub ${nameOf(gid)} from [${list16(t, at + 2, t.u16(at)).map(nameOf).join(" ")}];`;
      });
    case 4:
      return covered.flatMap((gid, i) => {
        const set = t.u16(6 + i * 2);
        return list16(t, set + 2, t.u16(set)).map((offset) => {
          const at = set + offset;
          const rest = list16(t, at + 4, t.u16(at + 2) - 1);
          return `sub ${[gid, ...rest].map(nameOf).join(" ")} by ${nameOf(t.u16(at))};`;
        });
      });
    case 8: {
      const back = list16(t, 6, t.u16(4)).map((at) => readCoverage(t, at));
      const aheadAt = 6 + back.length * 2;
      const ahead = list16(t, aheadAt + 2, t.u16(aheadAt)).map((at) => readCoverage(t, at));
      const outputAt = aheadAt + 2 + ahead.length * 2;
      const context = (sets: number[][]) => sets.map((set) => group(set, names)).join(" ");
      return covered.map((gid, i) =>
        `rsub ${context([...back].reverse())} ${nameOf(gid)}' ${context(ahead)} by ${nameOf(t.u16(outputAt + 2 + i * 2))};`.replace(/ +/g, " ")
      );
    }
    default:
      return [];
  }
}

/** A context: glyphs before, those that change, those after, and the lookups to run on them. */
interface Rule {
  back: number[][];
  input: number[][];
  ahead: number[][];
  calls: [position: number, lookup: number][];
}

function contextRules(t: View, format: number, isChained: boolean, names: Names, call: Call): string[] {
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
    const classes = byClass ? (isChained ? [4, 6, 8] : [4]).map((at) => readClasses(t, t.u16(at))) : [];
    const [backOf, inputOf, aheadOf] = byClass
      ? (isChained ? classes : [classes[0], classes[0], classes[0]]).map((own) => {
          const members = membersOf(own);
          return (value: number) =>
            value !== 0 ? (members.get(value) ?? []) : Array.from({ length: names.glyphCount }, (_, gid) => gid).filter((gid) => !own.has(gid));
        })
      : Array.from({ length: 3 }, () => (gid: number) => [gid]);
    const setsAt = byClass ? (isChained ? 10 : 6) : 4;
    list16(t, setsAt + 2, t.u16(setsAt)).forEach((setOffset, index) => {
      if (setOffset === 0) return;
      const set = tail(t, setOffset);
      const first = byClass ? inputOf(index).filter((gid) => covered.includes(gid)) : [covered[index]];
      for (const offset of list16(set, 2, set.u16(0))) {
        let at = offset;
        const values = (count: number) => {
          const read = list16(set, at, count);
          at += count * 2;
          return read;
        };
        const next = () => values(1)[0];
        if (isChained) {
          const back = values(next()).map(backOf);
          const input = [first, ...values(next() - 1).map(inputOf)];
          const ahead = values(next()).map(aheadOf);
          rules.push({ back, input, ahead, calls: callsAt(set, at + 2, set.u16(at)) });
        } else {
          const [glyphCount, callCount] = values(2);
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
      const own = called.flatMap(([position, name]) => (position === i && name ? [` lookup ${name}`] : []));
      return `${group(set, names)}'${own.join("")}`;
    });
    const isIgnore = calls.length === 0;
    // Stored from the input outwards, written in reading order
    const words = [...[...back].reverse().map((set) => group(set, names)), ...marked, ...ahead.map((set) => group(set, names))];
    return [`${isIgnore ? "ignore sub" : "sub"} ${words.join(" ")};`];
  });
}
