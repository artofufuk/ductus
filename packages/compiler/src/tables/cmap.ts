/** The cmap table, and which code points glyphs claim. */
import type { FontProject, GlyphData, VariationSequence } from "@ductus/shared";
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
const isVariationSelector = (cp: number) =>
  (cp >= 0x180b && cp <= 0x180d) || cp === 0x180f || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef);
const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

export interface ResolvedVariationSequence {
  base: number;
  selector: number;
  /** Target glyph ID, or null for the default UVS list. */
  gid: number | null;
}

const UVS_NAME_RE = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))_(?:u|uni)?([0-9A-F]{4,6})$/i;

/**
 * Resolves explicit `project.variationSequences` and auto-inferred names such as
 * `uni845B_uE0101` or `u845B_uE0101` into validated format 14 entries.
 */
export function collectVariationSequences(
  project: Pick<FontProject, "variationSequences">,
  glyphs: readonly CompiledGlyph[],
  glyphIds: ReadonlyMap<string, number>,
  codepoints: ReadonlyMap<number, number>,
  warnings: string[]
): ResolvedVariationSequence[] {
  const seen = new Set<string>();
  const resolved: ResolvedVariationSequence[] = [];
  const add = (entry: VariationSequence, explicit: boolean) => {
    const { base, selector, glyph } = entry;
    if (!isCodepoint(base) || !isVariationSelector(selector)) {
      if (explicit) warnings.push(`Variation sequence ${hex(base)} ${hex(selector)} is not a valid Unicode variation sequence`);
      return;
    }
    const key = `${selector}:${base}`;
    if (seen.has(key)) {
      if (explicit) warnings.push(`Variation sequence ${hex(base)} ${hex(selector)} is listed more than once; kept the first entry`);
      return;
    }
    if (glyph === undefined || glyph === null) {
      // The usual form of a character that the font does not have: programs would take .notdef for it, and no other font
      if (!codepoints.has(base)) {
        warnings.push(`Variation sequence ${hex(base)} ${hex(selector)} has no glyph for its character; skipped`);
        return;
      }
      seen.add(key);
      resolved.push({ base, selector, gid: null });
      return;
    }
    const gid = glyphIds.get(glyph);
    if (gid === undefined) {
      if (explicit) warnings.push(`Variation sequence ${hex(base)} ${hex(selector)} targets missing or unexported glyph '${glyph}'; skipped`);
      return;
    }
    seen.add(key);
    resolved.push({ base, selector, gid });
  };
  for (const entry of project.variationSequences ?? []) add(entry, true);
  for (const entry of namedVariationSequences(glyphs.map(({ name }) => name))) add(entry, false);
  return resolved.sort((a, b) => a.selector - b.selector || a.base - b.base);
}

/** The sequences that glyphs are named after, such as `uni845B_uE0101`. */
export function namedVariationSequences(names: readonly string[]): VariationSequence[] {
  return names.flatMap((name) => {
    const match = UVS_NAME_RE.exec(name);
    if (!match) return [];
    const [base, selector] = [parseInt(match[1] ?? match[2], 16), parseInt(match[3], 16)];
    return isCodepoint(base) && isVariationSelector(selector) ? [{ base, selector, glyph: name }] : [];
  });
}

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

function writeUint24(w: BinaryWriter, value: number): void {
  w.uint8((value >>> 16) & 0xff).uint8((value >>> 8) & 0xff).uint8(value & 0xff);
}

/** Format 14, for Unicode Variation Sequences (platform 0, encoding 5). */
function encodeFormat14(sequences: readonly ResolvedVariationSequence[]): Uint8Array {
  const bySelector = new Map<number, { defaults: number[]; nonDefaults: { base: number; gid: number }[] }>();
  for (const { base, selector, gid } of sequences) {
    let bucket = bySelector.get(selector);
    if (!bucket) {
      bucket = { defaults: [], nonDefaults: [] };
      bySelector.set(selector, bucket);
    }
    if (gid === null) bucket.defaults.push(base);
    else bucket.nonDefaults.push({ base, gid });
  }
  const selectors = [...bySelector.keys()].sort((a, b) => a - b);
  const subtables: { selector: number; defaultTable: Uint8Array | null; nonDefaultTable: Uint8Array | null }[] = selectors.map((selector) => {
    const bucket = bySelector.get(selector)!;
    let defaultTable: Uint8Array | null = null;
    if (bucket.defaults.length > 0) {
      const sorted = [...new Set(bucket.defaults)].sort((a, b) => a - b);
      const ranges: { start: number; count: number }[] = [];
      for (const cp of sorted) {
        const last = ranges[ranges.length - 1];
        if (last && cp === last.start + last.count + 1 && last.count < 255) last.count++;
        else ranges.push({ start: cp, count: 0 });
      }
      const dw = new BinaryWriter(4 + ranges.length * 4);
      dw.uint32(ranges.length);
      for (const { start, count } of ranges) {
        writeUint24(dw, start);
        dw.uint8(count);
      }
      defaultTable = dw.toUint8Array();
    }
    let nonDefaultTable: Uint8Array | null = null;
    if (bucket.nonDefaults.length > 0) {
      const sorted = [...bucket.nonDefaults].sort((a, b) => a.base - b.base);
      const nw = new BinaryWriter(4 + sorted.length * 5);
      nw.uint32(sorted.length);
      for (const { base, gid } of sorted) {
        writeUint24(nw, base);
        nw.uint16(gid);
      }
      nonDefaultTable = nw.toUint8Array();
    }
    return { selector, defaultTable, nonDefaultTable };
  });

  const headerSize = 10 + subtables.length * 11;
  let total = headerSize;
  const offsets = subtables.map(({ defaultTable, nonDefaultTable }) => {
    const defaultOffset = defaultTable ? total : 0;
    if (defaultTable) total += defaultTable.length;
    const nonDefaultOffset = nonDefaultTable ? total : 0;
    if (nonDefaultTable) total += nonDefaultTable.length;
    return { defaultOffset, nonDefaultOffset };
  });

  const w = new BinaryWriter(total);
  w.uint16(14).uint32(total).uint32(subtables.length);
  subtables.forEach(({ selector }, i) => {
    writeUint24(w, selector);
    w.uint32(offsets[i].defaultOffset).uint32(offsets[i].nonDefaultOffset);
  });
  for (const { defaultTable, nonDefaultTable } of subtables) {
    if (defaultTable) w.bytes(defaultTable);
    if (nonDefaultTable) w.bytes(nonDefaultTable);
  }
  return w.toUint8Array();
}

export function buildCmapTable(
  codepoints: ReadonlyMap<number, number>,
  warnings: string[],
  variationSequences: readonly ResolvedVariationSequence[] = []
): Uint8Array {
  const entries = [...codepoints].sort((a, b) => a[0] - b[0]);
  const { data: format4, complete } = encodeFormat4(entries);
  if (!complete) {
    addTechnicalWarning(warnings, "cmap: the BMP code points do not fit a format 4 subtable; it lists the lowest ones, and format 12 lists all");
  }
  const beyondBmp = entries.some(([cp]) => cp > 0xffff);
  const format12 = beyondBmp || !complete ? encodeFormat12(entries) : null;
  const format14 = variationSequences.length > 0 ? encodeFormat14(variationSequences) : null;

  // For the Unicode and the Windows platform, sorted by platform and encoding.
  const records = [
    { platform: 0, encoding: 3, table: format4 },
    { platform: 0, encoding: 4, table: format12 },
    { platform: 0, encoding: 5, table: format14 },
    { platform: 3, encoding: 1, table: format4 },
    { platform: 3, encoding: 10, table: format12 },
  ].filter((record): record is { platform: number; encoding: number; table: Uint8Array } => record.table !== null);
  const uniqueTables = [format4, ...(format12 ? [format12] : []), ...(format14 ? [format14] : [])];
  const headerSize = 4 + records.length * 8;
  const tableOffsets = new Map<Uint8Array, number>();
  let cursor = headerSize;
  for (const table of uniqueTables) {
    tableOffsets.set(table, cursor);
    cursor += table.length;
  }
  const w = new BinaryWriter(cursor);
  w.uint16(0).uint16(records.length);
  for (const { platform, encoding, table } of records) {
    w.uint16(platform).uint16(encoding).uint32(tableOffsets.get(table)!);
  }
  for (const table of uniqueTables) w.bytes(table);
  return w.toUint8Array();
}
