/** maxp, head, hhea and hmtx, name, OS/2 and post. */
import type { Validation } from "./context.js";

const MAXP_CFF = 0x00005000;
const MAXP_TRUETYPE = 0x00010000;

export function checkMaxp(v: Validation): void {
  const t = v.tables.get("maxp");
  if (!t) return;
  const version = t.u32(0);
  if (version !== MAXP_CFF && version !== MAXP_TRUETYPE) v.error("maxp", `unknown version 0x${version.toString(16)}`);
  if (version === MAXP_TRUETYPE && t.length < 32) v.error("maxp", `version 1.0 needs 32 bytes, has ${t.length}`);
  v.numGlyphs = t.u16(4);
  if (v.numGlyphs === 0) v.error("maxp", "numGlyphs is 0 (.notdef is required)");
  const hasGlyf = v.tables.has("glyf");
  if (hasGlyf && version !== MAXP_TRUETYPE) v.error("maxp", "TrueType outlines need maxp version 1.0");
  if (!hasGlyf && version === MAXP_TRUETYPE) v.warn("maxp", "CFF outlines use maxp version 0.5");
}

export function checkHead(v: Validation): void {
  const t = v.tables.get("head");
  if (!t) return;
  if (t.length < 54) v.error("head", `table is ${t.length} bytes, needs 54`);
  if (t.u16(0) !== 1) v.error("head", `majorVersion ${t.u16(0)} is not 1`);
  if (t.u32(12) !== 0x5f0f3cf5) v.error("head", "magicNumber is not 0x5F0F3CF5");
  const unitsPerEm = t.u16(18);
  if (unitsPerEm < 16 || unitsPerEm > 16384) v.error("head", `unitsPerEm ${unitsPerEm} is outside 16..16384`);
  if (t.i16(36) > t.i16(40) || t.i16(38) > t.i16(42)) v.warn("head", "font bounding box has min > max");
  const locaFormat = t.i16(50);
  if (locaFormat !== 0 && locaFormat !== 1) v.error("head", `indexToLocFormat ${locaFormat} is not 0 or 1`);
  if (t.i16(52) !== 0) v.error("head", "glyphDataFormat is not 0");
}

export function checkHhea(v: Validation): void {
  const t = v.tables.get("hhea");
  if (!t) return;
  if (t.length < 36) v.error("hhea", `table is ${t.length} bytes, needs 36`);
  if (t.u16(0) !== 1) v.error("hhea", `majorVersion ${t.u16(0)} is not 1`);
  if (t.i16(32) !== 0) v.error("hhea", "metricDataFormat is not 0");
  const metrics = t.u16(34);
  if (metrics === 0) v.error("hhea", "numberOfHMetrics is 0");
  if (v.numGlyphs < 0) return;
  if (metrics > v.numGlyphs) v.error("hhea", `numberOfHMetrics ${metrics} exceeds numGlyphs ${v.numGlyphs}`);
  const hmtx = v.tables.get("hmtx");
  const needed = 4 * Math.min(metrics, v.numGlyphs) + 2 * Math.max(0, v.numGlyphs - metrics);
  if (hmtx && hmtx.length < needed) {
    v.error("hmtx", `table is ${hmtx.length} bytes, numGlyphs and numberOfHMetrics need ${needed}`);
  }
}

export function checkName(v: Validation): void {
  const t = v.tables.get("name");
  if (!t) return;
  const format = t.u16(0);
  if (format > 1) v.error("name", `format ${format} is not 0 or 1`);
  const count = t.u16(2);
  const storage = t.u16(4);
  if (storage > t.length) return v.error("name", `string storage offset ${storage} is past the table end`);
  let previous: number[] | null = null;
  let sorted = true;
  for (let i = 0; i < count; i++) {
    const record = 6 + i * 12;
    const key = [0, 2, 4, 6].map((field) => t.u16(record + field));
    if (previous) {
      let same = true;
      for (let j = 0; j < 4; j++) {
        if (key[j] !== previous[j]) {
          if (key[j] < previous[j]) sorted = false;
          same = false;
          break;
        }
      }
      if (same) v.warn("name", `duplicate name record for nameID ${key[3]}`);
    }
    previous = key;
    const length = t.u16(record + 8);
    const offset = t.u16(record + 10);
    if (storage + offset + length > t.length) v.error("name", `record ${i} (nameID ${t.u16(record + 6)}) string runs past the table`);
  }
  if (!sorted) v.warn("name", "name records are not sorted");
  if (storage < 6 + count * 12) v.error("name", "string storage overlaps the name records");
}

/** Bytes OS/2 takes, by version. */
const OS2_SIZES = [78, 86, 96, 96, 96, 100];

export function checkOS2(v: Validation): void {
  const t = v.tables.get("OS/2");
  if (!t) return;
  const version = t.u16(0);
  const needed: number | undefined = OS2_SIZES[version];
  if (needed === undefined) v.error("OS/2", `unknown version ${version}`);
  else if (t.length < needed) v.error("OS/2", `version ${version} needs ${needed} bytes, has ${t.length}`);
  const weight = t.u16(4);
  if (weight < 1 || weight > 1000) v.warn("OS/2", `usWeightClass ${weight} is outside 1..1000`);
  const width = t.u16(6);
  if (width < 1 || width > 9) v.warn("OS/2", `usWidthClass ${width} is outside 1..9`);
}

const POST_WITH_NAMES = 0x00020000;
const POST_WITHOUT_NAMES = [0x00010000, 0x00025000, 0x00030000];
const STANDARD_NAMES = 258;

export function checkPost(v: Validation): void {
  const t = v.tables.get("post");
  if (!t) return;
  const version = t.u32(0);
  if (t.length < 32) v.error("post", `table is ${t.length} bytes, needs 32`);
  if (version !== POST_WITH_NAMES) {
    if (!POST_WITHOUT_NAMES.includes(version)) v.error("post", `unknown version 0x${version.toString(16)}`);
    return;
  }
  const count = t.u16(32);
  if (v.numGlyphs >= 0 && count !== v.numGlyphs) v.error("post", `numGlyphs ${count} differs from maxp numGlyphs ${v.numGlyphs}`);
  let maxIndex = 0;
  for (let i = 0; i < count; i++) maxIndex = Math.max(maxIndex, t.u16(34 + i * 2));
  let at = 34 + count * 2;
  let names = 0;
  while (at < t.length) {
    v.tick();
    at += 1 + t.u8(at);
    names++;
  }
  if (at > t.length) v.error("post", "glyph name strings run past the table");
  if (maxIndex >= STANDARD_NAMES + names) v.error("post", `glyphNameIndex ${maxIndex} refers past the ${names} names stored`);
}
