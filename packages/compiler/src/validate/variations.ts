/** Variable font tables: fvar, HVAR, MVAR and STAT. */
import type { Validation, View } from "./context.js";

function checkItemVariationStore(v: Validation, table: string, store: View, expectedAxes: number): void {
  const format = store.u16(0);
  if (format !== 1) {
    v.error(table, `unknown ItemVariationStore format ${format}`);
    return;
  }
  const regionListAt = store.u32(2);
  const dataCount = store.u16(6);
  if (!store.has(8, dataCount * 4)) {
    v.error(table, "ItemVariationStore data offsets run past the table");
    return;
  }
  if (!store.has(regionListAt, 4)) {
    v.error(table, "ItemVariationStore regionListOffset is out of range");
    return;
  }
  const axisCount = store.u16(regionListAt);
  const regionCount = store.u16(regionListAt + 2);
  if (expectedAxes >= 0 && axisCount !== expectedAxes) {
    v.error(table, `ItemVariationStore axisCount ${axisCount} differs from fvar axisCount ${expectedAxes}`);
  }
  if (!store.has(regionListAt + 4, regionCount * axisCount * 6)) {
    v.error(table, "ItemVariationStore regions run past the table");
  }
  for (let i = 0; i < dataCount; i++) {
    v.tick();
    const dataAt = store.u32(8 + i * 4);
    if (dataAt === 0) continue;
    if (!store.has(dataAt, 6)) {
      v.error(table, `ItemVariationData ${i} offset ${dataAt} is out of range`);
      continue;
    }
    const itemCount = store.u16(dataAt);
    const wordField = store.u16(dataAt + 2);
    const wordCount = wordField & 0x7fff;
    const isLong = (wordField & 0x8000) !== 0;
    const regIdxCount = store.u16(dataAt + 4);
    if (wordCount > regIdxCount) {
      v.error(table, `ItemVariationData ${i} wordDeltaCount ${wordCount} exceeds regionIndexCount ${regIdxCount}`);
    }
    if (!store.has(dataAt + 6, regIdxCount * 2)) {
      v.error(table, `ItemVariationData ${i} region indices run past the table`);
      continue;
    }
    for (let r = 0; r < regIdxCount; r++) {
      v.tick();
      const idx = store.u16(dataAt + 6 + r * 2);
      if (idx >= regionCount) {
        v.error(table, `ItemVariationData ${i} region index ${idx} exceeds regionCount ${regionCount}`);
      }
    }
    const rowSize = wordCount * (isLong ? 4 : 2) + (regIdxCount - wordCount) * (isLong ? 2 : 1);
    const rowsAt = dataAt + 6 + regIdxCount * 2;
    if (itemCount > 0 && rowSize > 0 && !store.has(rowsAt, itemCount * rowSize)) {
      v.error(table, `ItemVariationData ${i} delta rows run past the table`);
    }
  }
}

export function checkFvar(v: Validation): void {
  const t = v.tables.get("fvar");
  if (!t) return;
  if (t.u16(0) !== 1 || t.u16(2) !== 0) v.error("fvar", `unknown version ${t.u16(0)}.${t.u16(2)}`);
  const axesAt = t.u16(4);
  const axisCount = t.u16(8);
  const axisSize = t.u16(10);
  const instanceCount = t.u16(12);
  const instanceSize = t.u16(14);
  if (axesAt < 16) v.error("fvar", `axesArrayOffset ${axesAt} overlaps header`);
  if (axisSize < 20) v.error("fvar", `axisSize ${axisSize} is smaller than 20`);
  if (instanceSize < 4 + axisCount * 4) v.error("fvar", `instanceSize ${instanceSize} is smaller than ${4 + axisCount * 4}`);
  if (!t.has(axesAt, axisCount * axisSize)) {
    v.error("fvar", "axis records run past the table");
    return;
  }
  for (let i = 0; i < axisCount; i++) {
    v.tick();
    const at = axesAt + i * axisSize;
    const min = t.i32(at + 4);
    const def = t.i32(at + 8);
    const max = t.i32(at + 12);
    if (min > def || def > max) v.error("fvar", `axis ${i} has out-of-order range [${min}, ${def}, ${max}]`);
  }
  const instancesAt = axesAt + axisCount * axisSize;
  if (instanceCount > 0 && !t.has(instancesAt, instanceCount * instanceSize)) {
    v.error("fvar", "instance records run past the table");
    return;
  }
  if (instanceSize >= 4 + axisCount * 4 + 2) {
    for (let i = 0; i < instanceCount; i++) {
      const psId = t.u16(instancesAt + i * instanceSize + 4 + axisCount * 4);
      if (psId !== 0xffff && (psId < 256 || psId > 32767)) {
        v.error("fvar", `instance ${i} postScriptNameID ${psId} is out of range`);
      }
    }
  }
}

export function checkHvar(v: Validation): void {
  const t = v.tables.get("HVAR");
  if (!t) return;
  if (t.u16(0) !== 1 || t.u16(2) !== 0) v.error("HVAR", `unknown version ${t.u16(0)}.${t.u16(2)}`);
  const storeAt = t.u32(4);
  if (storeAt === 0 || storeAt >= t.length) v.error("HVAR", "itemVariationStoreOffset is out of range");
  else {
    const fvar = v.tables.get("fvar");
    const expectedAxes = fvar && fvar.has(8, 2) ? fvar.u16(8) : -1;
    checkItemVariationStore(v, "HVAR", t.part(storeAt, t.length - storeAt), expectedAxes);
  }
  for (const [label, offset] of [["advanceWidthMappingOffset", 8], ["lsbMappingOffset", 12], ["rsbMappingOffset", 16]] as const) {
    const mapAt = t.u32(offset);
    if (mapAt !== 0 && mapAt >= t.length) v.error("HVAR", `${label} is out of range`);
  }
}

export function checkMvar(v: Validation): void {
  const t = v.tables.get("MVAR");
  if (!t) return;
  if (t.u16(0) !== 1 || t.u16(2) !== 0) v.error("MVAR", `unknown version ${t.u16(0)}.${t.u16(2)}`);
  const recordSize = t.u16(6);
  const count = t.u16(8);
  const storeAt = t.u16(10);
  if (recordSize < 8) {
    v.error("MVAR", `valueRecordSize ${recordSize} is smaller than 8`);
    return;
  }
  if (!t.has(12, count * recordSize)) {
    v.error("MVAR", "value records run past the table");
    return;
  }
  let prevTag = -1;
  for (let i = 0; i < count; i++) {
    v.tick();
    const at = 12 + i * recordSize;
    const tag = t.u32(at);
    if (tag < prevTag) v.error("MVAR", "value records are not sorted by tag");
    prevTag = tag;
  }
  if (count > 0 && storeAt === 0) v.error("MVAR", "itemVariationStoreOffset is 0 with value records present");
  if (storeAt !== 0) {
    if (storeAt >= t.length) v.error("MVAR", "itemVariationStoreOffset is out of range");
    else {
      const fvar = v.tables.get("fvar");
      const expectedAxes = fvar && fvar.has(8, 2) ? fvar.u16(8) : -1;
      checkItemVariationStore(v, "MVAR", t.part(storeAt, t.length - storeAt), expectedAxes);
    }
  }
}

export function checkAvar(v: Validation): void {
  const t = v.tables.get("avar");
  if (!t) return;
  const major = t.u16(0);
  if (major !== 1 && major !== 2) v.error("avar", `unknown majorVersion ${major}`);
  const axisCount = t.u16(6);
  const fvar = v.tables.get("fvar");
  if (fvar && fvar.has(8, 2) && axisCount !== fvar.u16(8)) {
    v.error("avar", `axisCount ${axisCount} differs from fvar axisCount ${fvar.u16(8)}`);
  }
  let at = 8;
  for (let i = 0; i < axisCount; i++) {
    if (!t.has(at, 2)) {
      v.error("avar", `axis ${i} segment map runs past the table`);
      return;
    }
    const pairs = t.u16(at);
    at += 2;
    if (!t.has(at, pairs * 4)) {
      v.error("avar", `axis ${i} value maps run past the table`);
      return;
    }
    let prevFrom = -Infinity;
    let prevTo = -Infinity;
    for (let p = 0; p < pairs; p++) {
      v.tick();
      const from = t.i16(at + p * 4) / 16384;
      const to = t.i16(at + p * 4 + 2) / 16384;
      if (p > 0 && from <= prevFrom) v.error("avar", `axis ${i} fromCoord is not strictly increasing`);
      if (p > 0 && to < prevTo) v.error("avar", `axis ${i} toCoord decreases`);
      prevFrom = from;
      prevTo = to;
    }
    at += pairs * 4;
  }
}

export function checkStat(v: Validation): void {
  const t = v.tables.get("STAT");
  if (!t) return;
  if (t.u16(0) !== 1) v.error("STAT", `unknown majorVersion ${t.u16(0)}`);
  const axisSize = t.u16(4);
  const axisCount = t.u16(6);
  const axesAt = t.u32(8);
  const valueCount = t.u16(12);
  const valuesAt = t.u32(14);
  if (axisSize < 8) v.error("STAT", `designAxisSize ${axisSize} is smaller than 8`);
  if (axisCount > 0 && !t.has(axesAt, axisCount * axisSize)) v.error("STAT", "design axes run past the table");
  if (valueCount === 0) return;
  if (valuesAt === 0 || !t.has(valuesAt, valueCount * 2)) {
    v.error("STAT", "axis value offsets run past the table");
    return;
  }
  for (let i = 0; i < valueCount; i++) {
    v.tick();
    const at = valuesAt + t.u16(valuesAt + i * 2);
    if (!t.has(at, 2)) {
      v.error("STAT", `axis value ${i} offset is out of range`);
      continue;
    }
    const format = t.u16(at);
    if (format < 1 || format > 4) {
      v.error("STAT", `axis value ${i} has unknown format ${format}`);
      continue;
    }
    if (format === 1 && !t.has(at, 12)) v.error("STAT", `axis value ${i} format 1 runs past the table`);
    else if (format === 2 && !t.has(at, 20)) v.error("STAT", `axis value ${i} format 2 runs past the table`);
    else if (format === 3 && !t.has(at, 16)) v.error("STAT", `axis value ${i} format 3 runs past the table`);
    else if (format === 4) {
      if (!t.has(at, 8)) v.error("STAT", `axis value ${i} format 4 header runs past the table`);
      else if (!t.has(at, 8 + t.u16(at + 2) * 6)) v.error("STAT", `axis value ${i} format 4 records run past the table`);
    }
  }
}
