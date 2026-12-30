/** The cmap table. */
import { OutOfBounds, withinBounds, type Validation, type View } from "./context.js";

/** Glyph errors reported per format 4 subtable. */
const MAX_BAD_GLYPHS = 5;

export function checkCmap(v: Validation): void {
  const t = v.tables.get("cmap");
  if (!t) return;
  if (t.u16(0) !== 0) v.error("cmap", `version ${t.u16(0)} is not 0`);
  const count = t.u16(2);
  let previous = -1;
  const checked = new Set<number>();
  for (let i = 0; i < count; i++) {
    const platform = t.u16(4 + i * 8);
    const encoding = t.u16(6 + i * 8);
    const offset = t.u32(8 + i * 8);
    const id = `${platform}/${encoding}`;
    const key = platform * 65536 + encoding;
    if (key <= previous) v.warn("cmap", "encoding records are not sorted by platform and encoding");
    previous = key;
    if (offset >= t.length) {
      v.error("cmap", `subtable ${id} offset ${offset} is outside the table`);
    } else if (!checked.has(offset)) {
      checked.add(offset);
      withinBounds(
        () => checkSubtable(v, t, offset, id),
        () => v.error("cmap", `subtable ${id} runs past the end of the table`)
      );
    }
  }
}

function checkSubtable(v: Validation, t: View, at: number, id: string): void {
  const format = t.u16(at);
  const where = `subtable ${id} format ${format}`;
  switch (format) {
    case 0:
      for (let i = 0; i < 256; i++) v.checkGlyph("cmap", `${where}: mapped`, t.u8(at + 6 + i));
      return;
    case 4:
      return checkFormat4(v, t, at, where);
    case 6: {
      const count = t.u16(at + 8);
      for (let i = 0; i < count; i++) if (!v.checkGlyph("cmap", `${where}: mapped`, t.u16(at + 10 + i * 2))) return;
      return;
    }
    case 12:
    case 13:
      return checkGroups(v, t, at, where, format === 12);
    case 14:
      return checkFormat14(v, t, at, where);
    default:
      v.warn("cmap", `${where}: format is not checked`);
  }
}

function checkFormat4(v: Validation, t: View, at: number, where: string): void {
  const length = t.u16(at + 2);
  if (!t.has(at, length)) v.error("cmap", `${where}: length ${length} runs past the table`);
  const segCountX2 = t.u16(at + 6);
  if (segCountX2 === 0 || segCountX2 % 2) return v.error("cmap", `${where}: segCountX2 ${segCountX2} is not a positive even number`);
  if (!t.has(at, 16 + segCountX2 * 4)) throw new OutOfBounds();

  const endCodes = at + 14;
  const startCodes = endCodes + segCountX2 + 2;
  const deltas = startCodes + segCountX2;
  const rangeOffsets = deltas + segCountX2;
  if (t.u16(endCodes + segCountX2) !== 0) v.warn("cmap", `${where}: reservedPad is not 0`);
  const segments = Array.from({ length: segCountX2 / 2 }, (_, i) => ({ start: t.u16(startCodes + i * 2), end: t.u16(endCodes + i * 2) }));
  let previousEnd = -1;
  segments.forEach(({ start, end }, i) => {
    if (start > end) v.error("cmap", `${where}: segment ${i} starts after it ends`);
    if (start <= previousEnd) v.error("cmap", `${where}: segments are not sorted or overlap at ${i}`);
    previousEnd = Math.max(previousEnd, end);
  });
  if (segments[segments.length - 1].end !== 0xffff) v.error("cmap", `${where}: last segment does not end at 0xFFFF`);

  let badGlyphs = 0;
  segments.forEach(({ start, end }, i) => {
    if (start > end) return;
    const delta = t.u16(deltas + i * 2);
    const rangeOffsetAt = rangeOffsets + i * 2;
    const rangeOffset = t.u16(rangeOffsetAt);
    v.tick(end - start + 1);
    for (let cp = start; cp <= end; cp++) {
      let gid = (cp + delta) & 0xffff;
      if (rangeOffset !== 0) {
        const glyphAt = rangeOffsetAt + rangeOffset + (cp - start) * 2;
        if (!t.has(glyphAt, 2)) return v.error("cmap", `${where}: idRangeOffset of segment ${i} points outside the table`);
        const listed = t.u16(glyphAt);
        gid = listed === 0 ? 0 : (listed + delta) & 0xffff;
      }
      if (cp !== 0xffff && !v.hasGlyph(gid) && badGlyphs++ < MAX_BAD_GLYPHS) {
        v.error("cmap", `${where}: U+${cp.toString(16).toUpperCase().padStart(4, "0")} maps to glyph ${gid}, past numGlyphs ${v.numGlyphs}`);
      }
    }
  });
}

/** Formats 12 (consecutive glyphs per group) and 13 (one glyph per group). */
function checkGroups(v: Validation, t: View, at: number, where: string, consecutive: boolean): void {
  const length = t.u32(at + 4);
  if (!t.has(at, length)) v.error("cmap", `${where}: length ${length} runs past the table`);
  const count = t.u32(at + 12);
  if (!t.has(at + 16, count * 12)) throw new OutOfBounds();
  let previousEnd = -1;
  for (let i = 0; i < count; i++) {
    v.tick();
    const group = at + 16 + i * 12;
    const start = t.u32(group);
    const end = t.u32(group + 4);
    const gid = t.u32(group + 8);
    if (start > end) v.error("cmap", `${where}: group ${i} starts after it ends`);
    if (start <= previousEnd) v.error("cmap", `${where}: groups are not sorted or overlap at ${i}`);
    if (end > 0x10ffff) v.error("cmap", `${where}: group ${i} goes past U+10FFFF`);
    const last = consecutive ? gid + (end - start) : gid;
    if (!v.hasGlyph(last)) v.error("cmap", `${where}: group ${i} maps to glyph ${last}, past numGlyphs ${v.numGlyphs}`);
    previousEnd = Math.max(previousEnd, end);
  }
}

const u24 = (t: View, at: number) => (t.u8(at) << 16) | t.u16(at + 1);

function checkFormat14(v: Validation, t: View, at: number, where: string): void {
  const length = t.u32(at + 2);
  if (length < 10 || !t.has(at, length)) return v.error("cmap", `${where}: length ${length} runs past the table`);
  const count = t.u32(at + 6);
  if (!t.has(at + 10, count * 11)) throw new OutOfBounds();
  let previousSelector = -1;
  for (let i = 0; i < count; i++) {
    v.tick();
    const rec = at + 10 + i * 11;
    const selector = u24(t, rec);
    if (selector <= previousSelector) v.error("cmap", `${where}: variation selectors are not sorted at ${i}`);
    if (selector > 0x10ffff) v.error("cmap", `${where}: variation selector ${selector} goes past U+10FFFF`);
    previousSelector = selector;
    const defaultOffset = t.u32(rec + 3);
    const nonDefaultOffset = t.u32(rec + 7);
    if (defaultOffset !== 0) {
      if (defaultOffset >= length || !t.has(at + defaultOffset, 4)) return v.error("cmap", `${where}: defaultUVSOffset ${defaultOffset} is outside the subtable`);
      const defAt = at + defaultOffset;
      const rangeCount = t.u32(defAt);
      if (!t.has(defAt + 4, rangeCount * 4)) throw new OutOfBounds();
      let prevEnd = -1;
      for (let r = 0; r < rangeCount; r++) {
        v.tick();
        const start = u24(t, defAt + 4 + r * 4);
        const additional = t.u8(defAt + 7 + r * 4);
        const end = start + additional;
        if (start <= prevEnd) v.error("cmap", `${where}: default UVS ranges are not sorted or overlap at ${r}`);
        if (end > 0x10ffff) v.error("cmap", `${where}: default UVS range ${r} goes past U+10FFFF`);
        prevEnd = end;
      }
    }
    if (nonDefaultOffset !== 0) {
      if (nonDefaultOffset >= length || !t.has(at + nonDefaultOffset, 4)) return v.error("cmap", `${where}: nonDefaultUVSOffset ${nonDefaultOffset} is outside the subtable`);
      const ndAt = at + nonDefaultOffset;
      const mapCount = t.u32(ndAt);
      if (!t.has(ndAt + 4, mapCount * 5)) throw new OutOfBounds();
      let prevBase = -1;
      for (let m = 0; m < mapCount; m++) {
        v.tick();
        const entry = ndAt + 4 + m * 5;
        const base = u24(t, entry);
        const gid = t.u16(entry + 3);
        if (base <= prevBase) v.error("cmap", `${where}: non-default UVS mappings are not sorted at ${m}`);
        if (base > 0x10ffff) v.error("cmap", `${where}: non-default UVS base ${base} goes past U+10FFFF`);
        if (!v.checkGlyph("cmap", `${where}: non-default UVS mapped`, gid)) return;
        prevBase = base;
      }
    }
  }
}
