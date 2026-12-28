/**
 * WOFF2 encoder (W3C WOFF File Format 2.0) for TrueType and CFF fonts.
 *
 * Tables go in tag order into one Brotli stream. glyf and loca use the glyf
 * transform (see glyf.ts), and hmtx uses the hmtx transform when side bearings
 * match glyph xMins, which makes files markedly smaller. Every other table, and
 * glyf and loca when `transformGlyf` is false, uses the null transform. The
 * caller supplies the Brotli compressor, so this module stays free of Node
 * built-ins: @ductus/font-engine/node passes node:zlib's brotliCompressSync.
 */
import { BinaryWriter, concatBytes } from "../binary.js";
import { readSfntTables, type TableEntry } from "../sfnt.js";
import { KNOWN_TAGS } from "./tags.js";
import { GlyfTransformError, transformGlyf, type TransformedGlyf } from "./glyf.js";

const SIGNATURE = 0x774f4632; // wOF2
const HEADER_SIZE = 48;

/** Directory flags of a tag outside KNOWN_TAGS, which is then spelled out. */
const ARBITRARY_TAG = 63;
/** Transform version 3 of glyf and loca: none. */
const NULL_TRANSFORM_GLYF_LOCA = 3 << 6;
/** Transform version 1 of hmtx: omit side bearings matching glyph xMins. */
const TRANSFORM_HMTX = 1 << 6;

const HEAD = { fontRevision: 4, flags: 16, indexToLocFormat: 50, size: 54 } as const;

export type BrotliCompress = (data: Uint8Array) => Uint8Array;

export interface Woff2Options {
  /** Apply the glyf transform to TrueType fonts (default true). */
  transformGlyf?: boolean;
}

/** UIntBase128: big-endian base 128, high bit marks continuation, at most 5 bytes. */
function uintBase128(value: number): number[] {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error(`woff2: ${value} does not fit UIntBase128`);
  }
  const bytes: number[] = [value & 0x7f];
  let v = Math.floor(value / 128);
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  return bytes;
}

/** The glyf transform for a TrueType font's tables, or null when it does not apply. */
function glyfTransform(tables: TableEntry[]): TransformedGlyf | null {
  const get = (tag: string) => tables.find((t) => t.tag === tag)?.data;
  const [glyf, loca, head, maxp] = [get("glyf"), get("loca"), get("head"), get("maxp")];
  if (!glyf || !loca || !head || !maxp || head.length < HEAD.size || maxp.length < 6) return null;
  const glyphCount = (maxp[4] << 8) | maxp[5];
  const indexFormat = (head[HEAD.indexToLocFormat] << 8) | head[HEAD.indexToLocFormat + 1];
  if (indexFormat !== 0 && indexFormat !== 1) return null;
  try {
    return transformGlyf(glyf, loca, glyphCount, indexFormat);
  } catch (error) {
    if (error instanceof GlyfTransformError) return null; // keep the tables as they are
    throw error;
  }
}

/** The hmtx transform (WOFF2 section 5.4), or null when no side bearings can be omitted. */
function transformHmtx(tables: TableEntry[], xMins: readonly number[]): Uint8Array | null {
  const get = (tag: string) => tables.find((t) => t.tag === tag)?.data;
  const [hmtx, hhea] = [get("hmtx"), get("hhea")];
  const glyphCount = xMins.length;
  if (!hmtx || !hhea || hhea.length < 36 || glyphCount === 0) return null;
  const longCount = (hhea[34] << 8) | hhea[35];
  if (longCount < 1 || longCount > glyphCount) return null;
  const monoCount = glyphCount - longCount;
  if (hmtx.length !== longCount * 4 + monoCount * 2) return null;
  const view = new DataView(hmtx.buffer, hmtx.byteOffset, hmtx.byteLength);
  let omitProportional = true;
  for (let gid = 0; gid < longCount; gid++) {
    if (view.getInt16(gid * 4 + 2) !== xMins[gid]) {
      omitProportional = false;
      break;
    }
  }
  let omitMono = monoCount > 0;
  for (let i = 0; i < monoCount; i++) {
    if (view.getInt16(longCount * 4 + i * 2) !== xMins[longCount + i]) {
      omitMono = false;
      break;
    }
  }
  const flags = (omitProportional ? 1 : 0) | (omitMono ? 2 : 0);
  if (flags === 0) return null;
  const size = 1 + longCount * 2 + (omitProportional ? 0 : longCount * 2) + (omitMono ? 0 : monoCount * 2);
  const w = new BinaryWriter(size);
  w.uint8(flags);
  for (let gid = 0; gid < longCount; gid++) w.uint16(view.getUint16(gid * 4));
  if (!omitProportional) {
    for (let gid = 0; gid < longCount; gid++) w.int16(view.getInt16(gid * 4 + 2));
  }
  if (!omitMono) {
    for (let i = 0; i < monoCount; i++) w.int16(view.getInt16(longCount * 4 + i * 2));
  }
  return w.toUint8Array();
}

/** A table as WOFF2 stores it. */
interface StoredTable {
  tag: string;
  flags: number;
  data: Uint8Array;
  /** Length of the table that decoders rebuild. */
  originalLength: number;
  transformed: boolean;
}

function storeTable({ tag, data }: TableEntry, glyf: TransformedGlyf | null, hmtx: Uint8Array | null): StoredTable {
  const known = KNOWN_TAGS.indexOf(tag);
  const flags = known >= 0 ? known : ARBITRARY_TAG;
  const plain: StoredTable = { tag, flags, data, originalLength: data.length, transformed: false };
  if (!glyf) return tag === "glyf" || tag === "loca" ? { ...plain, flags: flags | NULL_TRANSFORM_GLYF_LOCA } : plain;
  switch (tag) {
    case "glyf":
      return { ...plain, data: glyf.data, transformed: true };
    case "loca": // rebuilt from glyf
      return { ...plain, data: new Uint8Array(0), originalLength: glyf.locaLength, transformed: true };
    case "hmtx":
      return hmtx ? { ...plain, flags: flags | TRANSFORM_HMTX, data: hmtx, transformed: true } : plain;
    case "head": {
      const head = data.slice();
      head[HEAD.flags] |= 0x08; // bit 11: transformed losslessly for compression
      head[HEAD.indexToLocFormat] = 0;
      head[HEAD.indexToLocFormat + 1] = glyf.indexFormat;
      return { ...plain, data: head };
    }
    default:
      return plain;
  }
}

function directoryEntry({ tag, flags, data, originalLength, transformed }: StoredTable): number[] {
  return [
    flags,
    ...((flags & 0x3f) === ARBITRARY_TAG ? Array.from(tag, (char) => char.charCodeAt(0)) : []),
    ...uintBase128(originalLength),
    ...(transformed ? uintBase128(data.length) : []),
  ];
}

/**
 * Encodes a complete TrueType or CFF OpenType font as WOFF2. A TrueType font
 * gets the glyf transform unless `options.transformGlyf` is false, or its glyf
 * table holds something the transform does not carry (then it falls back to
 * the null transform).
 */
export function encodeWoff2(font: Uint8Array, compress: BrotliCompress, options: Woff2Options = {}): Uint8Array {
  const { flavor, tables } = readSfntTables(font);
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const glyf = options.transformGlyf === false ? null : glyfTransform(tables);
  const hmtx = glyf ? transformHmtx(tables, glyf.xMins) : null;
  const stored = tables.map((table) => storeTable(table, glyf, hmtx));
  const directory = stored.flatMap(directoryEntry);
  // Table data back to back, without padding, in directory order.
  const compressed = compress(concatBytes(stored.map(({ data }) => data)));

  const length = (HEADER_SIZE + directory.length + compressed.length + 3) & ~3;
  const sfntSize = stored.reduce((n, { originalLength }) => n + ((originalLength + 3) & ~3), 12 + 16 * stored.length);
  const head = tables.find(({ tag }) => tag === "head")?.data;
  const revision = head && head.length >= HEAD.fontRevision + 4 ? head.subarray(HEAD.fontRevision, HEAD.fontRevision + 4) : new Uint8Array(4);
  const w = new BinaryWriter(length);
  w.uint32(SIGNATURE).uint32(flavor).uint32(length).uint16(stored.length).uint16(0);
  w.uint32(sfntSize).uint32(compressed.length);
  w.bytes(revision); // majorVersion, minorVersion
  w.zeros(20); // no metadata or private data
  w.bytes(Uint8Array.from(directory)).bytes(compressed).pad4();
  return w.toUint8Array();
}
