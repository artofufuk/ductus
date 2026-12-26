/** FeatureVariations: other lookups for a feature in a part of the design space. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { offsetsFrom, u16 } from "./layout.js";

/** A range of an axis, in normalized values. */
export interface AxisRange {
  /** Index in fvar. */
  axis: number;
  min: number;
  max: number;
}

/** What replaces the lookups of some features where all `ranges` hold. The first that fits counts. */
export interface FeatureVariation {
  ranges: AxisRange[];
  /** Lookups by feature index. */
  features: Map<number, number[]>;
}

const f2dot14 = (value: number) => Math.round(Math.max(-1, Math.min(1, value)) * 0x4000);

function encodeConditions(ranges: AxisRange[]): Uint8Array {
  const headerSize = 2 + ranges.length * 4;
  const w = new BinaryWriter(headerSize + ranges.length * 8);
  w.uint16(u16(ranges.length, "condition count"));
  ranges.forEach((_, i) => w.uint32(headerSize + i * 8));
  for (const { axis, min, max } of ranges) w.uint16(1).uint16(axis).int16(f2dot14(min)).int16(f2dot14(max));
  return w.toUint8Array();
}

function encodeSubstitution(features: Map<number, number[]>): Uint8Array {
  const entries = [...features].sort(([a], [b]) => a - b);
  const tables = entries.map(([, lookups]) => {
    const w = new BinaryWriter(4 + lookups.length * 2);
    w.uint16(0).uint16(u16(lookups.length, "Feature lookup count"));
    for (const index of lookups) w.uint16(index);
    return w.toUint8Array();
  });
  const headerSize = 6 + entries.length * 6;
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(0).uint16(entries.length);
  offsetsFrom(headerSize, tables, "alternate feature offset").forEach((offset, i) => w.uint16(entries[i][0]).uint32(offset));
  return concatBytes([w.toUint8Array(), ...tables]);
}

export function encodeFeatureVariations(variations: FeatureVariation[]): Uint8Array {
  const parts = variations.flatMap(({ ranges, features }) => [encodeConditions(ranges), encodeSubstitution(features)]);
  const headerSize = 8 + variations.length * 8;
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(0).uint32(variations.length);
  let at = headerSize;
  for (const part of parts) {
    w.uint32(at);
    at += part.length;
  }
  return concatBytes([w.toUint8Array(), ...parts]);
}
