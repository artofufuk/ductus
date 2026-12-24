/** Anchor tables, and blocks of anchors behind 16-bit offsets. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { u16 } from "./layout.js";

/** VariationIndex of each coordinate that varies, as (outer << 16) | inner. */
export interface AnchorVariation {
  x?: number;
  y?: number;
}

export interface Anchor {
  x: number;
  y: number;
  /** Contour point index (anchor format 2). */
  point?: number;
  /** Set in a variable font when a coordinate varies (anchor format 3). */
  vary?: AnchorVariation;
}

/** The VariationIndex of each coordinate, x first. */
function deviceIndices(anchor: Anchor): (number | undefined)[] {
  return anchor.vary ? [anchor.vary.x, anchor.vary.y] : [undefined, undefined];
}

/** Bytes `encodeAnchor` takes; 0 for no anchor. */
export function anchorSize(anchor: Anchor | null): number {
  if (!anchor) return 0;
  const devices = deviceIndices(anchor).filter((d) => d !== undefined).length;
  if (devices > 0) return 10 + devices * 6;
  return anchor.point === undefined ? 6 : 8;
}

/**
 * Anchor format 1; format 2 with a contour point; or format 3 with a
 * VariationIndex device table for each coordinate that varies. Device offsets
 * count from the anchor, so the tables travel with it.
 */
export function encodeAnchor(anchor: Anchor): Uint8Array {
  const w = new BinaryWriter(anchorSize(anchor));
  const devices = deviceIndices(anchor);
  if (devices.every((d) => d === undefined)) {
    w.uint16(anchor.point === undefined ? 1 : 2).int16(anchor.x).int16(anchor.y);
    if (anchor.point !== undefined) w.uint16(anchor.point);
    return w.toUint8Array();
  }
  w.uint16(3).int16(anchor.x).int16(anchor.y);
  let next = 10;
  for (const d of devices) {
    w.uint16(d === undefined ? 0 : next);
    if (d !== undefined) next += 6;
  }
  for (const d of devices) {
    // deltaSetOuterIndex, deltaSetInnerIndex, deltaFormat = VARIATION_INDEX
    if (d !== undefined) w.uint16(d >>> 16).uint16(d & 0xffff).uint16(0x8000);
  }
  return w.toUint8Array();
}

/** Anchors laid out from `start` bytes on, with the offset of each; 0 for no anchor. */
export function anchorBlock(anchors: (Anchor | null)[], start: number): { offsets: number[]; data: Uint8Array } {
  const tables: Uint8Array[] = [];
  let next = start;
  const offsets = anchors.map((anchor) => {
    if (!anchor) return 0;
    const table = encodeAnchor(anchor);
    const at = u16(next, "anchor offset");
    tables.push(table);
    next += table.length;
    return at;
  });
  return { offsets, data: concatBytes(tables) };
}
