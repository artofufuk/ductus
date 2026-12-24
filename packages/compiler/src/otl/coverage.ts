/** Coverage and ClassDef tables. */
import { BinaryWriter } from "../binary.js";
import { u16 } from "./layout.js";

/** Encodes a set of glyphs, in any order, as a Coverage table. */
export type CoverageEncoder = (glyphs: number[]) => Uint8Array;

function sortedSet(glyphs: number[]): number[] {
  return [...new Set(glyphs)].sort((a, b) => a - b);
}

/** Coverage format 1: a list of glyphs. */
export const encodeCoverageList: CoverageEncoder = (glyphs) => {
  const sorted = sortedSet(glyphs);
  const w = new BinaryWriter(4 + sorted.length * 2);
  w.uint16(1).uint16(u16(sorted.length, "Coverage glyph count"));
  for (const g of sorted) w.uint16(g);
  return w.toUint8Array();
};

/** Coverage in whichever format is smaller: a list of glyphs, or ranges (format 2). */
export const encodeCoverage: CoverageEncoder = (glyphs) => {
  const sorted = sortedSet(glyphs);
  const ranges: [number, number][] = [];
  for (const g of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && g === last[1] + 1) last[1] = g;
    else ranges.push([g, g]);
  }
  if (ranges.length * 6 >= sorted.length * 2) return encodeCoverageList(sorted);
  const w = new BinaryWriter(4 + ranges.length * 6);
  w.uint16(2).uint16(u16(ranges.length, "Coverage range count"));
  let index = 0;
  for (const [start, end] of ranges) {
    w.uint16(start).uint16(end).uint16(index);
    index += end - start + 1;
  }
  return w.toUint8Array();
};

/** ClassDef format 2 (ranges of glyphs with the same class); class 0 is left out. */
export function encodeClassDef(classes: ReadonlyMap<number, number>): Uint8Array {
  const sorted = [...classes].filter(([, cls]) => cls > 0).sort((a, b) => a[0] - b[0]);
  const ranges: { start: number; end: number; cls: number }[] = [];
  for (const [gid, cls] of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && gid === last.end + 1 && cls === last.cls) last.end = gid;
    else ranges.push({ start: gid, end: gid, cls });
  }
  const w = new BinaryWriter(4 + ranges.length * 6);
  w.uint16(2).uint16(u16(ranges.length, "ClassDef range count"));
  for (const { start, end, cls } of ranges) w.uint16(start).uint16(end).uint16(cls);
  return w.toUint8Array();
}
