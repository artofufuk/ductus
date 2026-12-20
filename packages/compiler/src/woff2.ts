/**
 * WOFF2 encoder (W3C WOFF File Format 2.0) for TrueType and CFF fonts.
 *
 * Tables go in tag order into one Brotli stream. glyf and loca use the
 * glyf transform of section 5.1 (split streams, triplet-encoded points), which
 * makes files markedly smaller; every other table, and glyf and loca when
 * `transformGlyf` is false, uses the null transform. The hmtx transform is not
 * implemented. The caller supplies the Brotli compressor, so this module stays
 * free of Node built-ins: @ductus/font-engine/node passes node:zlib's
 * brotliCompressSync.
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

export interface Woff2Options {
  /** Apply the glyf transform to TrueType fonts (default true). */
  transformGlyf?: boolean;
}

/** 255UInt16 (spec section 4.1). */
function push255(out: number[], v: number): void {
  if (v < 253) out.push(v);
  else if (v < 506) out.push(255, v - 253);
  else if (v < 762) out.push(254, v - 506);
  else out.push(253, v >> 8, v & 0xff);
}

class GlyfError extends Error {}

/**
 * The transformed glyf table (spec section 5.1) for a font's glyf and loca.
 * Glyphs are parsed from the table itself, every read checked against it.
 */
function transformGlyf(
  glyf: Uint8Array,
  loca: Uint8Array,
  numGlyphs: number,
  headIndexFormat: number
): { data: Uint8Array; indexFormat: number; locaLength: number } {
  const indexFormat = headIndexFormat;
  const lv = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const entry = (i: number) => (indexFormat === 0 ? lv.getUint16(i * 2) * 2 : lv.getUint32(i * 4));
  if (loca.length < (numGlyphs + 1) * (indexFormat === 0 ? 2 : 4)) throw new GlyfError("loca is shorter than numGlyphs");

  const nContour: number[] = [];
  const nPoints: number[] = [];
  const flagStream: number[] = [];
  const glyphStream: number[] = [];
  const composite: number[] = [];
  const bboxBitmap = new Uint8Array(((numGlyphs + 31) >> 5) << 2);
  const bboxes: number[] = [];
  const instructions: number[] = [];
  // Decoders rebuild glyf with every glyph padded to 4 bytes and their own
  // flag and coordinate packing; bound that size to choose the loca format.
  let rebuiltBound = 0;
  const u8 = (p: number) => {
    if (p >= glyf.length) throw new GlyfError("glyph data runs past glyf");
    return glyf[p];
  };
  const u16 = (p: number) => (u8(p) << 8) | u8(p + 1);
  const i16 = (p: number) => (u16(p) << 16) >> 16;

  for (let gid = 0; gid < numGlyphs; gid++) {
    const start = entry(gid);
    const end = entry(gid + 1);
    if (end < start || end > glyf.length) throw new GlyfError(`loca entry ${gid} is out of order or past glyf`);
    if (end === start) {
      nContour.push(0, 0);
      continue;
    }
    if (end - start < 10) throw new GlyfError(`glyph ${gid} is shorter than its header`);
    const contours = i16(start);
    const box = [i16(start + 2), i16(start + 4), i16(start + 6), i16(start + 8)];
    nContour.push((contours >> 8) & 0xff, contours & 0xff);
    const explicitBox = () => {
      bboxBitmap[gid >> 3] |= 0x80 >> (gid & 7);
      for (const v of box) bboxes.push((v >> 8) & 0xff, v & 0xff);
    };

    if (contours < 0) {
      // Composite: component records go to the composite stream as they are.
      let p = start + 10;
      let more = true;
      let hasInstructions = false;
      while (more) {
        const flags = u16(p);
        let size = 4 + (flags & 0x0001 ? 4 : 2);
        if (flags & 0x0008) size += 2;
        else if (flags & 0x0040) size += 4;
        else if (flags & 0x0080) size += 8;
        if (p + size > end) throw new GlyfError(`composite glyph ${gid} runs past its end`);
        for (let k = 0; k < size; k++) composite.push(glyf[p + k]);
        p += size;
        more = (flags & 0x0020) !== 0;
        if (flags & 0x0100) hasInstructions = true;
      }
      if (hasInstructions) {
        const n = u16(p);
        if (p + 2 + n > end) throw new GlyfError(`composite glyph ${gid} instructions run past its end`);
        push255(glyphStream, n);
        for (let k = 0; k < n; k++) instructions.push(glyf[p + 2 + k]);
      }
      explicitBox(); // required for composites
      rebuiltBound += (end - start + 3) & ~3;
      continue;
    }
    if (contours === 0) throw new GlyfError(`glyph ${gid} has data but no contours`);

    // Simple glyph.
    let p = start + 10;
    let last = -1;
    for (let c = 0; c < contours; c++) {
      const endPt = u16(p + c * 2);
      if (endPt <= last) throw new GlyfError(`glyph ${gid} contour ends out of order`);
      push255(nPoints, endPt - last);
      last = endPt;
    }
    const points = last + 1;
    p += contours * 2;
    const instrLength = u16(p);
    p += 2;
    if (p + instrLength > end) throw new GlyfError(`glyph ${gid} instructions run past its end`);
    const instr = glyf.subarray(p, p + instrLength);
    p += instrLength;

    const flags = new Uint8Array(points);
    for (let i = 0; i < points; ) {
      const f = u8(p++);
      if (f & 0x40 && i === 0) throw new GlyfError(`glyph ${gid} uses OVERLAP_SIMPLE, which this encoder does not carry`);
      flags[i++] = f;
      if (f & 0x08) {
        let repeat = u8(p++);
        while (repeat-- > 0) {
          if (i >= points) throw new GlyfError(`glyph ${gid} flag repeat runs past its points`);
          flags[i++] = f;
        }
      }
    }
    const xs = new Int32Array(points);
    const ys = new Int32Array(points);
    for (const [arr, short, same] of [
      [xs, 0x02, 0x10],
      [ys, 0x04, 0x20],
    ] as const) {
      let v = 0;
      for (let i = 0; i < points; i++) {
        const f = flags[i];
        if (f & short) {
          const d = u8(p++);
          v += f & same ? d : -d;
        } else if (!(f & same)) {
          v += i16(p);
          p += 2;
        }
        arr[i] = v;
      }
    }
    if (p > end) throw new GlyfError(`glyph ${gid} coordinates run past its end`);

    let px = 0;
    let py = 0;
    let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
    for (let i = 0; i < points; i++) {
      const x = xs[i];
      const y = ys[i];
      xMin = Math.min(xMin, x); xMax = Math.max(xMax, x);
      yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
      const dx = x - px;
      const dy = y - py;
      px = x;
      py = y;
      const onCurve = flags[i] & 0x01 ? 0 : 128;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      const xSign = dx < 0 ? 0 : 1;
      const ySign = dy < 0 ? 0 : 1;
      const signs = xSign + 2 * ySign;
      if (dx === 0 && ay < 1280) {
        flagStream.push(onCurve + ((ay & 0xf00) >> 7) + ySign);
        glyphStream.push(ay & 0xff);
      } else if (dy === 0 && ax < 1280) {
        flagStream.push(onCurve + 10 + ((ax & 0xf00) >> 7) + xSign);
        glyphStream.push(ax & 0xff);
      } else if (ax < 65 && ay < 65) {
        flagStream.push(onCurve + 20 + ((ax - 1) & 0x30) + (((ay - 1) & 0x30) >> 2) + signs);
        glyphStream.push((((ax - 1) & 0xf) << 4) | ((ay - 1) & 0xf));
      } else if (ax < 769 && ay < 769) {
        flagStream.push(onCurve + 84 + 12 * (((ax - 1) & 0x300) >> 8) + (((ay - 1) & 0x300) >> 6) + signs);
        glyphStream.push((ax - 1) & 0xff, (ay - 1) & 0xff);
      } else if (ax < 4096 && ay < 4096) {
        flagStream.push(onCurve + 120 + signs);
        glyphStream.push(ax >> 4, ((ax & 0xf) << 4) | (ay >> 8), ay & 0xff);
      } else {
        flagStream.push(onCurve + 124 + signs);
        glyphStream.push(ax >> 8, ax & 0xff, ay >> 8, ay & 0xff);
      }
    }
    push255(glyphStream, instrLength);
    for (const b of instr) instructions.push(b);
    rebuiltBound += (12 + contours * 2 + instrLength + points * 5 + 3) & ~3;
    if (points === 0 || box[0] !== xMin || box[1] !== yMin || box[2] !== xMax || box[3] !== yMax) explicitBox();
  }

  // Short loca offsets stop at 0x1FFFE: switch to long ones when a rebuilt
  // glyf might pass that.
  const rebuiltFormat = indexFormat === 0 && rebuiltBound <= 0x1fffe ? 0 : 1;
  const streams = [nContour, nPoints, flagStream, glyphStream, composite, [...bboxBitmap, ...bboxes], instructions];
  const w = new BinaryWriter(36 + streams.reduce((n, s) => n + s.length, 0));
  w.uint16(0); // reserved
  w.uint16(0); // optionFlags: no overlapSimpleBitmap
  w.uint16(numGlyphs);
  w.uint16(rebuiltFormat);
  for (const s of streams) w.uint32(s.length);
  for (const s of streams) w.bytes(Uint8Array.from(s));
  return { data: w.toUint8Array(), indexFormat: rebuiltFormat, locaLength: (numGlyphs + 1) * (rebuiltFormat ? 4 : 2) };
}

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

/** The glyf transform for a TrueType font's tables, or null when it does not apply. */
function transformedGlyf(tables: SfntTable[]): { data: Uint8Array; indexFormat: number; locaLength: number } | null {
  const get = (tag: string) => tables.find((t) => t.tag === tag)?.data;
  const glyf = get("glyf"), loca = get("loca"), head = get("head"), maxp = get("maxp");
  if (!glyf || !loca || !head || !maxp || head.length < 54 || maxp.length < 6) return null;
  const numGlyphs = (maxp[4] << 8) | maxp[5];
  const indexFormat = (head[50] << 8) | head[51];
  if (indexFormat > 1) return null;
  try {
    return transformGlyf(glyf, loca, numGlyphs, indexFormat);
  } catch (err) {
    if (err instanceof GlyfError) return null; // keep the tables as they are
    throw err;
  }
}

/**
 * Encodes a complete TrueType or CFF OpenType font as WOFF2. A TrueType font
 * gets the glyf transform unless `options.transformGlyf` is false, or its glyf
 * table holds something the transform does not carry (then it falls back to
 * the null transform).
 */
export function encodeWoff2(font: Uint8Array, compress: BrotliCompress, options: Woff2Options = {}): Uint8Array {
  const { flavor, tables } = readSfntTables(font);
  const sorted = tables.slice().sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const glyf = options.transformGlyf === false ? null : transformedGlyf(sorted);

  const directory: number[] = [];
  const parts: Uint8Array[] = [];
  let totalSfntSize = 12 + 16 * sorted.length;
  for (const t of sorted) {
    const known = KNOWN_TAGS.indexOf(t.tag);
    let flags = known >= 0 ? known : 63;
    let data = t.data;
    let origLength = t.data.length;
    let transformLength: number | null = null;
    if (t.tag === "glyf" || t.tag === "loca") {
      if (glyf) {
        // Transform version 0: glyf carries the transformed streams, loca is rebuilt from them.
        data = t.tag === "glyf" ? glyf.data : new Uint8Array(0);
        transformLength = data.length;
        if (t.tag === "loca") origLength = glyf.locaLength;
      } else {
        flags |= NULL_TRANSFORM_GLYF_LOCA;
      }
    } else if (t.tag === "head" && glyf) {
      // Bit 11: font data was transformed losslessly for compression; and
      // the loca format the decoder will rebuild.
      data = t.data.slice();
      data[16] |= 0x08;
      data[50] = 0;
      data[51] = glyf.indexFormat;
    }
    directory.push(flags);
    if (known < 0) for (let i = 0; i < 4; i++) directory.push(t.tag.charCodeAt(i) & 0xff);
    directory.push(...uintBase128(origLength));
    if (transformLength !== null) directory.push(...uintBase128(transformLength));
    parts.push(data);
    totalSfntSize += (origLength + 3) & ~3;
  }

  // Table data back to back, without padding, in directory order.
  const stream = new Uint8Array(parts.reduce((n, d) => n + d.length, 0));
  let at = 0;
  for (const d of parts) {
    stream.set(d, at);
    at += d.length;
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
