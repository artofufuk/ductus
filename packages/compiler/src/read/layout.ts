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

const tagOf = (t: View, at: number) => String.fromCharCode(t.u8(at), t.u8(at + 1), t.u8(at + 2), t.u8(at + 3));
const tail = (t: View, at: number) => t.part(at, t.length - at);
export const list16 = (t: View, at: number, count: number) => Array.from({ length: count }, (_, i) => t.u16(at + i * 2));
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

  const features = Array.from({ length: t.u16(featuresAt) }, (_, i) => {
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
    for (const index of required === 0xffff ? own : [required, ...own]) {
      const feature = features[index];
      if (!feature) continue;
      systemsOf.set(index, [...(systemsOf.get(index) ?? []), { script, language }]);
      const all = byTag.get(feature.tag) ?? new Set();
      for (const lookup of feature.lookups) all.add(lookup);
      byTag.set(feature.tag, all);
    }
    for (const [tag, all] of byTag) uses.push({ tag, script, language, lookups: [...all].sort((a, b) => a - b) });
  };
  if (scriptsAt === 0) return { lookups, uses, conditional: [] };
  for (let i = 0; i < t.u16(scriptsAt); i++) {
    const script = tagOf(t, scriptsAt + 2 + i * 6);
    const at = scriptsAt + t.u16(scriptsAt + 2 + i * 6 + 4);
    if (t.u16(at) !== 0) addSystem(script, "dflt", at + t.u16(at));
    for (let l = 0; l < t.u16(at + 2); l++) addSystem(script, tagOf(t, at + 4 + l * 6), at + t.u16(at + 4 + l * 6 + 4));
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
  return Array.from({ length: t.u32(4) }, (_, i) => {
    const [conditionsAt, featuresAt] = [t.u32(8 + i * 8), t.u32(12 + i * 8)];
    const ranges = conditionsAt === 0 ? [] : Array.from({ length: t.u16(conditionsAt) }, (_, c) => {
      const at = conditionsAt + t.u32(conditionsAt + 2 + c * 4);
      return { axis: t.u16(at + 2), min: t.i16(at + 4) / 0x4000, max: t.i16(at + 6) / 0x4000 };
    });
    const uses = featuresAt === 0 ? [] : Array.from({ length: t.u16(featuresAt + 4) }, (_, f) => {
      const at = featuresAt + 6 + f * 6;
      const feature = featuresAt + t.u32(at + 2);
      return usesOf(t.u16(at), list16(t, feature + 4, t.u16(feature + 2)));
    }).flat();
    return { ranges, uses };
  }).filter(({ uses }) => uses.length > 0);
}

/** Glyph IDs of a coverage table, in the order of their coverage index. */
export function readCoverage(t: View, at: number): number[] {
  const count = t.u16(at + 2);
  if (t.u16(at) === 1) return list16(t, at + 4, count);
  const glyphs: number[] = [];
  for (let i = 0; i < count; i++) {
    const range = at + 4 + i * 6;
    for (let gid = t.u16(range); gid <= t.u16(range + 2); gid++) glyphs.push(gid);
  }
  return glyphs;
}

/** Class by glyph ID; glyphs that are not in the map have class 0. */
export function readClasses(t: View, at: number): Map<number, number> {
  const classes = new Map<number, number>();
  if (at === 0) return classes;
  const add = (gid: number, value: number) => value !== 0 && classes.set(gid, value);
  if (t.u16(at) === 1) list16(t, at + 6, t.u16(at + 4)).forEach((value, i) => add(t.u16(at + 2) + i, value));
  else {
    for (let i = 0; i < t.u16(at + 2); i++) {
      const range = at + 4 + i * 6;
      for (let gid = t.u16(range); gid <= t.u16(range + 2); gid++) add(gid, t.u16(range + 4));
    }
  }
  return classes;
}

/** Glyph IDs by class. */
export function membersOf(classes: Map<number, number>): Map<number, number[]> {
  const members = new Map<number, number[]>();
  for (const [gid, value] of classes) members.set(value, [...(members.get(value) ?? []), gid]);
  return members;
}
