/** The tables of a font file: OpenType, a TrueType collection, WOFF or WOFF2. */
import { rebuildWoff2 } from "./woff2.js";

/** Decompressors, which the caller supplies so that this module needs no Node built-ins. */
export interface FontDecoders {
  /** zlib, for WOFF. */
  inflate?: ((data: Uint8Array, maxOutputLength?: number) => Uint8Array) | undefined;
  /** Brotli, for WOFF2. */
  brotliDecompress?: ((data: Uint8Array, maxOutputLength?: number) => Uint8Array) | undefined;
}

export type FontTables = Map<string, Uint8Array>;

/** What a file starts with. */
const SIGNATURE = { woff: 0x774f4646, woff2: 0x774f4632, collection: 0x74746366 } as const;
const SFNT = new Set([0x00010000, 0x4f54544f, 0x74727565, 0x74797031]);

export const MAX_UNPACKED_MB = 512;
export const MAX_UNPACKED = MAX_UNPACKED_MB * 1024 * 1024;
export const tooLargeError = () => new Error(`The font has more than ${MAX_UNPACKED_MB} MB when unpacked; open its TTF or OTF file instead`);

const isLimitError = (error: unknown): boolean =>
  error instanceof RangeError || (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ERR_BUFFER_TOO_LARGE");

export function unpackLimited(
  decompress: (data: Uint8Array, maxOutputLength?: number) => Uint8Array,
  data: Uint8Array,
  expectedLength: number
): Uint8Array {
  let unpacked: Uint8Array;
  try {
    unpacked = decompress(data, expectedLength);
  } catch (error) {
    if (isLimitError(error)) throw new Error("The font file is damaged");
    throw error;
  }
  if (unpacked.length !== expectedLength) throw new Error("The font file is damaged");
  return unpacked;
}

const tagAt = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

/** Reads the directory at `start`. */
function sfntTables(bytes: Uint8Array, view: DataView, start: number): FontTables {
  if (start < 0 || start + 12 > bytes.length) throw new Error("The font file is incomplete. Download or export it again");
  const tables: FontTables = new Map();
  const count = view.getUint16(start + 4);
  if (start + 12 + count * 16 > bytes.length) throw new Error("The font file is incomplete. Download or export it again");
  for (let i = 0; i < count; i++) {
    const at = start + 12 + i * 16;
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + length > bytes.length) throw new Error("The font file is incomplete. Download or export it again");
    tables.set(tagAt(bytes, at), bytes.subarray(offset, offset + length));
  }
  return tables;
}

function woffTables(bytes: Uint8Array, view: DataView, inflate: FontDecoders["inflate"]): FontTables {
  if (bytes.length < 44) throw new Error("The font file is incomplete. Download or export it again");
  const tables: FontTables = new Map();
  const count = view.getUint16(12);
  if (44 + count * 20 > bytes.length) throw new Error("The font file is incomplete. Download or export it again");
  let totalUnpacked = 0;
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    const offset = view.getUint32(at + 4);
    const stored = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + stored > bytes.length || stored > length) throw new Error("The font file is damaged");
    totalUnpacked += length;
    if (length > MAX_UNPACKED || totalUnpacked > MAX_UNPACKED) throw tooLargeError();
    const data = bytes.subarray(offset, offset + stored);
    if (stored < length && !inflate) throw new Error("WOFF files need a zlib decompressor");
    const table = stored < length ? unpackLimited(inflate!, data, length) : data;
    tables.set(tagAt(bytes, at), table);
  }
  return tables;
}

/** The tables by tag. Of a collection, those of its first font. */
export function fontTables(bytes: Uint8Array, decoders: FontDecoders = {}): FontTables {
  if (bytes.length < 12) throw new Error("This is not a font file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = view.getUint32(0);
  if (SFNT.has(signature)) return sfntTables(bytes, view, 0);
  if (signature === SIGNATURE.collection) {
    if (bytes.length < 16) throw new Error("The font file is incomplete. Download or export it again");
    return sfntTables(bytes, view, view.getUint32(12));
  }
  if (signature === SIGNATURE.woff) return woffTables(bytes, view, decoders.inflate);
  if (signature === SIGNATURE.woff2) return rebuildWoff2(bytes, decoders.brotliDecompress);
  throw new Error("This is not a font file");
}
