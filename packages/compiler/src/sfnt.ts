/** The SFNT container that holds a font's tables. */
import { BinaryWriter, calcSearchParams, calcTableChecksum } from "./binary.js";

export interface TableEntry {
  tag: string;
  data: Uint8Array;
}

/** sfntVersion of fonts with TrueType outlines and with CFF outlines. */
export const SFNT_VERSION = { trueType: 0x00010000, cff: 0x4f54544f } as const;

const CHECKSUM_MAGIC = 0xb1b0afba;
const HEAD_CHECKSUM_ADJUSTMENT = 8;

/** Lays out `tables` in tag order and sets head's checkSumAdjustment. */
export function assembleSfnt(tables: readonly TableEntry[], sfntVersion: number = SFNT_VERSION.trueType): Uint8Array {
  const sorted = tables.map(withoutAdjustment).sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const { searchRange, entrySelector, rangeShift } = calcSearchParams(sorted.length, 16);
  const headerSize = 12 + sorted.length * 16;
  const w = new BinaryWriter(headerSize + sorted.reduce((n, { data }) => n + data.length + 3, 0));
  w.uint32(sfntVersion).uint16(sorted.length).uint16(searchRange).uint16(entrySelector).uint16(rangeShift);

  let offset = headerSize;
  let headOffset = -1;
  for (const { tag, data } of sorted) {
    if (tag === "head") headOffset = offset;
    w.tag(tag).uint32(calcTableChecksum(data)).uint32(offset).uint32(data.length);
    offset += (data.length + 3) & ~3;
  }
  for (const { data } of sorted) w.bytes(data).pad4();

  const bytes = w.toUint8Array();
  if (headOffset >= 0) {
    const adjustment = (CHECKSUM_MAGIC - calcTableChecksum(bytes)) >>> 0;
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(headOffset + HEAD_CHECKSUM_ADJUSTMENT, adjustment);
  }
  return bytes;
}

/**
 * head is summed with checkSumAdjustment zeroed; a head taken from an
 * assembled font still carries its old adjustment.
 */
function withoutAdjustment(table: TableEntry): TableEntry {
  if (table.tag !== "head" || table.data.length < HEAD_CHECKSUM_ADJUSTMENT + 4) return table;
  const data = table.data.slice();
  data.fill(0, HEAD_CHECKSUM_ADJUSTMENT, HEAD_CHECKSUM_ADJUSTMENT + 4);
  return { tag: table.tag, data };
}
