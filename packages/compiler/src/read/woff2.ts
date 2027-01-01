/** WOFF2 back to tables: the reverse of ../woff2, with collections and the glyf and hmtx transforms. */
import { BinaryWriter } from "../binary.js";
import { KNOWN_TAGS } from "../woff2/tags.js";
import { MAX_UNPACKED, tooLargeError, unpackLimited } from "./decompress.js";
import { at, present } from "./present.js";

const COLLECTION_SIGNATURE = 0x74746366;
export const MAX_COLLECTION_FONTS = 256;

/** Reads one of the streams that WOFF2 takes tables apart into. */
class Stream {
  private at = 0;

  constructor(private readonly data: Uint8Array) {}

  get rest(): number {
    return this.data.length - this.at;
  }

  bytes(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0 || length > this.rest) throw new Error("woff2: the file is cut short");
    this.at += length;
    return this.data.subarray(this.at - length, this.at);
  }

  u8(): number {
    return at(this.bytes(1), 0);
  }

  u16(): number {
    return (this.u8() << 8) | this.u8();
  }

  i16(): number {
    return (this.u16() << 16) >> 16;
  }

  u32(): number {
    return this.u16() * 0x10000 + this.u16();
  }

  base128(): number {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.u8();
      if (i === 0 && byte === 0x80) throw new Error("woff2: a table length is damaged");
      if (value > 0x01ffffff) throw new Error("woff2: a table length is damaged");
      value = value * 128 + (byte & 0x7f);
      if (value > 0xffffffff) throw new Error("woff2: a table length is damaged");
      if (!(byte & 0x80)) return value;
    }
    throw new Error("woff2: a table length is damaged");
  }

  /** 255UInt16. */
  u255(): number {
    const code = this.u8();
    if (code === 253) return this.u16();
    if (code === 254) return this.u8() + 506;
    if (code === 255) return this.u8() + 253;
    return code;
  }
}

/** The move that a triplet flag and its bytes stand for (section 5.2). */
function triplet(flag: number, glyphs: Stream): [dx: number, dy: number] {
  const signed = (bit: number, value: number) => (flag & bit ? value : -value);
  if (flag < 10) return [0, signed(1, ((flag & 14) << 7) + glyphs.u8())];
  if (flag < 20) return [signed(1, (((flag - 10) & 14) << 7) + glyphs.u8()), 0];
  if (flag < 84) {
    const b = flag - 20;
    const byte = glyphs.u8();
    return [signed(1, 1 + (b & 0x30) + (byte >> 4)), signed(2, 1 + ((b & 0x0c) << 2) + (byte & 0x0f))];
  }
  if (flag < 120) {
    const b = flag - 84;
    return [signed(1, 1 + (Math.floor(b / 12) << 8) + glyphs.u8()), signed(2, 1 + (((b % 12) >> 2) << 8) + glyphs.u8())];
  }
  if (flag < 124) {
    const [a, b, c] = [glyphs.u8(), glyphs.u8(), glyphs.u8()];
    return [signed(1, (a << 4) + (b >> 4)), signed(2, ((b & 0x0f) << 8) + c)];
  }
  return [signed(1, glyphs.u16()), signed(2, glyphs.u16())];
}

/** glyf and loca, with 32-bit offsets, and the left edge of every glyph. */
function rebuildGlyf(data: Uint8Array): { glyf: Uint8Array; loca: Uint8Array; xMins: number[] } {
  const header = new Stream(data);
  header.u16();
  header.u16(); // option flags: an overlap bitmap, which only matters to rasterizers
  const glyphCount = header.u16();
  header.u16();
  const lengths = Array.from({ length: 7 }, () => header.u32());
  const next = () => new Stream(header.bytes(present(lengths.shift())));
  const [contourCounts, pointCounts, flags, glyphs] = [next(), next(), next(), next()];
  const [components, boxes, instructions] = [next(), next(), next()];
  const bitmap = boxes.bytes(((glyphCount + 31) >> 5) << 2);

  const w = new BinaryWriter(Math.min(data.length * 2, MAX_UNPACKED));
  const loca = new BinaryWriter((glyphCount + 1) * 4);
  const xMins: number[] = [];
  for (let gid = 0; gid < glyphCount; gid++) {
    if (w.length > MAX_UNPACKED) throw tooLargeError();
    loca.uint32(w.length);
    xMins.push(0);
    const contours = contourCounts.i16();
    if (contours === 0) continue;
    const ownBox = at(bitmap, gid >> 3) & (0x80 >> (gid & 7)) ? [boxes.i16(), boxes.i16(), boxes.i16(), boxes.i16()] : null;
    if (contours < 0) {
      const box = ownBox ?? [0, 0, 0, 0];
      xMins[gid] = at(box, 0);
      w.int16(-1);
      for (const value of box) w.int16(value);
      let hasInstructions = false;
      let parts = 0;
      for (let more = true; more; ) {
        if (++parts > 4096) throw tooLargeError();
        const flag = components.u16();
        more = (flag & 0x20) !== 0;
        hasInstructions ||= (flag & 0x100) !== 0;
        w.uint16(flag).bytes(components.bytes(2 + (flag & 1 ? 4 : 2) + (flag & 8 ? 2 : flag & 0x40 ? 4 : flag & 0x80 ? 8 : 0)));
      }
      if (hasInstructions) {
        const length = glyphs.u255();
        if (w.length + length > MAX_UNPACKED) throw tooLargeError();
        w.uint16(length).bytes(instructions.bytes(length));
      }
      w.pad4();
      continue;
    }
    const ends: number[] = [];
    let end = -1;
    for (let i = 0; i < contours; i++) {
      end += pointCounts.u255();
      if (end > 65535) throw new Error("woff2: a glyph has too many points");
      ends.push(end);
    }
    if (w.length + (end + 1) * 5 > MAX_UNPACKED) throw tooLargeError();
    const points = Array.from({ length: end + 1 }, () => {
      const flag = flags.u8();
      const [dx, dy] = triplet(flag & 0x7f, glyphs);
      return { onCurve: flag < 128, dx, dy };
    });
    const drawn = { left: Infinity, bottom: Infinity, right: -Infinity, top: -Infinity };
    let [x, y] = [0, 0];
    for (const { dx, dy } of points) {
      x += dx;
      y += dy;
      drawn.left = Math.min(drawn.left, x);
      drawn.bottom = Math.min(drawn.bottom, y);
      drawn.right = Math.max(drawn.right, x);
      drawn.top = Math.max(drawn.top, y);
    }
    const box = ownBox ?? [drawn.left, drawn.bottom, drawn.right, drawn.top];
    w.int16(contours);
    for (const value of box) w.int16(value);
    xMins[gid] = at(box, 0);
    for (const end of ends) w.uint16(end);
    const length = glyphs.u255();
    w.uint16(length).bytes(instructions.bytes(length));
    for (const { onCurve } of points) w.uint8(onCurve ? 1 : 0);
    for (const { dx } of points) w.int16(dx);
    for (const { dy } of points) w.int16(dy);
    w.pad4();
  }
  loca.uint32(w.length);
  return { glyf: w.toUint8Array(), loca: loca.toUint8Array(), xMins };
}

/** hmtx, whose side bearings may be left out where they are the left edges of the glyphs. */
function rebuildHmtx(data: Uint8Array, longCount: number, xMins: number[]): Uint8Array {
  const stream = new Stream(data);
  const flags = stream.u8();
  const advances = Array.from({ length: longCount }, () => stream.u16());
  const w = new BinaryWriter(xMins.length * 4);
  xMins.forEach((xMin, gid) => {
    if (gid < longCount) w.uint16(at(advances, gid));
    w.int16(flags & (gid < longCount ? 1 : 2) ? xMin : stream.i16());
  });
  return w.toUint8Array();
}

interface Woff2Entry {
  tag: string;
  transformed: boolean;
  stored: number;
  data?: Uint8Array;
}

interface Woff2Parsed {
  directory: Woff2Entry[];
  /** Null for a single font; array of table index lists for a collection. */
  fonts: number[][] | null;
  compressed: Uint8Array;
  totalStored: number;
}

function parseWoff2Header(bytes: Uint8Array): Woff2Parsed {
  const file = new Stream(bytes);
  file.bytes(4);
  const flavor = file.u32();
  file.bytes(4);
  const count = file.u16();
  file.bytes(6);
  const compressedLength = file.u32();
  file.bytes(24);
  const directory: Woff2Entry[] = Array.from({ length: count }, () => {
    const flags = file.u8();
    const tag = (flags & 0x3f) === 63 ? String.fromCharCode(...file.bytes(4)) : at(KNOWN_TAGS, flags & 0x3f);
    const version = flags >> 6;
    const length = file.base128();
    // Version 3 of glyf and loca, and version 0 of every other table, is the table itself
    const transformed = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
    return { tag, transformed, stored: transformed ? file.base128() : length };
  });

  let fonts: number[][] | null = null;
  if (flavor === COLLECTION_SIGNATURE) {
    const version = file.u32();
    if (version !== 0x00010000 && version !== 0x00020000) throw new Error("woff2: unsupported collection version");
    const numFonts = file.u255();
    if (numFonts === 0) throw new Error("The font collection is empty");
    if (numFonts > MAX_COLLECTION_FONTS) throw new Error(`The font collection lists too many fonts (${numFonts})`);
    fonts = [];
    for (let i = 0; i < numFonts; i++) {
      const tableCount = file.u255();
      const fontFlavor = file.u32();
      if (fontFlavor === COLLECTION_SIGNATURE) throw new Error(`The font collection contains a nested collection [font #${i}]`);
      const indices: number[] = [];
      for (let t = 0; t < tableCount; t++) {
        const index = file.u255();
        if (index >= directory.length) throw new Error(`woff2: table index ${index} out of bounds [font #${i}]`);
        indices.push(index);
      }
      fonts.push(indices);
    }
  }

  const compressed = file.bytes(compressedLength);
  const totalStored = directory.reduce((sum, entry) => sum + entry.stored, 0);
  if (totalStored > MAX_UNPACKED) throw tooLargeError();
  return { directory, fonts, compressed, totalStored };
}

function decompressEntries(
  parsed: Woff2Parsed,
  decompress: ((data: Uint8Array, maxOutputLength?: number) => Uint8Array) | undefined
): void {
  if (!decompress) throw new Error("WOFF2 files need a Brotli decompressor");
  const data = new Stream(unpackLimited(decompress, parsed.compressed, parsed.totalStored));
  for (const entry of parsed.directory) {
    entry.data = data.bytes(entry.stored);
  }
}

function buildFontTables(
  entries: Woff2Entry[],
  onlyTags: ReadonlySet<string> | undefined,
  fontIndex: number | null
): Map<string, Uint8Array> {
  const prefix = fontIndex !== null ? ` [font #${fontIndex}]` : "";
  const tables = new Map<string, Uint8Array>();
  const transformed = new Set<string>();
  for (const entry of entries) {
    if (onlyTags && !onlyTags.has(entry.tag)) continue;
    tables.set(entry.tag, entry.data!);
    if (entry.transformed) transformed.add(entry.tag);
  }
  if (onlyTags) return tables;
  if (transformed.has("glyf") !== transformed.has("loca")) {
    throw new Error(`woff2: transformed glyf and loca must be paired${prefix}`);
  }
  if (transformed.has("glyf")) {
    const { glyf, loca, xMins } = rebuildGlyf(tables.get("glyf")!);
    tables.set("glyf", glyf).set("loca", loca);
    const head = tables.get("head")?.slice();
    if (head && head.length >= 52) {
      head[50] = 0;
      head[51] = 1; // 32-bit offsets
      tables.set("head", head);
    }
    const hhea = tables.get("hhea");
    if (transformed.has("hmtx") && hhea) {
      tables.set("hmtx", rebuildHmtx(tables.get("hmtx")!, (at(hhea, 34) << 8) | at(hhea, 35), xMins));
    }
  }
  return tables;
}

export function woff2Directory(
  bytes: Uint8Array,
  decompress: ((data: Uint8Array, maxOutputLength?: number) => Uint8Array) | undefined,
  fontIndex?: number,
  onlyTags?: ReadonlySet<string>
): { tables: Map<string, Uint8Array>; fontCount: number; fontIndex: number } {
  const parsed = parseWoff2Header(bytes);
  const fontCount = parsed.fonts ? parsed.fonts.length : 1;
  const resolved = fontIndex ?? 0;
  if (!Number.isInteger(resolved) || resolved < 0 || resolved >= fontCount) {
    throw new Error(`Font index ${resolved} is out of range for collection of ${fontCount} fonts`);
  }
  decompressEntries(parsed, decompress);
  const entries = parsed.fonts ? at(parsed.fonts, resolved).map((idx) => at(parsed.directory, idx)) : parsed.directory;
  const tables = buildFontTables(entries, onlyTags, parsed.fonts ? resolved : null);
  return { tables, fontCount, fontIndex: resolved };
}

/** Reads only the requested table tags for every font in a WOFF2 file in a single Brotli decompression. */
export function woff2AllMetadata(
  bytes: Uint8Array,
  decompress: ((data: Uint8Array, maxOutputLength?: number) => Uint8Array) | undefined,
  onlyTags: ReadonlySet<string>
): Map<string, Uint8Array>[] {
  const parsed = parseWoff2Header(bytes);
  decompressEntries(parsed, decompress);
  if (!parsed.fonts) return [buildFontTables(parsed.directory, onlyTags, null)];
  return parsed.fonts.map((indices, idx) =>
    buildFontTables(
      indices.map((entryIdx) => at(parsed.directory, entryIdx)),
      onlyTags,
      idx
    )
  );
}

export function rebuildWoff2(
  bytes: Uint8Array,
  decompress: ((data: Uint8Array, maxOutputLength?: number) => Uint8Array) | undefined,
  fontIndex?: number
): Map<string, Uint8Array> {
  return woff2Directory(bytes, decompress, fontIndex).tables;
}
