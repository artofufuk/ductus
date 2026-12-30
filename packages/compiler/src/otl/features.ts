/** ScriptList and FeatureList, and whole GSUB and GPOS tables from lookups and their features. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { encodeFeatureVariations, type AxisRange, type FeatureVariation } from "./feature-variations.js";
import { assembleLayoutTable, offsetsFrom, u16, type LayoutLookup } from "./layout.js";

/** Lookup type of Extension lookups. */
export const EXTENSION_TYPE = { GSUB: 7, GPOS: 9 } as const;

/** Lookups that features have in addition where the design space is within `ranges`. */
export interface ConditionalFeatures {
  ranges: AxisRange[];
  features: ReadonlyMap<string, ReadonlyMap<string, number[]>>;
}

const NO_REQUIRED_FEATURE = 0xffff;

/** ScriptList or FeatureList: a count, a tag and offset per record, and the tables. */
function encodeTaggedList(records: { tag: string; table: Uint8Array }[], what: string): Uint8Array {
  const headerSize = 2 + records.length * 6;
  const tables = records.map(({ table }) => table);
  const offsets = offsetsFrom(headerSize, tables, `${what} offset`);
  const w = new BinaryWriter(headerSize);
  w.uint16(u16(records.length, `${what} count`));
  records.forEach(({ tag }, i) => w.tag(tag).uint16(offsets[i]));
  return concatBytes([w.toUint8Array(), ...tables]);
}

function encodeLangSys(featureIndices: number[], requiredIndex = NO_REQUIRED_FEATURE): Uint8Array {
  const rest = requiredIndex === NO_REQUIRED_FEATURE ? featureIndices : featureIndices.filter((index) => index !== requiredIndex);
  const w = new BinaryWriter(6 + rest.length * 2);
  w.uint16(0).uint16(requiredIndex).uint16(u16(rest.length, "LangSys feature count"));
  for (const index of rest) w.uint16(index);
  return w.toUint8Array();
}

function encodeFeature(lookupIndices: number[]): Uint8Array {
  const w = new BinaryWriter(4 + lookupIndices.length * 2);
  w.uint16(0).uint16(u16(lookupIndices.length, "Feature lookup count"));
  for (const index of lookupIndices) w.uint16(index);
  return w.toUint8Array();
}

/** A Script table; `languages` maps language tags to feature indices, "dflt" being the default. */
function encodeScript(scriptTag: string, languages: ReadonlyMap<string, number[]>, records: readonly { tag: string }[], required?: ReadonlyMap<string, string>): Uint8Array {
  const reqOf = (lang: string, features: number[]) => {
    const reqTag = required?.get(`${scriptTag}/${lang}`);
    if (!reqTag) return NO_REQUIRED_FEATURE;
    const found = features.find((idx) => records[idx]?.tag === reqTag);
    return found ?? NO_REQUIRED_FEATURE;
  };
  const dflt = languages.get("dflt");
  const defaultTable = dflt ? encodeLangSys(dflt, reqOf("dflt", dflt)) : new Uint8Array(0);
  const others = [...languages].filter(([tag]) => tag !== "dflt").sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const tables = others.map(([lang, features]) => encodeLangSys(features, reqOf(lang, features)));
  const headerSize = 4 + others.length * 6;
  const offsets = offsetsFrom(headerSize + defaultTable.length, tables, "LangSys offset");
  const w = new BinaryWriter(headerSize);
  w.uint16(dflt ? headerSize : 0).uint16(others.length);
  others.forEach(([tag], i) => w.tag(tag).uint16(offsets[i]));
  return concatBytes([w.toUint8Array(), defaultTable, ...tables]);
}

/** A Script table whose default and other languages share one LangSys. */
function encodeUniformScript(featureIndices: number[], languages: string[]): Uint8Array {
  const headerSize = 4 + languages.length * 6;
  const w = new BinaryWriter(headerSize);
  w.uint16(headerSize).uint16(languages.length);
  for (const tag of languages) w.tag(tag).uint16(headerSize);
  return concatBytes([w.toUint8Array(), encodeLangSys(featureIndices)]);
}

/**
 * Builds a GPOS or GSUB table from encoded lookups and the lookups each
 * feature uses per language system ("script/lang" keys with 4-character tags).
 * Features with the same lookups share a FeatureRecord.
 */
export function encodeLayoutTable(
  lookups: LayoutLookup[],
  featureMap: ReadonlyMap<string, ReadonlyMap<string, number[]>>,
  table: keyof typeof EXTENSION_TYPE,
  conditional: readonly ConditionalFeatures[] = [],
  required?: ReadonlyMap<string, string>
): Uint8Array {
  const more = (tag: string, key: string) => conditional.map(({ features }) => features.get(tag)?.get(key) ?? []);
  const variations = conditional.map(({ ranges }): FeatureVariation => ({ ranges, features: new Map() }));
  // One FeatureRecord per tag and lookup list, sorted by tag; language systems point at them.
  const records: { tag: string; table: Uint8Array }[] = [];
  const scripts = new Map<string, Map<string, number[]>>();
  const inOrder = (indices: number[]) => [...new Set(indices)].sort((a, b) => a - b);
  for (const tag of [...new Set([...featureMap.keys(), ...conditional.flatMap(({ features }) => [...features.keys()])])].sort()) {
    const recordOf = new Map<string, number>();
    const own = featureMap.get(tag);
    const keys = new Set([...(own?.keys() ?? []), ...conditional.flatMap(({ features }) => [...(features.get(tag)?.keys() ?? [])])]);
    for (const key of keys) {
      const used = inOrder(own?.get(key) ?? []);
      const added = more(tag, key);
      if (used.length === 0 && added.every((lookups) => lookups.length === 0)) continue;
      const sameAs = `${used.join()}|${added.map((lookups) => lookups.join()).join("|")}`;
      let record = recordOf.get(sameAs);
      if (record === undefined) {
        record = records.push({ tag, table: encodeFeature(used) }) - 1;
        recordOf.set(sameAs, record);
        added.forEach((lookups, i) => lookups.length > 0 && variations[i].features.set(record!, inOrder([...used, ...lookups])));
      }

      const [script, language] = key.split("/");
      const languages = scripts.get(script) ?? new Map<string, number[]>();
      scripts.set(script, languages.set(language, [...(languages.get(language) ?? []), record]));
    }
  }
  const scriptRecords = [...scripts]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([tag, languages]) => ({ tag, table: encodeScript(tag, languages, records, required) }));
  const activeVariations = variations.filter(({ features }) => features.size > 0);
  return assembleLayoutTable(
    encodeTaggedList(scriptRecords, "Script"),
    encodeTaggedList(records, "Feature"),
    lookups,
    EXTENSION_TYPE[table],
    activeVariations.length > 0 ? encodeFeatureVariations(activeVariations) : undefined
  );
}

/**
 * Builds a GPOS or GSUB table in which every language system of DFLT and
 * Latin, Azerbaijani and Turkish included, uses all features. `features` must
 * be sorted by tag.
 */
export function encodeUniformLayoutTable(
  lookups: LayoutLookup[],
  features: { tag: string; lookups: number[] }[],
  table: keyof typeof EXTENSION_TYPE
): Uint8Array {
  const all = features.map((_, i) => i);
  const scriptList = encodeTaggedList(
    [
      { tag: "DFLT", table: encodeUniformScript(all, []) },
      { tag: "latn", table: encodeUniformScript(all, ["AZE ", "TRK "]) },
    ],
    "Script"
  );
  const featureList = encodeTaggedList(features.map(({ tag, lookups: indices }) => ({ tag, table: encodeFeature(indices) })), "Feature");
  return assembleLayoutTable(scriptList, featureList, lookups, EXTENSION_TYPE[table]);
}
