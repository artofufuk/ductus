/** The tables of a font file: OpenType, a TrueType/OpenType collection, WOFF or WOFF2. */
import { MAX_UNPACKED, tooLargeError, unpackLimited } from "./decompress.js";
import { MAX_COLLECTION_FONTS, woff2AllMetadata, woff2Directory } from "./woff2.js";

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

const tagAt = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

/** Reads the directory at `start`. Never copies table bytes. */
function sfntTables(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  fontIndex: number | null = null,
  onlyTags?: ReadonlySet<string>
): FontTables {
  const suffix = fontIndex !== null ? ` [font #${fontIndex}]` : "";
  if (start < 0 || start + 12 > bytes.length) {
    throw new Error(`The font file is incomplete${suffix}. Download or export it again`);
  }
  const tables: FontTables = new Map();
  const count = view.getUint16(start + 4);
  if (start + 12 + count * 16 > bytes.length) {
    throw new Error(`The font file is incomplete${suffix}. Download or export it again`);
  }
  for (let i = 0; i < count; i++) {
    const at = start + 12 + i * 16;
    const tag = tagAt(bytes, at);
    if (onlyTags && !onlyTags.has(tag)) continue;
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + length > bytes.length) {
      throw new Error(`The font file is incomplete${suffix}. Download or export it again`);
    }
    tables.set(tag, bytes.subarray(offset, offset + length));
  }
  return tables;
}

function woffTables(bytes: Uint8Array, view: DataView, inflate: FontDecoders["inflate"], onlyTags?: ReadonlySet<string>): FontTables {
  if (bytes.length < 44) throw new Error("The font file is incomplete. Download or export it again");
  const tables: FontTables = new Map();
  const count = view.getUint16(12);
  if (44 + count * 20 > bytes.length) throw new Error("The font file is incomplete. Download or export it again");
  let totalUnpacked = 0;
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    const tag = tagAt(bytes, at);
    if (onlyTags && !onlyTags.has(tag)) continue;
    const offset = view.getUint32(at + 4);
    const stored = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + stored > bytes.length || stored > length) throw new Error("The font file is damaged");
    totalUnpacked += length;
    if (length > MAX_UNPACKED || totalUnpacked > MAX_UNPACKED) throw tooLargeError();
    const data = bytes.subarray(offset, offset + stored);
    if (stored < length && !inflate) throw new Error("WOFF files need a zlib decompressor");
    const table = stored < length ? unpackLimited(inflate!, data, length) : data;
    tables.set(tag, table);
  }
  return tables;
}

function collectionInfo(bytes: Uint8Array, view: DataView): { numFonts: number; headerEnd: number } {
  if (bytes.length < 16) throw new Error("The font file is incomplete. Download or export it again");
  const numFonts = view.getUint32(8);
  if (numFonts === 0) throw new Error("The font collection is empty");
  if (numFonts > MAX_COLLECTION_FONTS) throw new Error(`The font collection lists too many fonts (${numFonts})`);
  const headerEnd = 12 + numFonts * 4;
  if (headerEnd > bytes.length) throw new Error("The font file is incomplete. Download or export it again");
  return { numFonts, headerEnd };
}

function collectionFontTables(
  bytes: Uint8Array,
  view: DataView,
  numFonts: number,
  headerEnd: number,
  fontIndex: number,
  onlyTags?: ReadonlySet<string>
): FontTables {
  if (!Number.isInteger(fontIndex) || fontIndex < 0 || fontIndex >= numFonts) {
    throw new Error(`Font index ${fontIndex} is out of range for collection of ${numFonts} fonts`);
  }
  const offset = view.getUint32(12 + fontIndex * 4);
  if (offset < headerEnd || offset + 12 > bytes.length) {
    throw new Error(`The font file is incomplete [font #${fontIndex}]. Download or export it again`);
  }
  const subSig = view.getUint32(offset);
  if (subSig === SIGNATURE.collection) {
    throw new Error(`The font collection contains a nested collection [font #${fontIndex}]`);
  }
  if (!SFNT.has(subSig)) {
    throw new Error(`The font collection entry is not a valid SFNT font [font #${fontIndex}]`);
  }
  return sfntTables(bytes, view, offset, fontIndex, onlyTags);
}

/** The tables by tag along with collection size and resolved index. */
export function fontDirectory(
  bytes: Uint8Array,
  options: FontDecoders & { fontIndex?: number } = {},
  onlyTags?: ReadonlySet<string>
): { tables: FontTables; fontCount: number; fontIndex: number } {
  if (bytes.length < 12) throw new Error("This is not a font file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = view.getUint32(0);
  if (SFNT.has(signature)) {
    const resolved = options.fontIndex ?? 0;
    if (!Number.isInteger(resolved) || resolved !== 0) {
      throw new Error(`Font index ${resolved} is out of range for single font`);
    }
    return { tables: sfntTables(bytes, view, 0, null, onlyTags), fontCount: 1, fontIndex: 0 };
  }
  if (signature === SIGNATURE.collection) {
    const { numFonts, headerEnd } = collectionInfo(bytes, view);
    const resolved = options.fontIndex ?? 0;
    return {
      tables: collectionFontTables(bytes, view, numFonts, headerEnd, resolved, onlyTags),
      fontCount: numFonts,
      fontIndex: resolved,
    };
  }
  if (signature === SIGNATURE.woff) {
    const resolved = options.fontIndex ?? 0;
    if (!Number.isInteger(resolved) || resolved !== 0) {
      throw new Error(`Font index ${resolved} is out of range for single font`);
    }
    return { tables: woffTables(bytes, view, options.inflate, onlyTags), fontCount: 1, fontIndex: 0 };
  }
  if (signature === SIGNATURE.woff2) {
    return woff2Directory(bytes, options.brotliDecompress, options.fontIndex, onlyTags);
  }
  throw new Error("This is not a font file");
}

/** Reads only `onlyTags` for every font inside a single font or collection without copying table payloads. */
export function allFontMetadata(
  bytes: Uint8Array,
  decoders: FontDecoders = {},
  onlyTags: ReadonlySet<string>
): FontTables[] {
  if (bytes.length < 12) throw new Error("This is not a font file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = view.getUint32(0);
  if (SFNT.has(signature)) return [sfntTables(bytes, view, 0, null, onlyTags)];
  if (signature === SIGNATURE.collection) {
    const { numFonts, headerEnd } = collectionInfo(bytes, view);
    return Array.from({ length: numFonts }, (_, idx) => collectionFontTables(bytes, view, numFonts, headerEnd, idx, onlyTags));
  }
  if (signature === SIGNATURE.woff) return [woffTables(bytes, view, decoders.inflate, onlyTags)];
  if (signature === SIGNATURE.woff2) return woff2AllMetadata(bytes, decoders.brotliDecompress, onlyTags);
  throw new Error("This is not a font file");
}

/** The tables by tag. Of a collection, those of `fontIndex` (default 0). */
export function fontTables(bytes: Uint8Array, options: FontDecoders & { fontIndex?: number } = {}): FontTables {
  return fontDirectory(bytes, options).tables;
}
