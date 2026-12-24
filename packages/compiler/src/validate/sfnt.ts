/** The table directory and checksums. */
import { calcSearchParams } from "../binary.js";
import { SFNT_VERSION } from "../sfnt.js";
import { View, type Validation } from "./context.js";

const APPLE_TRUETYPE = 0x74727565; // "true"
const SFNT_VERSIONS: readonly number[] = [SFNT_VERSION.trueType, SFNT_VERSION.cff, APPLE_TRUETYPE];
const REQUIRED_TABLES = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post"];

/** Files whose first four bytes say that the validator does not read them, and why. */
const OTHER_CONTAINERS: ReadonlyMap<number, string> = new Map([
  [0x774f4632, "WOFF/WOFF2 input is not decoded by the validator; validate the sfnt before encoding"], // wOF2
  [0x774f4646, "WOFF/WOFF2 input is not decoded by the validator; validate the sfnt before encoding"], // wOFF
  [0x74746366, "font collections are not supported"], // ttcf
]);

interface Entry {
  tag: string;
  tagValue: number;
  checksum: number;
  offset: number;
  length: number;
}

/** Sum of the big-endian words of a byte range, the last one padded with zeros. */
function sumWords(bytes: Uint8Array, offset: number, length: number): number {
  let sum = 0;
  const end = offset + length;
  const byte = (i: number) => (i < end ? bytes[i] : 0);
  for (let i = offset; i < end; i += 4) sum = (sum + ((byte(i) << 24) | (byte(i + 1) << 16) | (byte(i + 2) << 8) | byte(i + 3))) >>> 0;
  return sum;
}

/** Finds the tables of the font; false when there is no point in looking at them. */
export function checkContainer(v: Validation, bytes: Uint8Array): boolean {
  const fail = (message: string) => {
    v.error("sfnt", message);
    return false;
  };
  if (bytes.length < 12) return fail(`file is ${bytes.length} bytes, shorter than an sfnt header`);
  const file = new View(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0, bytes.length);
  const version = file.u32(0);
  const other = OTHER_CONTAINERS.get(version);
  if (other) return fail(other);
  if (!SFNT_VERSIONS.includes(version)) return fail(`unknown sfnt version 0x${version.toString(16).padStart(8, "0")}`);
  const count = file.u16(4);
  if (count === 0) return fail("table directory is empty");
  if (12 + count * 16 > bytes.length) return fail(`table directory of ${count} entries runs past the end of the file`);
  const { searchRange, entrySelector, rangeShift } = calcSearchParams(count, 16);
  if (file.u16(6) !== searchRange || file.u16(8) !== entrySelector || file.u16(10) !== rangeShift) {
    v.warn("sfnt", "searchRange, entrySelector or rangeShift does not match numTables");
  }

  const placed = checkDirectory(v, file, count);
  checkChecksums(v, file, bytes, placed);
  checkTableSet(v, version);
  return true;
}

/** The entries whose tables lie in the file, by offset. */
function checkDirectory(v: Validation, file: View, count: number): Entry[] {
  const directoryEnd = 12 + count * 16;
  const entries = Array.from({ length: count }, (_, i): Entry => {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(file.u8(at), file.u8(at + 1), file.u8(at + 2), file.u8(at + 3));
    return { tag, tagValue: file.u32(at), checksum: file.u32(at + 4), offset: file.u32(at + 8), length: file.u32(at + 12) };
  });
  entries.slice(1).forEach((entry, i) => {
    const previous = entries[i];
    if (entry.tagValue === previous.tagValue) v.error("sfnt", `table '${entry.tag}' appears more than once`);
    else if (entry.tagValue < previous.tagValue) v.error("sfnt", `table directory is not sorted by tag ('${previous.tag}' before '${entry.tag}')`);
  });

  const placed: Entry[] = [];
  for (const entry of entries) {
    const { tag, offset, length } = entry;
    if (!/^[\x20-\x7e]{4}$/.test(tag)) v.error("sfnt", `table tag ${JSON.stringify(tag)} is not printable ASCII`);
    if (offset % 4 !== 0) v.error(tag, `table offset ${offset} is not 4-byte aligned`);
    if (offset < directoryEnd || !file.has(offset, length)) {
      v.error(tag, `table at ${offset} (+${length}) lies outside the file data`);
      continue;
    }
    placed.push(entry);
    if (!v.tables.has(tag)) v.tables.set(tag, file.part(offset, length));
  }
  placed.sort((a, b) => a.offset - b.offset);
  placed.slice(1).forEach((entry, i) => {
    const previous = placed[i];
    if (entry.offset < previous.offset + previous.length) v.error(entry.tag, `table overlaps '${previous.tag}'`);
  });
  return placed;
}

function checkChecksums(v: Validation, file: View, bytes: Uint8Array, entries: Entry[]): void {
  for (const { tag, checksum, offset, length } of entries) {
    let sum = sumWords(bytes, offset, length);
    // head is summed with its checkSumAdjustment taken as zero.
    if (tag === "head" && length >= 12) sum = (sum - file.u32(offset + 8)) >>> 0;
    if (sum !== checksum) v.error(tag, `checksum 0x${checksum.toString(16)} in the directory, table sums to 0x${sum.toString(16)}`);
  }
  if (v.tables.get("head")?.has(8, 4) && sumWords(bytes, 0, bytes.length) !== 0xb1b0afba) {
    v.error("head", "checkSumAdjustment does not make the file sum to 0xB1B0AFBA");
  }
}

function checkTableSet(v: Validation, version: number): void {
  for (const tag of REQUIRED_TABLES) if (!v.tables.has(tag)) v.error(tag, "required table is missing");
  const hasGlyf = v.tables.has("glyf");
  const hasCff = v.tables.has("CFF ") || v.tables.has("CFF2");
  if (!hasGlyf && !hasCff) v.error("sfnt", "font has neither glyf nor CFF outlines");
  if (version === SFNT_VERSION.cff && !hasCff) v.error("sfnt", "OTTO font without a CFF table");
  if (hasGlyf && !v.tables.has("loca")) v.error("loca", "glyf table without loca");
}
