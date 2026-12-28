/**
 * The glyf transform of WOFF2 (section 5.1): glyph records taken apart into
 * streams of contour counts, point counts, flags, triplet-encoded points,
 * components, bounding boxes and instructions, which compress better.
 */
import { BinaryWriter } from "../binary.js";
import type { BBox } from "../glyphs/outline.js";

/** The glyph data is damaged, or holds something the transform does not carry. */
export class GlyfTransformError extends Error {}

export interface TransformedGlyf {
  data: Uint8Array;
  /** indexToLocFormat of the loca table that decoders rebuild. */
  indexFormat: 0 | 1;
  /** Length of that loca table. */
  locaLength: number;
  /** Left edge (xMin) of each glyph, 0 for empty glyphs. */
  xMins: number[];
}

const POINT_FLAG = { onCurve: 0x01, xShort: 0x02, yShort: 0x04, repeat: 0x08, xSameOrPositive: 0x10, ySameOrPositive: 0x20, overlap: 0x40 } as const;
const COMPONENT_FLAG = { words: 0x0001, scale: 0x0008, more: 0x0020, xyScale: 0x0040, twoByTwo: 0x0080, instructions: 0x0100 } as const;
/** Short loca entries are halved 16-bit offsets. */
const MAX_SHORT_OFFSET = 0x1fffe;

const pad4 = (length: number) => (length + 3) & ~3;

/** Reads a glyph record in order; every read is checked against the end of the record. */
class GlyphReader {
  private at = 0;

  constructor(
    private readonly record: Uint8Array,
    private readonly gid: number
  ) {}

  fail(problem: string): never {
    throw new GlyfTransformError(`glyph ${this.gid} ${problem}`);
  }

  bytes(length: number): Uint8Array {
    if (this.at + length > this.record.length) this.fail("runs past its end");
    this.at += length;
    return this.record.subarray(this.at - length, this.at);
  }

  uint8(): number {
    return this.bytes(1)[0];
  }

  uint16(): number {
    const [high, low] = this.bytes(2);
    return (high << 8) | low;
  }

  int16(): number {
    return (this.uint16() << 16) >> 16;
  }

  /** A component record as it is stored, and its flags. */
  component(): { record: Uint8Array; flags: number } {
    const start = this.at;
    const flags = this.uint16();
    const { words, scale, xyScale, twoByTwo } = COMPONENT_FLAG;
    this.bytes(2 + (flags & words ? 4 : 2) + (flags & scale ? 2 : flags & xyScale ? 4 : flags & twoByTwo ? 8 : 0));
    return { record: this.record.subarray(start, this.at), flags };
  }

  flags(count: number): Uint8Array {
    const flags = new Uint8Array(count);
    for (let i = 0; i < count; ) {
      const flag = this.uint8();
      const run = 1 + (flag & POINT_FLAG.repeat ? this.uint8() : 0);
      if (i + run > count) this.fail("has a flag repeat that runs past its points");
      flags.fill(flag, i, i + run);
      i += run;
    }
    return flags;
  }

  /** Distances from point to point on one axis. */
  deltas(flags: Uint8Array, short: number, sameOrPositive: number): Int32Array {
    return Int32Array.from(flags, (flag) => {
      if (flag & short) return flag & sameOrPositive ? this.uint8() : -this.uint8();
      return flag & sameOrPositive ? 0 : this.int16();
    });
  }
}

class GlyfTransform {
  private readonly contourCounts: number[] = [];
  private readonly pointCounts: number[] = [];
  private readonly flags: number[] = [];
  private readonly glyphs: number[] = [];
  private readonly components: number[] = [];
  private readonly bboxBitmap: Uint8Array;
  private readonly bboxes: number[] = [];
  private readonly instructions: number[] = [];
  private readonly xMins: number[];
  /**
   * Decoders rebuild glyf with every glyph padded to 4 bytes and their own
   * flag and coordinate packing; this bounds its size, to choose the loca
   * format.
   */
  private rebuiltBound = 0;

  constructor(private readonly glyphCount: number) {
    this.bboxBitmap = new Uint8Array(((glyphCount + 31) >> 5) << 2);
    this.xMins = new Array<number>(glyphCount).fill(0);
  }

  add(gid: number, record: Uint8Array): void {
    if (record.length === 0) {
      this.contourCounts.push(0, 0);
      return;
    }
    const reader = new GlyphReader(record, gid);
    const contours = reader.int16();
    const [xMin, yMin, xMax, yMax] = [reader.int16(), reader.int16(), reader.int16(), reader.int16()];
    const bbox: BBox = { xMin, yMin, xMax, yMax };
    if (contours === 0) reader.fail("has data but no contours");
    this.xMins[gid] = xMin;
    push16(this.contourCounts, contours);
    if (contours < 0) {
      this.addComposite(reader);
      this.addBBox(gid, bbox); // required for composites
      this.rebuiltBound += pad4(record.length);
      return;
    }
    const drawn = this.addSimple(reader, contours);
    if (!sameBox(drawn, bbox)) this.addBBox(gid, bbox);
  }

  private addBBox(gid: number, { xMin, yMin, xMax, yMax }: BBox): void {
    this.bboxBitmap[gid >> 3] |= 0x80 >> (gid & 7);
    for (const v of [xMin, yMin, xMax, yMax]) push16(this.bboxes, v);
  }

  private addInstructions(instructions: Uint8Array): void {
    push255(this.glyphs, instructions.length);
    for (const byte of instructions) this.instructions.push(byte);
  }

  private addComposite(reader: GlyphReader): void {
    let hasInstructions = false;
    for (let more = true; more; ) {
      const { record, flags } = reader.component();
      this.components.push(...record);
      more = (flags & COMPONENT_FLAG.more) !== 0;
      if (flags & COMPONENT_FLAG.instructions) hasInstructions = true;
    }
    if (hasInstructions) this.addInstructions(reader.bytes(reader.uint16()));
  }

  /** Returns the box around the points. */
  private addSimple(reader: GlyphReader, contours: number): BBox {
    let last = -1;
    for (let i = 0; i < contours; i++) {
      const end = reader.uint16();
      if (end <= last) reader.fail("has contour ends out of order");
      push255(this.pointCounts, end - last);
      last = end;
    }
    const pointCount = last + 1;
    const instructions = reader.bytes(reader.uint16());
    const flags = reader.flags(pointCount);
    if (flags[0] & POINT_FLAG.overlap) reader.fail("uses OVERLAP_SIMPLE, which this encoder does not carry");
    const dxs = reader.deltas(flags, POINT_FLAG.xShort, POINT_FLAG.xSameOrPositive);
    const dys = reader.deltas(flags, POINT_FLAG.yShort, POINT_FLAG.ySameOrPositive);
    const box: BBox = { xMin: Infinity, yMin: Infinity, xMax: -Infinity, yMax: -Infinity };
    let x = 0;
    let y = 0;
    flags.forEach((flag, i) => {
      this.addPoint(dxs[i], dys[i], (flag & POINT_FLAG.onCurve) !== 0);
      x += dxs[i];
      y += dys[i];
      box.xMin = Math.min(box.xMin, x);
      box.yMin = Math.min(box.yMin, y);
      box.xMax = Math.max(box.xMax, x);
      box.yMax = Math.max(box.yMax, y);
    });
    this.addInstructions(instructions);
    this.rebuiltBound += pad4(12 + contours * 2 + instructions.length + pointCount * 5);
    return box;
  }

  /** The triplet encoding of section 5.2: a flag for the shape of the move, and 1 to 4 bytes. */
  private addPoint(dx: number, dy: number, onCurve: boolean): void {
    const x = Math.abs(dx);
    const y = Math.abs(dy);
    const xSign = dx < 0 ? 0 : 1;
    const ySign = dy < 0 ? 0 : 1;
    const signs = xSign + 2 * ySign;
    const push = (flag: number, ...bytes: number[]) => {
      this.flags.push(onCurve ? flag : flag + 128);
      this.glyphs.push(...bytes);
    };
    if (dx === 0 && y < 1280) push(((y & 0xf00) >> 7) + ySign, y & 0xff);
    else if (dy === 0 && x < 1280) push(10 + ((x & 0xf00) >> 7) + xSign, x & 0xff);
    else if (x < 65 && y < 65) push(20 + ((x - 1) & 0x30) + (((y - 1) & 0x30) >> 2) + signs, (((x - 1) & 0xf) << 4) | ((y - 1) & 0xf));
    else if (x < 769 && y < 769) push(84 + 12 * (((x - 1) & 0x300) >> 8) + (((y - 1) & 0x300) >> 6) + signs, (x - 1) & 0xff, (y - 1) & 0xff);
    else if (x < 4096 && y < 4096) push(120 + signs, x >> 4, ((x & 0xf) << 4) | (y >> 8), y & 0xff);
    else push(124 + signs, x >> 8, x & 0xff, y >> 8, y & 0xff);
  }

  /** `indexFormat` is the font's own, kept unless the rebuilt glyf may outgrow short offsets. */
  finish(indexFormat: 0 | 1): TransformedGlyf {
    const rebuiltFormat = indexFormat === 0 && this.rebuiltBound <= MAX_SHORT_OFFSET ? 0 : 1;
    const bboxStream = [...this.bboxBitmap, ...this.bboxes];
    const streams = [this.contourCounts, this.pointCounts, this.flags, this.glyphs, this.components, bboxStream, this.instructions];
    const w = new BinaryWriter(36 + streams.reduce((n, stream) => n + stream.length, 0));
    w.uint16(0).uint16(0); // reserved, and optionFlags without an overlapSimpleBitmap
    w.uint16(this.glyphCount).uint16(rebuiltFormat);
    for (const stream of streams) w.uint32(stream.length);
    for (const stream of streams) w.bytes(Uint8Array.from(stream));
    return {
      data: w.toUint8Array(),
      indexFormat: rebuiltFormat,
      locaLength: (this.glyphCount + 1) * (rebuiltFormat ? 4 : 2),
      xMins: this.xMins,
    };
  }
}

function sameBox(a: BBox, b: BBox): boolean {
  return a.xMin === b.xMin && a.yMin === b.yMin && a.xMax === b.xMax && a.yMax === b.yMax;
}

function push16(out: number[], value: number): void {
  out.push((value >> 8) & 0xff, value & 0xff);
}

/** 255UInt16 (section 4.1). */
function push255(out: number[], value: number): void {
  if (value < 253) out.push(value);
  else if (value < 506) out.push(255, value - 253);
  else if (value < 762) out.push(254, value - 506);
  else out.push(253, value >> 8, value & 0xff);
}

/** Throws GlyfTransformError when the tables are damaged or hold what the transform does not carry. */
export function transformGlyf(glyf: Uint8Array, loca: Uint8Array, glyphCount: number, indexFormat: 0 | 1): TransformedGlyf {
  if (loca.length < (glyphCount + 1) * (indexFormat === 0 ? 2 : 4)) throw new GlyfTransformError("loca is shorter than numGlyphs");
  const view = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const offset = (i: number) => (indexFormat === 0 ? view.getUint16(i * 2) * 2 : view.getUint32(i * 4));
  const transform = new GlyfTransform(glyphCount);
  for (let gid = 0; gid < glyphCount; gid++) {
    const start = offset(gid);
    const end = offset(gid + 1);
    if (end < start || end > glyf.length) throw new GlyfTransformError(`loca entry ${gid} is out of order or past glyf`);
    transform.add(gid, glyf.subarray(start, end));
  }
  return transform.finish(indexFormat);
}
