/**
 * CFF (Compact Font Format, Adobe Technical Note #5176) table writer for
 * OpenType fonts with PostScript outlines. One font, Type 2 charstrings,
 * format 0 charset, no subroutines, standard encoding.
 */
import { BinaryWriter } from "../binary.js";
import type { BBox } from "../glyphs/outline.js";
import type { PrivateHints } from "../hinting/postscript.js";
import { CFF_STANDARD_STRINGS } from "./cff-strings.js";

const STANDARD_SID = new Map<string, number>(CFF_STANDARD_STRINGS.map((s, i) => [s, i]));

export interface CffFontInfo {
  postscriptName: string;
  fullName: string;
  familyName: string;
  weight: string;
  copyright?: string | undefined;
  unitsPerEm: number;
  italicAngle: number;
  underlinePosition: number;
  underlineThickness: number;
  fontBBox: BBox;
  /** Glyph names in glyph ID order; index 0 must be ".notdef". */
  glyphNames: string[];
  /** Type 2 charstrings in glyph ID order. */
  charstrings: Uint8Array[];
  /** Global subroutines shared by the charstrings. */
  globalSubrs?: Uint8Array[];
  /** Zones and stems for the hints in the charstrings. */
  hints?: PrivateHints | null;
}

/** Printable ASCII only, as CFF strings are not Unicode. */
function asciiString(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, "?");
}

function encodeIndex(items: Uint8Array[], isCff2 = false): Uint8Array {
  if (items.length === 0) return isCff2 ? Uint8Array.of(0, 0, 0, 0) : Uint8Array.of(0, 0);
  if (items.length > 0xffff) throw new Error(`CFF INDEX with ${items.length} entries exceeds 65535`);
  const dataLength = items.reduce((s, it) => s + it.length, 0);
  const lastOffset = dataLength + 1;
  const offSize = lastOffset < 0x100 ? 1 : lastOffset < 0x10000 ? 2 : lastOffset < 0x1000000 ? 3 : 4;
  const w = new BinaryWriter(5 + (items.length + 1) * offSize + dataLength);
  if (isCff2) w.uint32(items.length);
  else w.uint16(items.length);
  w.uint8(offSize);
  let offset = 1;
  const put = (v: number) => {
    for (let b = offSize - 1; b >= 0; b--) w.uint8(Math.floor(v / 2 ** (8 * b)) & 0xff);
  };
  put(offset);
  for (const it of items) {
    offset += it.length;
    put(offset);
  }
  for (const it of items) w.bytes(it);
  return w.toUint8Array();
}

/** DICT integer operand, shortest form. */
function dictInt(v: number): number[] {
  const i = Math.round(v);
  if (i >= -107 && i <= 107) return [i + 139];
  if (i >= 108 && i <= 1131) return [((i - 108) >> 8) + 247, (i - 108) & 0xff];
  if (i >= -1131 && i <= -108) return [((-i - 108) >> 8) + 251, (-i - 108) & 0xff];
  if (i >= -32768 && i <= 32767) return [28, (i >> 8) & 0xff, i & 0xff];
  return dictInt32(i);
}

/** DICT integer operand in the fixed 5-byte form, so offsets can be patched. */
function dictInt32(v: number): number[] {
  const i = v | 0;
  return [29, (i >>> 24) & 0xff, (i >>> 16) & 0xff, (i >>> 8) & 0xff, i & 0xff];
}

/** DICT real operand (packed BCD). */
function dictReal(v: number): number[] {
  let s = Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(10)));
  s = s.replace("e+", "e").replace(/^0\./, ".").replace(/^-0\./, "-.");
  const nibbles: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch >= "0" && ch <= "9") nibbles.push(ch.charCodeAt(0) - 48);
    else if (ch === ".") nibbles.push(0xa);
    else if (ch === "-") nibbles.push(0xe);
    else if (ch === "e" && s[i + 1] === "-") {
      nibbles.push(0xc);
      i++;
    } else if (ch === "e") nibbles.push(0xb);
  }
  nibbles.push(0xf);
  if (nibbles.length % 2) nibbles.push(0xf);
  const out = [30];
  for (let i = 0; i < nibbles.length; i += 2) out.push((nibbles[i] << 4) | nibbles[i + 1]);
  return out;
}

function op(code: number): number[] {
  return code >= 1200 ? [12, code - 1200] : [code];
}

/** Entries of the Private DICT that hints refer to. Lists hold the first value and the steps to the next. */
function hintEntries(hints: PrivateHints | null): number[] {
  if (!hints) return [];
  const list = (values: number[], code: number) => (values.length === 0 ? [] : [...values.flatMap((value, i) => dictInt(value - (i === 0 ? 0 : values[i - 1]))), ...op(code)]);
  const one = (value: number | null, code: number) => (value === null ? [] : [...dictInt(value), ...op(code)]);
  return [
    ...list(hints.blueValues, 6),
    ...list(hints.otherBlues, 7),
    ...dictReal(hints.blueScale), ...op(1209),
    ...(hints.blueShift === undefined ? [] : [...dictInt(hints.blueShift), ...op(1210)]),
    ...dictInt(hints.blueFuzz), ...op(1211),
    ...one(hints.standardHorizontal, 10),
    ...one(hints.standardVertical, 11),
    ...(hints.snapHorizontal.length > 1 ? list(hints.snapHorizontal, 1212) : []),
    ...(hints.snapVertical.length > 1 ? list(hints.snapVertical, 1213) : []),
  ];
}

/** Builds the complete CFF table. */
export function buildCffTable(info: CffFontInfo): Uint8Array {
  if (info.glyphNames.length !== info.charstrings.length || info.glyphNames[0] !== ".notdef") {
    throw new Error("CFF: glyph names and charstrings must match and start with .notdef");
  }

  const strings: string[] = [];
  const customSid = new Map<string, number>();
  const sid = (s: string): number => {
    const text = asciiString(s);
    const known = STANDARD_SID.get(text) ?? customSid.get(text);
    if (known !== undefined) return known;
    const id = 391 + strings.length;
    strings.push(text);
    customSid.set(text, id);
    return id;
  };

  const psName = asciiString(info.postscriptName).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 63) || "Untitled-Regular";
  const nameSids = {
    fullName: sid(info.fullName),
    familyName: sid(info.familyName),
    weight: sid(info.weight),
    notice: info.copyright ? sid(info.copyright) : -1,
  };
  const charset = info.glyphNames.slice(1).map((n) => sid(n));

  const topDict = (charsetOffset: number, charStringsOffset: number, privateSize: number, privateOffset: number) => {
    const bytes: number[] = [];
    if (nameSids.notice >= 0) bytes.push(...dictInt(nameSids.notice), ...op(1));
    bytes.push(...dictInt(nameSids.fullName), ...op(2));
    bytes.push(...dictInt(nameSids.familyName), ...op(3));
    bytes.push(...dictInt(nameSids.weight), ...op(4));
    if (info.italicAngle) bytes.push(...dictReal(info.italicAngle), ...op(1202));
    bytes.push(...dictInt(info.underlinePosition), ...op(1203));
    bytes.push(...dictInt(info.underlineThickness), ...op(1204));
    if (info.unitsPerEm !== 1000) {
      const s = 1 / info.unitsPerEm;
      bytes.push(...dictReal(s), ...dictInt(0), ...dictInt(0), ...dictReal(s), ...dictInt(0), ...dictInt(0), ...op(1207));
    }
    const { xMin, yMin, xMax, yMax } = info.fontBBox;
    for (const v of [xMin, yMin, xMax, yMax]) bytes.push(...dictInt(v));
    bytes.push(...op(5));
    bytes.push(...dictInt32(charsetOffset), ...op(15));
    bytes.push(...dictInt32(charStringsOffset), ...op(17));
    bytes.push(...dictInt32(privateSize), ...dictInt32(privateOffset), ...op(18));
    return Uint8Array.from(bytes);
  };

  // defaultWidthX 0, nominalWidthX 0: charstrings carry the full advance width.
  const privateDict = Uint8Array.from([...hintEntries(info.hints ?? null), ...dictInt(0), ...op(20), ...dictInt(0), ...op(21)]);

  const header = Uint8Array.of(1, 0, 4, 4);
  const nameIndex = encodeIndex([Uint8Array.from(psName, (c) => c.charCodeAt(0))]);
  const charsetBytes = new BinaryWriter(1 + charset.length * 2);
  charsetBytes.uint8(0);
  for (const s of charset) charsetBytes.uint16(s);
  const charsetData = charsetBytes.toUint8Array();
  const charStringsIndex = encodeIndex(info.charstrings);

  // The Top DICT has the same length whatever the offsets (5-byte operands),
  // so lay out once with zeros, then write the real offsets.
  const topLength = encodeIndex([topDict(0, 0, 0, 0)]).length;
  const stringIndex = encodeIndex(strings.map((s) => Uint8Array.from(s, (c) => c.charCodeAt(0))));
  const globalSubrs = encodeIndex(info.globalSubrs ?? []);
  const charsetOffset = header.length + nameIndex.length + topLength + stringIndex.length + globalSubrs.length;
  const charStringsOffset = charsetOffset + charsetData.length;
  const privateOffset = charStringsOffset + charStringsIndex.length;
  const topIndex = encodeIndex([topDict(charsetOffset, charStringsOffset, privateDict.length, privateOffset)]);
  if (topIndex.length !== topLength) throw new Error("CFF: Top DICT layout changed");

  const w = new BinaryWriter(privateOffset + privateDict.length);
  w.bytes(header).bytes(nameIndex).bytes(topIndex).bytes(stringIndex).bytes(globalSubrs);
  w.bytes(charsetData).bytes(charStringsIndex).bytes(privateDict);
  return w.toUint8Array();
}

export interface Cff2FontInfo {
  unitsPerEm: number;
  /** In glyph ID order. */
  charstrings: Uint8Array[];
  /** Global subroutines shared by the charstrings. */
  globalSubrs?: Uint8Array[];
  /** An ItemVariationStore with the regions that the charstrings blend. */
  regions: Uint8Array;
  /** The zones and stems by master, and how to blend them: into the values of the default one and what each region adds. */
  hints: { masters: PrivateHints[]; defaultIndex?: number; blend: (values: number[][]) => number[][] } | null;
}

/** Private DICT entries of a variable font. A value that varies is followed by what each region adds, and `blend`. */
function blendedHints({ masters, defaultIndex = 0, blend }: NonNullable<Cff2FontInfo["hints"]>): number[] {
  const origin = masters[defaultIndex] ?? masters[0];
  const steps = (values: number[]) => values.map((value, i) => value - (i === 0 ? 0 : values[i - 1]));
  const entry = (of: (hints: PrivateHints) => number[], code: number): number[] => {
    const byMaster = masters.map((own) => steps(of(own)));
    const first = byMaster[defaultIndex] ?? byMaster[0];
    if (first.length === 0) return [];
    // A list of another length cannot be blended
    const [values, ...regions] = blend(byMaster.map((own) => (own.length === first.length ? own : first)));
    if (regions.every((deltas) => deltas.every((delta) => delta === 0))) return [...values.flatMap(dictInt), ...op(code)];
    return [...values.flatMap(dictInt), ...values.flatMap((_, i) => regions.flatMap((deltas) => dictInt(deltas[i]))), ...dictInt(values.length), ...op(23), ...op(code)];
  };
  const list = (value: number | null) => (value === null ? [] : [value]);
  return [
    ...entry(({ blueValues }) => blueValues, 6),
    ...entry(({ otherBlues }) => otherBlues, 7),
    ...dictReal(Math.min(...masters.map(({ blueScale }) => blueScale))), ...op(1209),
    ...(origin.blueShift === undefined ? [] : [...dictInt(origin.blueShift), ...op(1210)]),
    ...dictInt(origin.blueFuzz), ...op(1211),
    ...entry(({ standardHorizontal }) => list(standardHorizontal), 10),
    ...entry(({ standardVertical }) => list(standardVertical), 11),
  ];
}

/** Builds the CFF2 table of a variable font: one Font DICT, with optional global subroutines. */
export function buildCff2Table({ unitsPerEm, charstrings, globalSubrs: subrs = [], regions, hints }: Cff2FontInfo): Uint8Array {
  const privateDict = Uint8Array.from(hints ? blendedHints(hints) : []);
  const topDict = (charStrings: number, fonts: number, store: number) => {
    const scale = 1 / unitsPerEm;
    const matrix = unitsPerEm === 1000 ? [] : [...dictReal(scale), ...dictInt(0), ...dictInt(0), ...dictReal(scale), ...dictInt(0), ...dictInt(0), ...op(1207)];
    return Uint8Array.from([...matrix, ...dictInt32(charStrings), ...op(17), ...dictInt32(fonts), ...op(1236), ...dictInt32(store), ...op(24)]);
  };
  const fontDict = (offset: number) => encodeIndex([Uint8Array.from([...dictInt32(privateDict.length), ...dictInt32(offset), ...op(18)])], true);
  const topLength = topDict(0, 0, 0).length;
  const globalSubrs = encodeIndex(subrs, true);
  const charStringsIndex = encodeIndex(charstrings, true);
  const storeOffset = 5 + topLength + globalSubrs.length;
  const charStringsOffset = storeOffset + 2 + regions.length;
  const fontsOffset = charStringsOffset + charStringsIndex.length;
  const privateOffset = fontsOffset + fontDict(0).length;
  const w = new BinaryWriter(privateOffset + privateDict.length);
  w.uint8(2).uint8(0).uint8(5).uint16(topLength); // version 2.0, size of this header
  if (regions.length > 0xffff) throw new Error(`CFF2: variation store is ${regions.length} bytes (limit 65535)`);
  w.bytes(topDict(charStringsOffset, fontsOffset, storeOffset)).bytes(globalSubrs).uint16(regions.length).bytes(regions);
  return w.bytes(charStringsIndex).bytes(fontDict(privateOffset)).bytes(privateDict).toUint8Array();
}
