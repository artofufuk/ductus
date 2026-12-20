/**
 * WOFF2 encoder (W3C WOFF File Format 2.0) for TrueType and CFF fonts.
 *
 * Tables are stored with the null transform (glyf and loca as version 3, the
 * rest as version 0), in tag order, and compressed together as one Brotli
 * stream. The caller supplies the Brotli compressor, so this module stays free
 * of Node built-ins: @ductus/font-engine/node passes node:zlib's
 * brotliCompressSync. The glyf/loca and hmtx transforms, which shrink files
 * further, are not implemented yet.
 */
import { BinaryWriter } from "./binary.js";

/** Known table tags, indexed by the WOFF2 flags byte (spec section 5.2). */
const KNOWN_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep",
  "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE",
  "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt",
  "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar",
  "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill",
];

const NULL_TRANSFORM_GLYF_LOCA = 3 << 6;

export type BrotliCompress = (data: Uint8Array) => Uint8Array;

interface SfntTable {
  tag: string;
  data: Uint8Array;
}

function readTag(view: DataView, at: number): string {
  let tag = "";
  for (let i = 0; i < 4; i++) tag += String.fromCharCode(view.getUint8(at + i));
  return tag;
}

/** Reads an sfnt (TrueType or CFF OpenType) table directory, validating every offset. */
export function readSfntTables(font: Uint8Array): { flavor: number; tables: SfntTable[] } {
  if (font.length < 12) throw new Error("sfnt: file shorter than its header");
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const flavor = view.getUint32(0);
  if (flavor !== 0x00010000 && flavor !== 0x4f54544f && flavor !== 0x74727565) {
    throw new Error(`sfnt: unsupported version 0x${flavor.toString(16)}`);
  }
  const numTables = view.getUint16(4);
  if (numTables === 0 || 12 + numTables * 16 > font.length) throw new Error("sfnt: invalid table count");
  const tables: SfntTable[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = readTag(view, rec);
    const offset = view.getUint32(rec + 8);
    const length = view.getUint32(rec + 12);
    if (offset + length > font.length || offset < 12 + numTables * 16) {
      throw new Error(`sfnt: table '${tag}' lies outside the file`);
    }
    if (seen.has(tag)) throw new Error(`sfnt: duplicate table '${tag}'`);
    seen.add(tag);
    tables.push({ tag, data: font.subarray(offset, offset + length) });
  }
  return { flavor, tables };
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

/** Encodes a complete TrueType or CFF OpenType font as WOFF2. */
export function encodeWoff2(font: Uint8Array, compress: BrotliCompress): Uint8Array {
  const { flavor, tables } = readSfntTables(font);
  const sorted = tables.slice().sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  const directory: number[] = [];
  let streamLength = 0;
  let totalSfntSize = 12 + 16 * sorted.length;
  for (const t of sorted) {
    const known = KNOWN_TAGS.indexOf(t.tag);
    let flags = known >= 0 ? known : 63;
    if (t.tag === "glyf" || t.tag === "loca") flags |= NULL_TRANSFORM_GLYF_LOCA;
    directory.push(flags);
    if (known < 0) for (let i = 0; i < 4; i++) directory.push(t.tag.charCodeAt(i) & 0xff);
    directory.push(...uintBase128(t.data.length));
    streamLength += t.data.length;
    totalSfntSize += (t.data.length + 3) & ~3;
  }

  // Table data back to back, without padding, in directory order.
  const stream = new Uint8Array(streamLength);
  let at = 0;
  for (const t of sorted) {
    stream.set(t.data, at);
    at += t.data.length;
  }
  const compressed = compress(stream);

  let majorVersion = 0;
  let minorVersion = 0;
  const head = sorted.find((t) => t.tag === "head");
  if (head && head.data.length >= 8) {
    const hv = new DataView(head.data.buffer, head.data.byteOffset, head.data.byteLength);
    majorVersion = hv.getUint16(4);
    minorVersion = hv.getUint16(6);
  }

  const headerSize = 48;
  const unpadded = headerSize + directory.length + compressed.length;
  const length = (unpadded + 3) & ~3;
  const w = new BinaryWriter(length);
  w.uint32(0x774f4632); // 'wOF2'
  w.uint32(flavor);
  w.uint32(length);
  w.uint16(sorted.length);
  w.uint16(0); // reserved
  w.uint32(totalSfntSize);
  w.uint32(compressed.length);
  w.uint16(majorVersion);
  w.uint16(minorVersion);
  w.uint32(0); // metaOffset
  w.uint32(0); // metaLength
  w.uint32(0); // metaOrigLength
  w.uint32(0); // privOffset
  w.uint32(0); // privLength
  w.bytes(Uint8Array.from(directory));
  w.bytes(compressed);
  w.pad4();
  return w.toUint8Array();
}
