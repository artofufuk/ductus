/** GPOS value records and single positioning. */
import { BinaryWriter } from "../binary.js";
import { encodeCoverage } from "./coverage.js";
import { splitBySize, u16 } from "./layout.js";

/** x placement, y placement, x advance, y advance: bits 0 to 3 of a value format. */
export type ValueRecord = [number, number, number, number];

export const X_PLACEMENT = 0x1;
export const Y_PLACEMENT = 0x2;
export const X_ADVANCE = 0x4;
export const Y_ADVANCE = 0x8;
/** The field has a device table: a VariationIndex, which moves it between masters. */
export const X_PLACEMENT_DEVICE = 0x10;
export const Y_PLACEMENT_DEVICE = 0x20;
export const X_ADVANCE_DEVICE = 0x40;
export const Y_ADVANCE_DEVICE = 0x80;

/** The value format with a bit for each field that is not zero. */
export function valueFormat(value: ValueRecord): number {
  let format = 0;
  for (let i = 0; i < 4; i++) if (value[i] !== 0) format |= 1 << i;
  return format;
}

/** The fields that each value format has, by format. */
const FIELDS = Array.from({ length: 16 }, (_, format) => [0, 1, 2, 3].filter((i) => format & (1 << i)));
const DEVICE_BITS = [X_PLACEMENT_DEVICE, Y_PLACEMENT_DEVICE, X_ADVANCE_DEVICE, Y_ADVANCE_DEVICE] as const;

/** Bytes a value record of `format` takes. */
export function valueBytes(format: number): number {
  let deviceCount = 0;
  for (const bit of DEVICE_BITS) if (format & bit) deviceCount++;
  return (FIELDS[format & 0xf].length + deviceCount) * 2;
}

export function writeValue(w: BinaryWriter, format: number, value: ValueRecord | undefined): void {
  for (const i of FIELDS[format & 0xf]) w.int16(value ? value[i] : 0);
}

export function sameValue(a: ValueRecord, b: ValueRecord): boolean {
  return a.every((field, i) => field === b[i]);
}

/** SinglePos format 2 (a value record per glyph), split to fit 16-bit offsets. */
export function encodeSinglePositions(values: ReadonlyMap<number, ValueRecord>): Uint8Array[] {
  const entries = [...values].sort((a, b) => a[0] - b[0]);
  const format = entries.reduce((union, [, value]) => union | valueFormat(value), 0);
  const recordBytes = valueBytes(format);
  return splitBySize(entries, () => 2 + recordBytes, 8).map((group) => {
    const coverage = encodeCoverage(group.map(([gid]) => gid));
    const headerSize = 8 + group.length * recordBytes;
    const w = new BinaryWriter(headerSize + coverage.length);
    w.uint16(2).uint16(u16(headerSize, "SinglePos coverage offset")).uint16(format).uint16(group.length);
    for (const [, value] of group) writeValue(w, format, value);
    w.bytes(coverage);
    return w.toUint8Array();
  });
}
