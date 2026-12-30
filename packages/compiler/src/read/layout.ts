/** What GSUB, GPOS and GDEF have in common: scripts, features, lookups, coverages and classes. */
import { EXTENSION_TYPE } from "../otl/features.js";
import type { View } from "../validate/context.js";

export interface Lookup {
  type: number;
  flag: number;
  /** Mark filtering set, when the flag asks for one. */
  markSet: number;
  subtables: View[];
}

/** Lookups of one feature in one language system. */
export interface FeatureUse {
  tag: string;
  script: string;
  /** "dflt" for the default of the script. */
  language: string;
  lookups: number[];
  /** True when referenced as LangSys.requiredFeatureIndex. */
  required?: boolean;
}

/** Lookups that features have in addition in a part of the design space. */
export interface ConditionalUses {
  ranges: { axis: number; min: number; max: number }[];
  uses: FeatureUse[];
}

export interface LayoutTable {
  lookups: Lookup[];
  uses: FeatureUse[];
  conditional: ConditionalUses[];
}

const MAX_EXPANDED = 131_072;

const tagOf = (t: View, at: number) => String.fromCharCode(t.u8(at), t.u8(at + 1), t.u8(at + 2), t.u8(at + 3));
const tail = (t: View, at: number) => t.part(at, t.length - at);
export const list16 = (t: View, at: number, count: number) => {
  t.checkCount(at, count, 2);
  return Array.from({ length: count }, (_, i) => t.u16(at + i * 2));
};
export { tail };

export function readLayout(t: View | undefined, kind: "GSUB" | "GPOS"): LayoutTable {
  if (!t) return { lookups: [], uses: [], conditional: [] };
  const [scriptsAt, featuresAt, lookupsAt] = [t.u16(4), t.u16(6), t.u16(8)];
  // Some fonts have the table and nothing in it
  if (lookupsAt === 0 || featuresAt === 0) return { lookups: [], uses: [], conditional: [] };
  const lookups = list16(t, lookupsAt + 2, t.u16(lookupsAt)).map((offset): Lookup => {
    const at = lookupsAt + offset;
    const flag = t.u16(at + 2);
    const count = t.u16(at + 4);
    let type = t.u16(at);
    const subtables = list16(t, at + 6, count).map((o) => {
      const subtable = tail(t, at + o);
      if (t.u16(at) !== EXTENSION_TYPE[kind]) return subtable;
      type = subtable.u16(2);
      return tail(subtable, subtable.u32(4));
    });
    return { type, flag, markSet: flag & 0x10 ? t.u16(at + 6 + count * 2) : -1, subtables };
  });

  const featureCount = t.u16(featuresAt);
  t.checkCount(featuresAt + 2, featureCount, 6);
  const features = Array.from({ length: featureCount }, (_, i) => {
    const at = featuresAt + 2 + i * 6;
    const feature = featuresAt + t.u16(at + 4);
    return { tag: tagOf(t, at), lookups: list16(t, feature + 4, t.u16(feature + 2)) };
  });
  const uses: FeatureUse[] = [];
  const systemsOf = new Map<number, { script: string; language: string }[]>();
  const addSystem = (script: string, language: string, at: number) => {
    const required = t.u16(at + 2);
    const own = list16(t, at + 6, t.u16(at + 4));
    // Some fonts give a language more than one record of a feature: all of their lookups apply
    const byTag = new Map<string, Set<number>>();
    const requiredTags = new Set<string>();
    const indices = required === 0xffff ? own : [required, ...own];
    indices.forEach((index, pos) => {
      const feature = features[index];
      if (!feature) return;
      if (required !== 0xffff && pos === 0) requiredTags.add(feature.tag);
      let list = systemsOf.get(index);
      if (!list) {
        list = [];
        systemsOf.set(index, list);
      }
      list.push({ script, language });
      let all = byTag.get(feature.tag);
      if (!all) {
        all = new Set();
        byTag.set(feature.tag, all);
      }
      for (const lookup of feature.lookups) all.add(lookup);
    });
    for (const [tag, all] of byTag) {
      uses.push({ tag, script, language, lookups: [...all].sort((a, b) => a - b), ...(requiredTags.has(tag) && { required: true }) });
    }
  };
  if (scriptsAt === 0) return { lookups, uses, conditional: [] };
  const scriptCount = t.u16(scriptsAt);
  t.checkCount(scriptsAt + 2, scriptCount, 6);
  for (let i = 0; i < scriptCount; i++) {
    const script = tagOf(t, scriptsAt + 2 + i * 6);
    const at = scriptsAt + t.u16(scriptsAt + 2 + i * 6 + 4);
    if (t.u16(at) !== 0) addSystem(script, "dflt", at + t.u16(at));
    const langCount = t.u16(at + 2);
    t.checkCount(at + 4, langCount, 6);
    for (let l = 0; l < langCount; l++) addSystem(script, tagOf(t, at + 4 + l * 6), at + t.u16(at + 4 + l * 6 + 4));
  }
  const variationsAt = t.u16(2) === 1 ? t.u32(10) : 0;
  const conditional = variationsAt === 0 ? [] : readVariations(tail(t, variationsAt), (index, all) => {
    const feature = features[index];
    if (!feature) return [];
    const own = new Set(feature.lookups);
    const lookups = all.filter((lookup) => !own.has(lookup));
    return lookups.length === 0 ? [] : (systemsOf.get(index) ?? []).map((system) => ({ ...system, tag: feature.tag, lookups }));
  });
  return { lookups, uses, conditional };
}

function readVariations(t: View, usesOf: (feature: number, lookups: number[]) => FeatureUse[]): ConditionalUses[] {
  const recordCount = t.u32(4);
  t.checkCount(8, recordCount, 8);
  return Array.from({ length: recordCount }, (_, i) => {
    const [conditionsAt, featuresAt] = [t.u32(8 + i * 8), t.u32(12 + i * 8)];
    let ranges: { axis: number; min: number; max: number }[] = [];
    if (conditionsAt !== 0) {
      const condCount = t.u16(conditionsAt);
      t.checkCount(conditionsAt + 2, condCount, 4);
      ranges = Array.from({ length: condCount }, (_, c) => {
        const at = conditionsAt + t.u32(conditionsAt + 2 + c * 4);
        return { axis: t.u16(at + 2), min: t.i16(at + 4) / 0x4000, max: t.i16(at + 6) / 0x4000 };
      });
    }
    let uses: FeatureUse[] = [];
    if (featuresAt !== 0) {
      const subCount = t.u16(featuresAt + 4);
      t.checkCount(featuresAt + 6, subCount, 6);
      uses = Array.from({ length: subCount }, (_, f) => {
        const at = featuresAt + 6 + f * 6;
        const feature = featuresAt + t.u32(at + 2);
        return usesOf(t.u16(at), list16(t, feature + 4, t.u16(feature + 2)));
      }).flat();
    }
    return { ranges, uses };
  }).filter(({ uses }) => uses.length > 0);
}

/** Glyph IDs of a coverage table, in the order of their coverage index. */
export function readCoverage(t: View, at: number): number[] {
  const count = t.u16(at + 2);
  if (t.u16(at) === 1) return list16(t, at + 4, count);
  t.checkCount(at + 4, count, 6);
  const glyphs: number[] = [];
  for (let i = 0; i < count; i++) {
    const range = at + 4 + i * 6;
    const [start, end] = [t.u16(range), t.u16(range + 2)];
    for (let gid = start; gid <= end; gid++) {
      if (glyphs.length >= MAX_EXPANDED) throw new Error("Coverage table is too large");
      glyphs.push(gid);
    }
  }
  return glyphs;
}

/** Class by glyph ID; glyphs that are not in the map have class 0. */
export function readClasses(t: View, at: number): Map<number, number> {
  const classes = new Map<number, number>();
  if (at === 0) return classes;
  const add = (gid: number, value: number) => {
    if (value === 0) return;
    if (classes.size >= MAX_EXPANDED && !classes.has(gid)) throw new Error("Class definition is too large");
    classes.set(gid, value);
  };
  if (t.u16(at) === 1) list16(t, at + 6, t.u16(at + 4)).forEach((value, i) => add(t.u16(at + 2) + i, value));
  else {
    const count = t.u16(at + 2);
    t.checkCount(at + 4, count, 6);
    for (let i = 0; i < count; i++) {
      const range = at + 4 + i * 6;
      const [start, end, cls] = [t.u16(range), t.u16(range + 2), t.u16(range + 4)];
      if (cls === 0) continue;
      for (let gid = start; gid <= end; gid++) add(gid, cls);
    }
  }
  return classes;
}

/** Glyph IDs by class. */
export function membersOf(classes: Map<number, number>): Map<number, number[]> {
  const members = new Map<number, number[]>();
  for (const [gid, value] of classes) {
    let list = members.get(value);
    if (!list) {
      list = [];
      members.set(value, list);
    }
    list.push(gid);
  }
  return members;
}
