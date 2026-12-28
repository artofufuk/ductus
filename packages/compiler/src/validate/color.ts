/** CPAL and COLR tables (versions 0 and 1). */
import type { Validation, View } from "./context.js";

const FOREGROUND = 0xffff;

function u24(t: View, offset: number): number {
  return (t.u8(offset) << 16) | t.u16(offset + 1);
}

export function checkCpal(v: Validation): void {
  const t = v.tables.get("CPAL");
  if (!t) return;
  const version = t.u16(0);
  if (version !== 0 && version !== 1) v.error("CPAL", `unknown version ${version}`);
  const entries = t.u16(2);
  const palettes = t.u16(4);
  const colorRecords = t.u16(6);
  const colorsAt = t.u32(8);
  if (entries === 0) v.error("CPAL", "numPaletteEntries is 0");
  if (palettes === 0) v.error("CPAL", "numPalettes is 0");
  if (colorRecords < entries) v.error("CPAL", `numColorRecords ${colorRecords} is smaller than numPaletteEntries ${entries}`);
  if (colorsAt < 12 + palettes * 2) v.error("CPAL", "colorRecordsArrayOffset overlaps palette indices");
  if (colorsAt + colorRecords * 4 > t.length) v.error("CPAL", "color records run past the table");
  for (let i = 0; i < palettes; i++) {
    v.tick();
    const first = t.u16(12 + i * 2);
    if (first + entries > colorRecords) v.error("CPAL", `palette ${i} runs past numColorRecords ${colorRecords}`);
  }
}

export function checkColr(v: Validation): void {
  const t = v.tables.get("COLR");
  if (!t) return;
  const cpal = v.tables.get("CPAL");
  if (!cpal) v.error("COLR", "COLR requires a CPAL table");
  const cpalEntries = cpal && cpal.has(0, 4) ? cpal.u16(2) : -1;

  const version = t.u16(0);
  if (version !== 0 && version !== 1) {
    v.error("COLR", `unknown version ${version}`);
    return;
  }
  const baseCount = t.u16(2);
  const basesAt = t.u32(4);
  const layersAt = t.u32(8);
  const layerCount = t.u16(12);
  if (baseCount > 0 && basesAt + baseCount * 6 > t.length) v.error("COLR", "base glyph records run past the table");
  if (layerCount > 0 && layersAt + layerCount * 4 > t.length) v.error("COLR", "layer records run past the table");

  let prevGid = -1;
  for (let i = 0; i < baseCount; i++) {
    v.tick();
    const at = basesAt + i * 6;
    if (!t.has(at, 6)) break;
    const gid = t.u16(at);
    v.checkGlyph("COLR", "base", gid);
    if (gid <= prevGid) v.error("COLR", `base glyph ${gid} is not strictly after ${prevGid}`);
    prevGid = gid;
    const first = t.u16(at + 2);
    const count = t.u16(at + 4);
    if (first + count > layerCount) v.error("COLR", `base glyph ${gid} layers run past numLayerRecords ${layerCount}`);
  }

  for (let i = 0; i < layerCount; i++) {
    v.tick();
    const at = layersAt + i * 4;
    if (!t.has(at, 4)) break;
    v.checkGlyph("COLR", "layer", t.u16(at));
    const paletteIndex = t.u16(at + 2);
    if (paletteIndex !== FOREGROUND && cpalEntries >= 0 && paletteIndex >= cpalEntries) {
      v.error("COLR", `layer ${i} paletteIndex ${paletteIndex} is past numPaletteEntries ${cpalEntries}`);
    }
  }

  if (version !== 1) return;
  const baseListAt = t.u32(14);
  const layerListAt = t.u32(18);
  const clipListAt = t.u32(22);
  const varMapAt = t.u32(26);
  const varStoreAt = t.u32(30);

  if (baseListAt !== 0) {
    if (baseListAt >= t.length) v.error("COLR", "baseGlyphListOffset is past the table");
    else checkBaseGlyphList(v, t.part(baseListAt, t.length - baseListAt));
  }
  if (layerListAt !== 0) {
    if (layerListAt >= t.length) v.error("COLR", "layerListOffset is past the table");
    else checkLayerList(v, t.part(layerListAt, t.length - layerListAt));
  }
  if (clipListAt !== 0) {
    if (clipListAt >= t.length) v.error("COLR", "clipListOffset is past the table");
    else checkClipList(v, t.part(clipListAt, t.length - clipListAt));
  }
  if (varMapAt !== 0 && varMapAt >= t.length) v.error("COLR", "varIndexMapOffset is past the table");
  if (varStoreAt !== 0 && varStoreAt >= t.length) v.error("COLR", "itemVariationStoreOffset is past the table");
}

function checkBaseGlyphList(v: Validation, list: View): void {
  const count = list.u32(0);
  if (4 + count * 6 > list.length) {
    v.error("COLR", "baseGlyphPaintRecords run past BaseGlyphList");
    return;
  }
  let prev = -1;
  for (let i = 0; i < count; i++) {
    v.tick();
    const at = 4 + i * 6;
    const gid = list.u16(at);
    v.checkGlyph("COLR", "painted base", gid);
    if (gid <= prev) v.error("COLR", `painted base glyph ${gid} is not strictly after ${prev}`);
    prev = gid;
    const paintAt = list.u32(at + 2);
    if (paintAt === 0 || paintAt >= list.length) v.error("COLR", `painted base glyph ${gid} paint offset ${paintAt} is out of range`);
  }
}

function checkLayerList(v: Validation, list: View): void {
  const count = list.u32(0);
  if (4 + count * 4 > list.length) {
    v.error("COLR", "paintOffsets run past LayerList");
    return;
  }
  for (let i = 0; i < count; i++) {
    v.tick();
    const paintAt = list.u32(4 + i * 4);
    if (paintAt === 0 || paintAt >= list.length) v.error("COLR", `LayerList paint ${i} offset ${paintAt} is out of range`);
  }
}

function checkClipList(v: Validation, list: View): void {
  const format = list.u8(0);
  if (format !== 1) {
    v.error("COLR", `unknown ClipList format ${format}`);
    return;
  }
  const count = list.u32(1);
  if (5 + count * 7 > list.length) {
    v.error("COLR", "ClipRecords run past ClipList");
    return;
  }
  let prevEnd = -1;
  for (let i = 0; i < count; i++) {
    v.tick();
    const at = 5 + i * 7;
    const start = list.u16(at);
    const end = list.u16(at + 2);
    const boxAt = u24(list, at + 4);
    if (start > end) v.error("COLR", `ClipRecord ${i} has startGlyphID ${start} > endGlyphID ${end}`);
    if (start <= prevEnd) v.error("COLR", `ClipRecord ${i} overlaps previous range ending at ${prevEnd}`);
    prevEnd = end;
    v.checkGlyph("COLR", "clip", end);
    if (!list.has(boxAt, 1)) {
      v.error("COLR", `ClipRecord ${i} clipBoxOffset ${boxAt} is out of range`);
      continue;
    }
    const boxFormat = list.u8(boxAt);
    const need = boxFormat === 1 ? 9 : boxFormat === 2 ? 13 : 0;
    if (need === 0) v.error("COLR", `ClipRecord ${i} has unknown ClipBox format ${boxFormat}`);
    else if (!list.has(boxAt, need)) v.error("COLR", `ClipRecord ${i} ClipBox runs past ClipList`);
  }
}
