/**
 * The positioning of a GPOS table that is neither kerning nor anchors here, as
 * feature code: marks of Indic and other scripts, cursive joining, marks on
 * ligatures, and whatever depends on a context.
 */
import type { OpenTypeFeatureSpec } from "@ductus/shared";
import type { View } from "../validate/context.js";
import { at as itemAt } from "./present.js";
import { list16, membersOf, readClasses, readCoverage, type LayoutTable, type Lookup } from "./layout.js";
import { contextRules, featureCode, LookupWriter, type ClassNames, type GlyphNames, type RuleWriter } from "./rules.js";
import { isKerning, isVerticalKerning } from "./positioning.js";
import { formatVariableValue } from "../fea/variable-scalar.js";
import type { VariationStore, Place } from "./variations.js";
import type { FeatureSource } from "./substitution.js";

export interface PositionVariation {
  store: VariationStore;
  places: Place[];
  formatPlace: (place: Place) => string;
}

const TYPE = { single: 1, pair: 2, cursive: 3, markToBase: 4, markToLigature: 5, markToMark: 6, context: 7, chainedContext: 8 } as const;
/** What ./positioning reads as kerning and anchors, by feature. */
const AS_DATA: Readonly<Record<string, (lookup: Lookup, index: number, flatMarks: ReadonlySet<number>) => boolean>> = {
  kern: isKerning,
  dist: isKerning,
  vkrn: isVerticalKerning,
  mark: ({ type }, index, flat) => (type === TYPE.markToBase || type === TYPE.markToLigature) && flat.has(index),
  mkmk: ({ type }, index, flat) => type === TYPE.markToMark && flat.has(index),
};
/** Features that are built from the kerning and the anchors when a font is compiled. */
const GENERATED = new Set(["kern", "vkrn", "mark", "mkmk"]);
/** Only says for which sizes a font is made. */
const isRead = (tag: string) => tag !== "size";

export function readPositionRules(
  table: LayoutTable,
  names: GlyphNames,
  classes: ClassNames,
  variation?: PositionVariation,
  flatMarks: ReadonlySet<number> = new Set()
): FeatureSource {
  const { lookups } = table;
  const uses = table.uses.filter(({ tag }) => isRead(tag)).map((use) => ({ ...use, lookups: use.lookups.filter((index) => lookups[index] && !AS_DATA[use.tag]?.(lookups[index], index, flatMarks)) }));
  const writer = new LookupWriter(lookups, names, classes, (lookup, index, w) => rulesOf(lookup, index, w, variation), { prefix: "pos", title: "Positioning" });
  for (const index of [...new Set(uses.flatMap((use) => use.lookups))].sort((a, b) => a - b)) writer.write(index);

  const features: OpenTypeFeatureSpec[] = [];
  for (const tag of new Set(uses.map((use) => use.tag))) {
    const code = featureCode(uses.filter((use) => use.tag === tag), (index) => writer.write(index));
    if (code === "") continue;
    // The generated part of these comes from the kerning and the anchors, and this is added to it
    if (GENERATED.has(tag)) writer.blocks.push(`feature ${tag} {\n${code.replace(/^/gm, "  ")}\n} ${tag};`);
    else features.push({ tag, title: tag, enabled: true, autoGenerate: false, code });
  }
  return { header: writer.blocks.join("\n\n"), features, warnings: writer.warnings };
}

function varyingNumber(t: View, tableBase: number, devOffset: number, defaultValue: number, variation?: PositionVariation): string {
  if (!variation || devOffset === 0) return String(defaultValue);
  const at = tableBase + devOffset;
  if (at + 6 > t.length || t.u16(at + 4) !== 0x8000) return String(defaultValue);
  const outer = t.u16(at);
  const inner = t.u16(at + 2);
  const samples = variation.places.map((place) => ({
    location: variation.formatPlace(place),
    value: defaultValue + variation.store.delta(outer, inner, place),
  }));
  return formatVariableValue(defaultValue, samples);
}

/** Reads values of one format: x and y placement, then x and y advance, plus VariationIndex device tables. */
function valueReader(t: View, format: number, variation?: PositionVariation) {
  const fields = [0, 1, 2, 3].filter((bit) => format & (1 << bit));
  const deviceBits = [4, 5, 6, 7].filter((bit) => format & (1 << bit));
  let size = 0;
  for (let bit = 0; bit < 16; bit++) if (format & (1 << bit)) size += 2;
  const readRaw = (at: number): number[] => {
    const value = [0, 0, 0, 0];
    fields.forEach((field, i) => (value[field] = t.i16(at + i * 2)));
    return value;
  };
  const readText = (at: number, deviceBase: number): { text: string; isZero: boolean } => {
    const nums = readRaw(at);
    const devStart = at + fields.length * 2;
    const devOffsets = [0, 0, 0, 0];
    deviceBits.forEach((bit, i) => {
      devOffsets[bit - 4] = t.u16(devStart + i * 2);
    });
    const parts = nums.map((n, i) => varyingNumber(t, deviceBase, devOffsets[i] ?? 0, n, variation));
    const isZero = nums.every((n) => n === 0) && parts.every((p) => p === "0");
    return { text: `<${parts.join(" ")}>`, isZero };
  };
  return { size, read: readRaw, readText };
}
const anchorText = (t: View, at: number, offset: number, variation?: PositionVariation): string => {
  if (offset === 0) return "<anchor NULL>";
  const anchorAt = at + offset;
  const format = t.u16(anchorAt);
  const x = t.i16(anchorAt + 2);
  const y = t.i16(anchorAt + 4);
  if (format === 3 && variation && anchorAt + 10 <= t.length) {
    const xText = varyingNumber(t, anchorAt, t.u16(anchorAt + 6), x, variation);
    const yText = varyingNumber(t, anchorAt, t.u16(anchorAt + 8), y, variation);
    return `<anchor ${xText} ${yText}>`;
  }
  return `<anchor ${x} ${y}>`;
};

function rulesOf({ type, subtables }: Lookup, index: number, writer: RuleWriter, variation?: PositionVariation): string[][] {
  const { nameOf } = writer.names;
  switch (type) {
    case TYPE.single:
      return [subtables.flatMap((t) => singleRules(t, writer, variation))];
    case TYPE.pair:
      return [subtables.flatMap((t) => pairRules(t, writer, variation))];
    case TYPE.cursive:
      return [subtables.flatMap((t) => readCoverage(t, t.u16(2)).map((gid, i) => `pos cursive ${nameOf(gid)} ${anchorText(t, 0, t.u16(6 + i * 4), variation)} ${anchorText(t, 0, t.u16(8 + i * 4), variation)};`))];
    case TYPE.markToBase:
    case TYPE.markToLigature:
    case TYPE.markToMark:
      return markRules(type, subtables, index, writer, variation);
    case TYPE.context:
    case TYPE.chainedContext:
      return [subtables.flatMap((t) => contextRules(t, type === TYPE.chainedContext, "pos", writer))];
    default:
      return [];
  }
}

/** Glyphs with the same value go into one rule. */
function singleRules(t: View, { group }: RuleWriter, variation?: PositionVariation): string[] {
  const covered = readCoverage(t, t.u16(2));
  const { size, readText } = valueReader(t, t.u16(4), variation);
  if (t.u16(0) === 1) return covered.length > 0 ? [`pos ${group(covered)} ${readText(6, 0).text};`] : [];
  const byValue = new Map<string, number[]>();
  covered.forEach((gid, i) => {
    const value = readText(8 + i * size, 0).text;
    let list = byValue.get(value);
    if (!list) {
      list = [];
      byValue.set(value, list);
    }
    list.push(gid);
  });
  return [...byValue].map(([value, gids]) => `pos ${group(gids)} ${value};`);
}

function pairRules(t: View, { names, group }: RuleWriter, variation?: PositionVariation): string[] {
  const covered = readCoverage(t, t.u16(2));
  const [first, second] = [valueReader(t, t.u16(4), variation), valueReader(t, t.u16(6), variation)];
  const rule = (left: string, at: number, right: string, deviceBase: number) => {
    const a = first.readText(at, deviceBase);
    const b = second.readText(at + first.size, deviceBase);
    return b.isZero ? `pos ${left} ${right} ${a.text};` : `pos ${left} ${a.text} ${right} ${b.text};`;
  };
  if (t.u16(0) === 1) {
    return list16(t, 10, t.u16(8)).flatMap((set, i) => {
      const left = covered[i];
      // Nothing leads to a set without a glyph
      if (left === undefined) return [];
      return Array.from({ length: t.u16(set) }, (_, p) => {
        const at = set + 2 + p * (2 + first.size + second.size);
        return rule(names.nameOf(left), at + 2, names.nameOf(t.u16(at)), set);
      });
    });
  }
  const [leftOf, rightOf] = [readClasses(t, t.u16(8)), readClasses(t, t.u16(10))];
  const lefts = membersOf(new Map(covered.map((gid) => [gid, leftOf.get(gid) ?? 0])));
  const rights = membersOf(rightOf);
  const rightCount = t.u16(14);
  const rules: string[] = [];
  for (const [left, gids] of [...lefts].sort(([a], [b]) => a - b)) {
    for (let right = 0; right < rightCount; right++) {
      const at = 16 + (left * rightCount + right) * (first.size + second.size);
      if (first.readText(at, 0).isZero && second.readText(at + first.size, 0).isZero) continue;
      const others = right === 0 ? Array.from({ length: names.glyphCount }, (_, gid) => gid).filter((gid) => !rightOf.has(gid)) : (rights.get(right) ?? []);
      if (others.length > 0) rules.push(rule(group(gids), at, group(others), 0));
    }
  }
  return rules;
}

const KEYWORDS: Readonly<Record<number, string>> = { [TYPE.markToBase]: "base", [TYPE.markToLigature]: "ligature", [TYPE.markToMark]: "mark" };

/**
 * Marks on bases, ligatures or other marks. In feature code a mark can be in
 * one class of a lookup only. Large fonts say the same of their marks in every
 * subtable, which is one class here; where a later subtable puts a mark
 * elsewhere, it becomes a lookup of its own, which runs before, so that the
 * first subtable has the last word as it had in the font.
 */
function markRules(type: number, subtables: View[], index: number, writer: RuleWriter, variation?: PositionVariation): string[][] {
  const { nameOf } = writer.names;
  const passes: { classOfMark: Map<number, string>; rules: string[] }[] = [];
  /** Names of mark classes by their marks and anchors. */
  const known = new Map<string, string>();
  for (const t of subtables) {
    const [marks, bases] = [readCoverage(t, t.u16(2)), readCoverage(t, t.u16(4))];
    const [classCount, marksAt, basesAt] = [t.u16(6), t.u16(8), t.u16(10)];
    const members = Array.from({ length: classCount }, () => [] as { gid: number; anchor: string }[]);
    marks.forEach((gid, i) => members[t.u16(marksAt + 2 + i * 4)]?.push({ gid, anchor: anchorText(t, marksAt, t.u16(marksAt + 4 + i * 4), variation) }));
    const classNames = members.map((own) => {
      const key = own.map(({ gid, anchor }) => `${gid}${anchor}`).join();
      const name = known.get(key) ?? `@mark_${index}_${known.size + 1}`;
      if (!known.has(key)) {
        known.set(key, name);
        const byAnchor = new Map<string, number[]>();
        for (const { gid, anchor } of own) {
          let list = byAnchor.get(anchor);
          if (!list) {
            list = [];
            byAnchor.set(anchor, list);
          }
          list.push(gid);
        }
        for (const [anchor, gids] of byAnchor) writer.define(`markClass ${writer.group(gids)} ${anchor} ${name};`);
      }
      return name;
    });
    const anchorsAt = (table: number, row: number) =>
      classNames.flatMap((name, cls) => {
        const offset = t.u16(row + cls * 2);
        return offset === 0 || itemAt(members, cls).length === 0 ? [] : [`${anchorText(t, table, offset, variation)} mark ${name}`];
      });
    const rules = bases.flatMap((gid, i) => {
      if (type !== TYPE.markToLigature) {
        const anchors = anchorsAt(basesAt, basesAt + 2 + i * classCount * 2);
        return anchors.length > 0 ? [`pos ${KEYWORDS[type]} ${nameOf(gid)} ${anchors.join(" ")};`] : [];
      }
      const attach = basesAt + t.u16(basesAt + 2 + i * 2);
      const components = Array.from({ length: t.u16(attach) }, (_, c) => anchorsAt(attach, attach + 2 + c * classCount * 2));
      if (components.every((anchors) => anchors.length === 0)) return [];
      return [`pos ligature ${nameOf(gid)} ${components.map((anchors) => (anchors.length > 0 ? anchors.join(" ") : "<anchor NULL>")).join(" ligComponent ")};`];
    });
    const placed = members.flatMap((own, cls) => own.map(({ gid }) => [gid, itemAt(classNames, cls)] as const));
    const last = passes.at(-1);
    const fits = last && placed.every(([gid, name]) => (last.classOfMark.get(gid) ?? name) === name);
    const pass = fits ? last : { classOfMark: new Map<number, string>(), rules: [] };
    if (!fits) passes.push(pass);
    for (const [gid, name] of placed) pass.classOfMark.set(gid, name);
    pass.rules.push(...rules);
  }
  return passes.map(({ rules }) => rules).reverse();
}
