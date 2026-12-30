/** What a font says about itself: its name table and the characters and names of its glyphs. */
import type { FontProject } from "@ductus/shared";
import { MAC_STANDARD_NAMES } from "../tables/mac-names.js";
import type { View } from "../validate/context.js";

/** The names of a font by ID: English ones for Windows first, then others for Windows, then those for the Mac. */
export function readNames(t: View | undefined): Map<number, string> {
  const names = new Map<number, { rank: number; text: string }>();
  if (!t) return new Map();
  const strings = t.u16(4);
  for (let i = 0; i < t.u16(2); i++) {
    const at = 6 + i * 12;
    const [platform, encoding, language, id] = [t.u16(at), t.u16(at + 2), t.u16(at + 4), t.u16(at + 6)];
    const [length, offset] = [t.u16(at + 8), t.u16(at + 10)];
    const isUnicode = platform === 3 || platform === 0;
    if (!isUnicode && !(platform === 1 && encoding === 0)) continue;
    const rank = platform === 3 ? (language === 0x409 ? 3 : 2) : platform === 0 ? 2 : language === 0 ? 1 : 0;
    if (!t.has(strings + offset, length) || (names.get(id)?.rank ?? -1) >= rank) continue;
    let text = "";
    for (let c = 0; c + (isUnicode ? 1 : 0) < length; c += isUnicode ? 2 : 1) {
      const code = isUnicode ? t.u16(strings + offset + c) : t.u8(strings + offset + c);
      if (code !== 0) text += String.fromCharCode(code);
    }
    if (text.trim()) names.set(id, { rank, text: text.trim() });
  }
  return new Map([...names].map(([id, { text }]) => [id, text]));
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
