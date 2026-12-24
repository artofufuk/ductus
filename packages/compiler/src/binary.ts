/**
 * Pure TypeScript big-endian binary writer for SFNT / OpenType tables.
 * Uses only ArrayBuffer, Uint8Array, and DataView (zero Node built-ins).
 */

export class BinaryWriter {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;

  constructor(initialCapacity = 256) {
    this.buf = new Uint8Array(Math.max(16, initialCapacity));
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
  }

  get length(): number {
    return this.pos;
  }

  private ensure(extra: number): void {
    const needed = this.pos + extra;
    if (needed <= this.buf.length) return;
    let nextCap = this.buf.length;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
  }

  uint8(v: number): this {
    this.ensure(1);
    this.view.setUint8(this.pos, v & 0xff);
    this.pos += 1;
    return this;
  }

  int8(v: number): this {
    this.ensure(1);
    this.view.setInt8(this.pos, v);
    this.pos += 1;
    return this;
  }

  uint16(v: number): this {
    this.ensure(2);
    this.view.setUint16(this.pos, v & 0xffff, false);
    this.pos += 2;
    return this;
  }

  int16(v: number): this {
    this.ensure(2);
    this.view.setInt16(this.pos, Math.max(-32768, Math.min(32767, Math.round(v))), false);
    this.pos += 2;
    return this;
  }

  uint32(v: number): this {
    this.ensure(4);
    this.view.setUint32(this.pos, v >>> 0, false);
    this.pos += 4;
    return this;
  }

  int32(v: number): this {
    this.ensure(4);
    this.view.setInt32(this.pos, v | 0, false);
    this.pos += 4;
    return this;
  }

  fixed1616(v: number): this {
    return this.int32(Math.round(v * 65536));
  }

  f2dot14(v: number): this {
    const scaled = Math.max(-32768, Math.min(32767, Math.round(v * 16384)));
    return this.int16(scaled);
  }

  longDateTime(unixSeconds: number): this {
    // OpenType epoch is 1904-01-01T00:00:00Z (2082844800 seconds before Unix epoch)
    const macEpochSeconds = BigInt(Math.floor(unixSeconds)) + 2082844800n;
    const high = Number((macEpochSeconds >> 32n) & 0xffffffffn);
    const low = Number(macEpochSeconds & 0xffffffffn);
    this.uint32(high);
    this.uint32(low);
    return this;
  }

  tag(t: string): this {
    this.ensure(4);
    for (let i = 0; i < 4; i++) {
      const code = i < t.length ? t.charCodeAt(i) & 0x7f : 0x20;
      this.buf[this.pos + i] = code;
    }
    this.pos += 4;
    return this;
  }

  bytes(data: Uint8Array): this {
    if (data.length === 0) return this;
    this.ensure(data.length);
    this.buf.set(data, this.pos);
    this.pos += data.length;
    return this;
  }

  zeros(count: number): this {
    if (count <= 0) return this;
    this.ensure(count);
    this.buf.fill(0, this.pos, this.pos + count);
    this.pos += count;
    return this;
  }

  pad4(): this {
    const rem = this.pos & 3;
    if (rem !== 0) {
      this.zeros(4 - rem);
    }
    return this;
  }

  patchUint16(offset: number, v: number): this {
    this.view.setUint16(offset, v & 0xffff, false);
    return this;
  }

  patchUint32(offset: number, v: number): this {
    this.view.setUint32(offset, v >>> 0, false);
    return this;
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

export function fitsInt16(v: number): boolean {
  return v >= -0x8000 && v <= 0x7fff;
}

/** Whether f2dot14() writes `v` without clamping it. */
export function fitsF2Dot14(v: number): boolean {
  return fitsInt16(Math.round(v * 0x4000));
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function calcTableChecksum(data: Uint8Array): number {
  let sum = 0;
  const len = data.length;
  const fullLongs = len & ~3;
  for (let i = 0; i < fullLongs; i += 4) {
    const val =
      ((data[i] << 24) |
        (data[i + 1] << 16) |
        (data[i + 2] << 8) |
        data[i + 3]) >>>
      0;
    sum = (sum + val) >>> 0;
  }
  const rem = len - fullLongs;
  if (rem > 0) {
    let val = 0;
    for (let i = 0; i < rem; i++) {
      val |= data[fullLongs + i] << (24 - i * 8);
    }
    sum = (sum + (val >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

export function encodeUtf16BE(str: string): Uint8Array {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out[i * 2] = (code >> 8) & 0xff;
    out[i * 2 + 1] = code & 0xff;
  }
  return out;
}

export function encodeAscii(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0x7f;
  }
  return out;
}

export function calcSearchParams(count: number, entrySize: number): {
  searchRange: number;
  entrySelector: number;
  rangeShift: number;
} {
  if (count <= 0) {
    return { searchRange: 0, entrySelector: 0, rangeShift: 0 };
  }
  let entrySelector = 0;
  let power = 1;
  while (power * 2 <= count) {
    power *= 2;
    entrySelector += 1;
  }
  const searchRange = power * entrySize;
  const rangeShift = count * entrySize - searchRange;
  return { searchRange, entrySelector, rangeShift };
}
