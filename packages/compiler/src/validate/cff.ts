/** The CFF and CFF2 tables: their INDEXes, and the Top DICT as far as the CharStrings offset. */
import { OutOfBounds, type Validation, type View } from "./context.js";

const OP_CHARSTRINGS = 17;

export function checkCff(v: Validation): void {
  const t = v.tables.get("CFF ");
  if (!t) {
    const own = v.tables.get("CFF2");
    if (own) checkCff2(v, own);
    return;
  }
  if (t.u8(0) !== 1) v.error("CFF ", `major version ${t.u8(0)} is not 1`);
  const names = readIndex(v, t, t.u8(2));
  const topDicts = readIndex(v, t, names.end);
  if (topDicts.items.length !== 1) v.error("CFF ", `Top DICT INDEX has ${topDicts.items.length} entries, expected 1`);
  if (topDicts.items.length === 0) return;
  const strings = readIndex(v, t, topDicts.end);
  readIndex(v, t, strings.end); // Global Subrs INDEX
  const charStrings = charStringsOffset(v, t, ...topDicts.items[0]);
  if (charStrings <= 0 || charStrings >= t.length) return v.error("CFF ", "Top DICT has no valid CharStrings offset");
  const count = readIndex(v, t, charStrings).items.length;
  if (v.numGlyphs >= 0 && count !== v.numGlyphs) v.error("CFF ", `${count} charstrings, maxp numGlyphs is ${v.numGlyphs}`);
}

function checkCff2(v: Validation, t: View): void {
  if (t.u8(0) !== 2) v.error("CFF2", `major version ${t.u8(0)} is not 2`);
  const start = t.u8(2);
  const end = start + t.u16(3);
  if (end > t.length) throw new OutOfBounds();
  readIndex(v, t, end, true); // Global Subrs INDEX
  const charStrings = charStringsOffset(v, t, start, end, true);
  if (charStrings <= 0 || charStrings >= t.length) return v.error("CFF2", "Top DICT has no valid CharStrings offset");
  const count = readIndex(v, t, charStrings, true).items.length;
  if (v.numGlyphs >= 0 && count !== v.numGlyphs) v.error("CFF2", `${count} charstrings, maxp numGlyphs is ${v.numGlyphs}`);
}

interface CffIndex {
  items: [start: number, end: number][];
  /** Offset of the byte after the INDEX. */
  end: number;
}

/** The count takes four bytes in CFF2, two before. */
function readIndex(v: Validation, t: View, from: number, isCff2 = false): CffIndex {
  const count = isCff2 ? t.u32(from) : t.u16(from);
  const at = isCff2 ? from + 2 : from;
  if (count === 0) return { items: [], end: at + 2 };
  const offSize = t.u8(at + 2);
  if (offSize < 1 || offSize > 4) throw new Error(`INDEX offSize ${offSize}`);
  const offset = (i: number) => {
    let value = 0;
    for (let k = 0; k < offSize; k++) value = value * 256 + t.u8(at + 3 + i * offSize + k);
    return value;
  };
  if (offset(0) !== 1) throw new Error("INDEX first offset is not 1");
  v.tick(count);
  const base = at + 2 + (count + 1) * offSize; // offsets count from the byte before the data
  const items: CffIndex["items"] = [];
  let previous = 1;
  for (let i = 1; i <= count; i++) {
    const next = offset(i);
    if (next < previous) throw new Error("INDEX offsets decrease");
    items.push([base + previous, base + next]);
    previous = next;
  }
  if (!t.has(base, previous)) throw new OutOfBounds();
  return { items, end: base + previous };
}

/** The CharStrings operand of a DICT, or -1. */
function charStringsOffset(v: Validation, t: View, start: number, end: number, isCff2 = false): number {
  let found = -1;
  let operand = -1; // the last one before an operator
  for (let at = start; at < end; ) {
    v.tick();
    const b0 = t.u8(at++);
    if (b0 <= (isCff2 ? 24 : 21)) {
      if (b0 === OP_CHARSTRINGS) found = operand;
      if (b0 === 12) t.u8(at++); // two-byte operator
      operand = -1;
    } else if (b0 === 28) {
      operand = t.i16(at);
      at += 2;
    } else if (b0 === 29) {
      operand = t.i32(at);
      at += 4;
    } else if (b0 === 30) {
      // A real number ends with a nibble of 0xf.
      for (let more = true; more; ) {
        const nibbles = t.u8(at++);
        more = (nibbles & 0x0f) !== 0x0f && nibbles >> 4 !== 0x0f;
      }
      operand = 0;
    } else if (b0 >= 32 && b0 <= 246) {
      operand = b0 - 139;
    } else if (b0 >= 247 && b0 <= 250) {
      operand = (b0 - 247) * 256 + t.u8(at++) + 108;
    } else if (b0 >= 251 && b0 <= 254) {
      operand = -(b0 - 251) * 256 - t.u8(at++) - 108;
    } else {
      throw new Error(`bad DICT byte ${b0}`);
    }
  }
  return found;
}
