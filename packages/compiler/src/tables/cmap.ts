/** The cmap table, and which code points glyphs claim. */
import type { GlyphData } from "@ductus/shared";
import { BinaryWriter, calcSearchParams } from "../binary.js";
import type { CompiledGlyph } from "../glyphs/extents.js";
import { addTechnicalWarning } from "../options.js";

type Mapping = [codepoint: number, gid: number];

const LAST_CODEPOINT = 0x10ffff;
/** Reserved in format 4 for the segment that ends the list. */
const SENTINEL = 0xffff;
const FORMAT4_HEADER_SIZE = 16;

/** The code points of a glyph, its first one ahead of the others. */
export function codepointsOf(glyph: GlyphData): number[] {
  return [glyph.unicode, ...(glyph.unicodes ?? [])].filter((cp) => typeof cp === "number");
}

const isCodepoint = (cp: number) => Number.isInteger(cp) && cp >= 0 && cp <= LAST_CODEPOINT && (cp < 0xd800 || cp > 0xdfff);
const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

/** Code point -> glyph ID; the first glyph that claims a code point has it, and the others are reported. */
export function collectCodepointMap(glyphs: readonly CompiledGlyph[], warnings: string[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const { gid, name, glyph } of glyphs) {
    for (const cp of codepointsOf(glyph)) {
      const owner = map.get(cp);
      if (!isCodepoint(cp)) warnings.push(`Glyph '${name}': ${cp} is not a Unicode code point`);
      else if (owner === undefined) map.set(cp, gid);
      else if (owner !== gid) warnings.push(`Glyph '${name}' and '${glyphs[owner].name}' both have ${hex(cp)}; the font maps it to '${glyphs[owner].name}'`);
    }
  }
  return map;
}

/** A run of code points in format 4. */
interface Segment {
  start: number;
  end: number;
  /** Added to a code point to give its glyph, unless `glyphs` lists them. */
  delta: number;
  glyphs: number[];
}

/** Consecutive runs of `entries` whose neighbours satisfy `joins`. */
function runs(entries: Mapping[], joins: (previous: Mapping, next: Mapping) => boolean): Mapping[][] {
  const out: Mapping[][] = [];
  for (const entry of entries) {
    const run = out[out.length - 1];
    if (run && joins(run[run.length - 1], entry)) run.push(entry);
    else out.push([entry]);
  }
  return out;
}

const deltaOf = ([cp, gid]: Mapping) => (gid - cp) & 0xffff;

function segment(entries: Mapping[], uniform: boolean): Segment {
  return {
    start: entries[0][0],
    end: entries[entries.length - 1][0],
    delta: uniform ? deltaOf(entries[0]) : 0,
    glyphs: uniform ? [] : entries.map(([, gid]) => gid),
  };
}

/**
 * Segments for format 4. A run of consecutive code points becomes one
 * segment: with a delta when its glyph IDs follow the code points, otherwise
 * with a glyph list (2 bytes per code point instead of a segment of 8). Glyph
 * order follows the order glyphs were drawn, so the second case is the common
 * one.
 */
function format4Segments(entries: Mapping[]): Segment[] {
  return runs(entries, (a, b) => b[0] === a[0] + 1).flatMap((run) => {
    const segments: Segment[] = [];
    let listed: Mapping[] = [];
    const flush = () => {
      if (listed.length > 0) segments.push(segment(listed, listed.length === 1));
      listed = [];
    };
    // A piece of one delta is a segment of its own when that is smaller than listing its glyphs.
    for (const piece of runs(run, (a, b) => deltaOf(a) === deltaOf(b))) {
      if (piece.length <= 4) {
        listed.push(...piece);
        continue;
      }
      flush();
      segments.push(segment(piece, true));
    }
    flush();
    return segments;
  });
}

/**
 * Format 4, for the Basic Multilingual Plane. Its length field is 16 bits, so
 * when the code points need more than 64 KB the subtable keeps the lowest ones
 * that fit; the caller then relies on format 12, which lists them all.
 */
function encodeFormat4(entries: Mapping[]): { data: Uint8Array; complete: boolean } {
  const all = format4Segments(entries.filter(([cp]) => cp < SENTINEL));
  const segments: Segment[] = [];
  let length = FORMAT4_HEADER_SIZE + 8; // with the sentinel
  for (const s of all) {
    const size = 8 + s.glyphs.length * 2;
    if (length + size > 0xffff) break;
    length += size;
    segments.push(s);
  }
  const complete = segments.length === all.length;
  segments.push({ start: SENTINEL, end: SENTINEL, delta: 1, glyphs: [] });

  const count = segments.length;
  const { searchRange, entrySelector, rangeShift } = calcSearchParams(count, 2);
  const w = new BinaryWriter(length);
  w.uint16(4).uint16(length).uint16(0); // format, length, language
  w.uint16(count * 2).uint16(searchRange).uint16(entrySelector).uint16(rangeShift);
  for (const { end } of segments) w.uint16(end);
  w.uint16(0); // reservedPad
  for (const { start } of segments) w.uint16(start);
  for (const { delta } of segments) w.uint16(delta);
  // idRangeOffset: bytes from this entry to the segment's first glyph, or 0.
  let listed = 0;
  segments.forEach(({ glyphs }, i) => {
    w.uint16(glyphs.length > 0 ? (count - i + listed) * 2 : 0);
    listed += glyphs.length;
  });
  for (const { glyphs } of segments) for (const gid of glyphs) w.uint16(gid);
  return { data: w.toUint8Array(), complete };
}

/** Format 12, for every code point. */
function encodeFormat12(entries: Mapping[]): Uint8Array {
  const groups = runs(entries, (a, b) => b[0] === a[0] + 1 && b[1] === a[1] + 1);
  const length = 16 + groups.length * 12;
  const w = new BinaryWriter(length);
  w.uint16(12).uint16(0).uint32(length).uint32(0).uint32(groups.length);
  for (const group of groups) w.uint32(group[0][0]).uint32(group[group.length - 1][0]).uint32(group[0][1]);
  return w.toUint8Array();
}

export function buildCmapTable(codepoints: ReadonlyMap<number, number>, warnings: string[]): Uint8Array {
  const entries = [...codepoints].sort((a, b) => a[0] - b[0]);
  const { data: format4, complete } = encodeFormat4(entries);
  if (!complete) {
    addTechnicalWarning(warnings, "cmap: the BMP code points do not fit a format 4 subtable; it lists the lowest ones, and format 12 lists all");
  }
  const beyondBmp = entries.some(([cp]) => cp > 0xffff);
  const format12 = beyondBmp || !complete ? encodeFormat12(entries) : null;

  // For the Unicode and the Windows platform, sorted by platform and encoding.
  const records = [
    { platform: 0, encoding: 3, table: format4 },
    { platform: 0, encoding: 4, table: format12 },
    { platform: 3, encoding: 1, table: format4 },
    { platform: 3, encoding: 10, table: format12 },
  ].filter(({ table }) => table !== null);
  const headerSize = 4 + records.length * 8;
  const w = new BinaryWriter(headerSize + format4.length + (format12?.length ?? 0));
  w.uint16(0).uint16(records.length);
  for (const { platform, encoding, table } of records) {
    w.uint16(platform).uint16(encoding).uint32(table === format4 ? headerSize : headerSize + format4.length);
  }
  w.bytes(format4);
  if (format12) w.bytes(format12);
  return w.toUint8Array();
}
