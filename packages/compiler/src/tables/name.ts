/** The name table. */
import type { FontProject } from "@ductus/shared";
import { BinaryWriter, encodeUtf16BE } from "../binary.js";
import { fontVersion } from "./metrics.js";
import { windowsLanguageForTag } from "./name-languages.js";
import { vendorTag } from "./os2.js";
import { styleFlags } from "./style.js";

export interface NameRecord {
  nameID: number;
  value: string;
  platformID?: number | undefined;
  encodingID?: number | undefined;
  languageID?: number | undefined;
  /** BCP-47 language tag (mapped to a Windows LCID when known, or a format 1 langTag otherwise). */
  language?: string | undefined;
}

/** Windows, Unicode BMP, US English. */
const ENCODING = { platformID: 3, encodingID: 1, languageID: 0x0409 } as const;

interface ResolvedRecord {
  platformID: number;
  encodingID: number;
  languageID: number;
  nameID: number;
  value: string;
}

export function sanitizePostScriptName(name: string, fallback = "Untitled-Regular"): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 63) || fallback;
}

const isAscii = (text: string) => /^[\x21-\x7e]+$/.test(text);

export function projectNames(project: FontProject): NameRecord[] {
  const family = project.familyName || "Untitled";
  const style = project.styleName || "Regular";
  const { major, minor } = fontVersion(project);
  const version = `${major}.${String(minor).padStart(3, "0")}`;
  const { linkedFamily, linkedStyle } = styleFlags(project);
  // Programs that know more than four styles read them here
  const isGrouped = linkedFamily !== family || linkedStyle !== style;
  const psName = sanitizePostScriptName(project.postscriptName || `${family}-${style}`);
  const names: [nameID: number, value: string | undefined][] = [
    [0, project.copyright],
    [1, linkedFamily],
    [2, linkedStyle],
    [3, `${version};${vendorTag(project).trim()};${psName}`],
    [4, style.toLowerCase() === "regular" ? family : `${family} ${style}`],
    [5, `Version ${version}`],
    [6, psName],
    [7, project.trademark],
    [8, project.manufacturer],
    [9, project.designer],
    [10, project.description],
    [11, project.manufacturerURL],
    [12, project.designerURL],
    [13, project.license],
    [14, project.licenseURL],
    [16, isGrouped ? family : undefined],
    [17, isGrouped ? style : undefined],
  ];
  return names.flatMap(([nameID, value]) => (value ? { nameID, value } : []));
}

/** Lengths and offsets of the strings have 16 bits. */
const MAX_STORAGE = 0xffff;

/** Leaves out the longest records until the strings fit the table. */
function fittingRecords(records: ResolvedRecord[], warnings: string[]): ResolvedRecord[] {
  const kept = [...records];
  let size = kept.reduce((sum, { value }) => sum + value.length * 2, 0);
  while (size > MAX_STORAGE) {
    const longest = kept.reduce((a, b) => (b.value.length > a.value.length ? b : a));
    kept.splice(kept.indexOf(longest), 1);
    size -= longest.value.length * 2;
    warnings.push(`name: the strings need more than 64 KB; name ID ${longest.nameID} (${longest.value.length} characters) is left out`);
  }
  return kept;
}

/** Ensures per-language RIBBI consistency and strips non-ASCII PostScript names (ID 6). */
function normalizedLocalized(entries: readonly NameRecord[]): NameRecord[] {
  const byLang = new Map<string, Map<number, string>>();
  const out: NameRecord[] = [];
  for (const entry of entries) {
    if (!entry.value) continue;
    if (entry.nameID === 6 && !isAscii(entry.value)) continue;
    out.push(entry);
    if (entry.language) {
      const m = byLang.get(entry.language) ?? new Map<number, string>();
      m.set(entry.nameID, entry.value);
      byLang.set(entry.language, m);
    }
  }
  for (const [language, map] of byLang) {
    if (language === "en") continue;
    const family = map.get(16) ?? map.get(1);
    const style = map.get(17) ?? map.get(2);
    if (family && !map.has(1)) out.push({ nameID: 1, language, value: family });
    if (family && style && !map.has(4)) out.push({ nameID: 4, language, value: `${family} ${style}`.trim() });
  }
  return out;
}

/** `extra` adds records such as the axis and instance names of a variable font (name IDs 25, 256 and up). */
export function buildNameTable(project: FontProject, warnings: string[], extra: readonly NameRecord[] = []): Uint8Array {
  const langTags: string[] = [];
  const langTagIndex = (tag: string): number => {
    const key = tag.trim();
    const existing = langTags.findIndex((t) => t.toLowerCase() === key.toLowerCase());
    if (existing >= 0) return 0x8000 + existing;
    langTags.push(key);
    return 0x8000 + langTags.length - 1;
  };
  const resolve = (record: NameRecord): ResolvedRecord => {
    const platformID = record.platformID ?? ENCODING.platformID;
    const encodingID = record.encodingID ?? ENCODING.encodingID;
    let languageID = record.languageID;
    if (languageID === undefined) {
      if (record.language) {
        const lcid = windowsLanguageForTag(record.language);
        languageID = lcid !== null ? lcid : langTagIndex(record.language);
      } else {
        languageID = ENCODING.languageID;
      }
    }
    return { platformID, encodingID, languageID, nameID: record.nameID, value: record.value };
  };

  const keyOf = (r: ResolvedRecord) => `${r.platformID}:${r.encodingID}:${r.languageID}:${r.nameID}`;
  const byKey = new Map<string, ResolvedRecord>();
  for (const record of projectNames(project)) {
    const resolved = resolve(record);
    byKey.set(keyOf(resolved), resolved);
  }
  for (const record of normalizedLocalized(project.localizedNames ?? [])) {
    const resolved = resolve(record);
    // One in English is there because somebody wrote it, where the others are put together from the fields
    if (!byKey.has(keyOf(resolved)) || record.language === "en") byKey.set(keyOf(resolved), resolved);
  }
  for (const record of extra) {
    if (!record.value) continue;
    const resolved = resolve(record);
    if (!byKey.has(keyOf(resolved))) byKey.set(keyOf(resolved), resolved);
  }

  const sorted = [...byKey.values()].sort(
    (a, b) => a.platformID - b.platformID || a.encodingID - b.encodingID || a.languageID - b.languageID || a.nameID - b.nameID
  );
  const records = fittingRecords(sorted, warnings);
  const format = langTags.length > 0 ? 1 : 0;
  const langTagSectionSize = format === 1 ? 2 + langTags.length * 4 : 0;
  const storageOffset = 6 + records.length * 12 + langTagSectionSize;
  const storage = new BinaryWriter(256);
  const w = new BinaryWriter(storageOffset + 256);
  w.uint16(format).uint16(records.length).uint16(storageOffset);
  for (const { platformID, encodingID, languageID, nameID, value } of records) {
    const bytes = encodeUtf16BE(value);
    w.uint16(platformID).uint16(encodingID).uint16(languageID);
    w.uint16(nameID).uint16(bytes.length).uint16(storage.length);
    storage.bytes(bytes);
  }
  if (format === 1) {
    w.uint16(langTags.length);
    for (const tag of langTags) {
      const bytes = encodeUtf16BE(tag);
      w.uint16(bytes.length).uint16(storage.length);
      storage.bytes(bytes);
    }
  }
  w.bytes(storage.toUint8Array());
  return w.toUint8Array();
}
