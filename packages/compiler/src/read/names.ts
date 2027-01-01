/** What a font says about itself: its name table and the characters and names of its glyphs. */
import type { FontProject, LocalizedName } from "@ductus/shared";
import { MAC_STANDARD_NAMES } from "../tables/mac-names.js";
import { decodeMacName, MAC_LANG_TO_TAG, tagForWindowsLanguage } from "../tables/name-languages.js";
import type { View } from "../validate/context.js";

function decodeUtf16(t: View, start: number, length: number): string {
  let text = "";
  for (let c = 0; c + 1 < length; c += 2) {
    const code = t.u16(start + c);
    if (code !== 0) text += String.fromCharCode(code);
  }
  return text.trim();
}

function readLangTags(t: View, recordCount: number, strings: number): string[] {
  if (t.u16(0) !== 1) return [];
  const countAt = 6 + recordCount * 12;
  if (!t.has(countAt, 2)) return [];
  const tagCount = t.u16(countAt);
  if (!t.has(countAt + 2, tagCount * 4)) return [];
  const tags: string[] = [];
  for (let i = 0; i < tagCount; i++) {
    const at = countAt + 2 + i * 4;
    const [len, off] = [t.u16(at), t.u16(at + 2)];
    tags.push(t.has(strings + off, len) ? decodeUtf16(t, strings + off, len) : "");
  }
  return tags;
}

export interface ReadNamesResult {
  /** Best single string per nameID (prefers US English Windows). */
  names: Map<number, string>;
  /** Non-English localized records (nameIDs 0..255). */
  localizedNames: LocalizedName[];
  /** All localized strings keyed by nameID -> BCP-47 language -> text. */
  byIdAndLang: Map<number, Record<string, string>>;
}

/** Reads format 0 and format 1 name tables across all platforms and languages. */
export function readAllNames(t: View | undefined, warnings?: string[]): ReadNamesResult {
  const best = new Map<number, { rank: number; text: string }>();
  const localized = new Map<string, { rank: number; entry: LocalizedName }>();
  const byIdAndLang = new Map<number, Record<string, string>>();
  const warnedMacEncodings = new Set<number>();
  if (!t) return { names: new Map(), localizedNames: [], byIdAndLang };

  const count = t.u16(2);
  const strings = t.u16(4);
  const langTags = readLangTags(t, count, strings);

  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    if (!t.has(at, 12)) break;
    const [platform, encoding, language, id] = [t.u16(at), t.u16(at + 2), t.u16(at + 4), t.u16(at + 6)];
    const [length, offset] = [t.u16(at + 8), t.u16(at + 10)];
    if (!t.has(strings + offset, length)) continue;

    let text: string | null = null;
    let langTag: string | null = null;
    let rank = 0;

    if (platform === 3 || platform === 0) {
      text = decodeUtf16(t, strings + offset, length);
      if (language >= 0x8000 && language - 0x8000 < langTags.length) {
        langTag = langTags[language - 0x8000] || null;
      } else if (platform === 3) {
        langTag = tagForWindowsLanguage(language);
      }
      rank = platform === 3 ? (language === 0x0409 ? 3 : 2) : 2;
    } else if (platform === 1) {
      const bytes = Uint8Array.from({ length }, (_, idx) => t.u8(strings + offset + idx));
      text = decodeMacName(bytes, encoding);
      if (text === null) {
        if (warnings && !warnedMacEncodings.has(encoding)) {
          warnedMacEncodings.add(encoding);
          warnings.push(`name: skipped Mac name record(s) with unsupported encoding ${encoding}`);
        }
        continue;
      }
      langTag = MAC_LANG_TO_TAG[language] ?? null;
      rank = language === 0 ? 1 : 0;
    } else {
      continue;
    }

    if (!text) continue;
    if ((best.get(id)?.rank ?? -1) < rank) best.set(id, { rank, text });

    const isDefaultEnglish = (platform === 3 && language === 0x0409) || langTag?.toLowerCase() === "en" || langTag?.toLowerCase() === "en-us";
    if (langTag && !isDefaultEnglish) {
      const langMap = byIdAndLang.get(id) ?? {};
      if (!langMap[langTag] || platform === 3) langMap[langTag] = text;
      byIdAndLang.set(id, langMap);

      if (id < 256) {
        const key = `${id}\0${langTag}`;
        if ((localized.get(key)?.rank ?? -1) < rank) {
          localized.set(key, { rank, entry: { nameID: id, language: langTag, value: text } });
        }
      }
    }
  }

  const localizedNames = [...localized.values()]
    .map(({ entry }) => entry)
    .sort((a, b) => a.language.localeCompare(b.language) || a.nameID - b.nameID);
  return {
    names: new Map([...best].map(([id, { text }]) => [id, text])),
    localizedNames,
    byIdAndLang,
  };
}

/** The names of a font by ID: English ones for Windows first, then others for Windows, then those for the Mac. */
export function readNames(t: View | undefined): Map<number, string> {
  return readAllNames(t).names;
}

/** Project fields by the name ID that holds them. */
const FIELDS = [
  [0, "copyright"],
  [7, "trademark"],
  [8, "manufacturer"],
  [9, "designer"],
  [10, "description"],
  [11, "manufacturerURL"],
  [12, "designerURL"],
  [13, "license"],
  [14, "licenseURL"],
  [19, "sampleText"],
] as const satisfies readonly (readonly [number, keyof FontProject])[];

export function nameFields(names: ReadonlyMap<number, string>): Partial<FontProject> {
  return Object.fromEntries(FIELDS.flatMap(([id, field]) => (names.has(id) ? [[field, names.get(id)]] : [])));
}

/** How good a cmap subtable is; 0 for one that is not read. */
function cmapRank(platform: number, encoding: number): number {
  if (platform === 3 && encoding === 10) return 5;
  if (platform === 0 && (encoding === 4 || encoding === 6)) return 4;
  if (platform === 3 && encoding === 1) return 3;
  if (platform === 0 && encoding !== 5) return 2;
  return platform === 3 && encoding === 0 ? 1 : 0;
}

/** Glyph IDs by character. */
export function readCmap(t: View | undefined): Map<number, number> {
  const map = new Map<number, number>();
  if (!t) return map;
  let best = { rank: 0, at: 0 };
  for (let i = 0; i < t.u16(2); i++) {
    const at = t.u32(4 + i * 8 + 4);
    const rank = cmapRank(t.u16(4 + i * 8), t.u16(4 + i * 8 + 2));
    if (rank > best.rank && t.has(at, 2)) best = { rank, at };
  }
  const { at } = best;
  if (best.rank === 0) return map;
  const add = (cp: number, gid: number) => {
    // Fonts of symbols have their characters from U+F020 on
    if (gid !== 0) map.set(best.rank === 1 && cp >= 0xf000 && cp <= 0xf0ff ? cp - 0xf000 : cp, gid);
  };
  const format = t.u16(at);
  let mapped = 0;
  const maxMapped = 0x110000;
  if (format === 0) for (let c = 0; c < 256; c++) add(c, t.u8(at + 6 + c));
  else if (format === 6) {
    const count = t.u16(at + 8);
    t.checkCount(at + 10, count, 2);
    for (let i = 0; i < count; i++) add(t.u16(at + 6) + i, t.u16(at + 10 + i * 2));
  } else if (format === 4) {
    const segCountX2 = t.u16(at + 6);
    if (segCountX2 < 2 || (segCountX2 & 1) !== 0) return map;
    const segments = segCountX2 / 2;
    const ends = at + 14;
    const starts = ends + 2 + segments * 2;
    const deltas = starts + segments * 2;
    const offsets = deltas + segments * 2;
    t.checkCount(ends, segments, 2);
    t.checkCount(starts, segments, 2);
    t.checkCount(deltas, segments, 2);
    t.checkCount(offsets, segments, 2);
    for (let s = 0; s < segments; s++) {
      const [start, end] = [t.u16(starts + s * 2), t.u16(ends + s * 2)];
      const [delta, offset] = [t.u16(deltas + s * 2), t.u16(offsets + s * 2)];
      if (start > end) continue;
      for (let cp = start; cp <= end && cp < 0xffff; cp++) {
        if (++mapped > maxMapped) return map;
        const place = offsets + s * 2 + offset + (cp - start) * 2;
        const gid = offset === 0 ? cp : t.has(place, 2) ? t.u16(place) : 0;
        add(cp, gid === 0 && offset !== 0 ? 0 : (gid + delta) & 0xffff);
      }
    }
  } else if (format === 12 || format === 13) {
    const groupCount = t.u32(at + 12);
    t.checkCount(at + 16, groupCount, 12);
    for (let g = 0; g < groupCount; g++) {
      const group = at + 16 + g * 12;
      const [start, end, gid] = [t.u32(group), t.u32(group + 4), t.u32(group + 8)];
      if (start > end || start > 0x10ffff) continue;
      const last = Math.min(end, 0x10ffff);
      for (let cp = start; cp <= last; cp++) {
        if (++mapped > maxMapped) return map;
        add(cp, format === 12 ? gid + cp - start : gid);
      }
    }
  }
  return map;
}

export interface ReadVariationSequence {
  base: number;
  selector: number;
  /** Target glyph ID, or null for the default UVS table. */
  gid: number | null;
}

const MAX_UVS_ENTRIES = 500_000;
const u24 = (t: View, at: number) => (t.u8(at) << 16) | t.u16(at + 1);

/** Unicode Variation Sequences from a cmap format 14 subtable (platform 0, encoding 5). */
export function readVariationSequences(t: View | undefined): ReadVariationSequence[] {
  if (!t) return [];
  let at = -1;
  const recordCount = t.u16(2);
  t.checkCount(4, recordCount, 8);
  for (let i = 0; i < recordCount; i++) {
    const recAt = 4 + i * 8;
    const platform = t.u16(recAt);
    const encoding = t.u16(recAt + 2);
    const offset = t.u32(recAt + 4);
    if (platform === 0 && encoding === 5 && t.has(offset, 10) && t.u16(offset) === 14) {
      at = offset;
      break;
    }
    if (at < 0 && t.has(offset, 10) && t.u16(offset) === 14) at = offset;
  }
  if (at < 0) return [];
  const length = t.u32(at + 2);
  if (length < 10 || !t.has(at, length)) return [];
  const count = t.u32(at + 6);
  t.checkCount(at + 10, count, 11);
  const out: ReadVariationSequence[] = [];
  for (let i = 0; i < count; i++) {
    const rec = at + 10 + i * 11;
    const selector = u24(t, rec);
    const defaultOffset = t.u32(rec + 3);
    const nonDefaultOffset = t.u32(rec + 7);
    if (defaultOffset !== 0) {
      const defAt = at + defaultOffset;
      const rangeCount = t.u32(defAt);
      t.checkCount(defAt + 4, rangeCount, 4);
      for (let r = 0; r < rangeCount; r++) {
        const start = u24(t, defAt + 4 + r * 4);
        const additional = t.u8(defAt + 7 + r * 4);
        const end = Math.min(start + additional, 0x10ffff);
        for (let base = start; base <= end; base++) {
          if (out.length >= MAX_UVS_ENTRIES) return out;
          out.push({ base, selector, gid: null });
        }
      }
    }
    if (nonDefaultOffset !== 0) {
      const ndAt = at + nonDefaultOffset;
      const mapCount = t.u32(ndAt);
      t.checkCount(ndAt + 4, mapCount, 5);
      for (let m = 0; m < mapCount; m++) {
        if (out.length >= MAX_UVS_ENTRIES) return out;
        const entry = ndAt + 4 + m * 5;
        out.push({ base: u24(t, entry), selector, gid: t.u16(entry + 3) });
      }
    }
  }
  return out;
}

/** Glyph names of the post table; none when it leaves them out. */
export function readPostNames(t: View | undefined): (string | undefined)[] {
  if (!t) return [];
  const version = t.u32(0);
  if (version === 0x00010000) return [...MAC_STANDARD_NAMES];
  if (version !== 0x00020000) return [];
  const count = t.u16(32);
  t.checkCount(34, count, 2);
  const own: string[] = [];
  for (let at = 34 + count * 2; t.has(at, 1); ) {
    const length = t.u8(at);
    if (!t.has(at + 1, length)) break;
    own.push(Array.from({ length }, (_, i) => String.fromCharCode(t.u8(at + 1 + i))).join(""));
    at += 1 + length;
  }
  return Array.from({ length: count }, (_, gid) => {
    const index = t.u16(34 + gid * 2);
    return index < 258 ? MAC_STANDARD_NAMES[index] : own[index - 258];
  });
}
