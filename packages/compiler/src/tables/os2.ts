/** The OS/2 table, version 4. */
import type { FontProject } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import type { CompiledOutlines } from "../glyphs/extents.js";
import { os2MetricDefaults, unitsPerEmOf } from "./metrics.js";
import { styleFlags } from "./style.js";

const FS_SELECTION = { italic: 0x01, bold: 0x20, regular: 0x40, useTypoMetrics: 0x80 } as const;

/** ulUnicodeRange bits per OpenType 1.9 specification. */
const UNICODE_RANGES: readonly (readonly [bit: number, from: number, to: number])[] = [
  [0, 0x0000, 0x007f], // Basic Latin
  [1, 0x0080, 0x00ff], // Latin-1 Supplement
  [2, 0x0100, 0x017f], // Latin Extended-A
  [3, 0x0180, 0x024f], // Latin Extended-B
  [4, 0x0250, 0x02af], // IPA Extensions
  [4, 0x1d00, 0x1dbf], // Phonetic Extensions
  [5, 0x02b0, 0x02ff], // Spacing Modifier Letters
  [5, 0xa700, 0xa71f], // Modifier Tone Letters
  [6, 0x0300, 0x036f], // Combining Diacritical Marks
  [6, 0x1dc0, 0x1dff], // Combining Diacritical Marks Supplement
  [7, 0x0370, 0x03ff], // Greek and Coptic
  [8, 0x2c80, 0x2cff], // Coptic
  [9, 0x0400, 0x052f], // Cyrillic, Cyrillic Supplement
  [9, 0x2de0, 0x2dff], // Cyrillic Extended-A
  [9, 0xa640, 0xa69f], // Cyrillic Extended-B
  [10, 0x0530, 0x058f], // Armenian
  [11, 0x0590, 0x05ff], // Hebrew
  [12, 0xa500, 0xa63f], // Vai
  [13, 0x0600, 0x06ff], // Arabic
  [13, 0x0750, 0x077f], // Arabic Supplement
  [14, 0x07c0, 0x07ff], // NKo
  [15, 0x0900, 0x097f], // Devanagari
  [16, 0x0980, 0x09ff], // Bengali
  [17, 0x0a00, 0x0a7f], // Gurmukhi
  [18, 0x0a80, 0x0aff], // Gujarati
  [19, 0x0b00, 0x0b7f], // Oriya
  [20, 0x0b80, 0x0bff], // Tamil
  [21, 0x0c00, 0x0c7f], // Telugu
  [22, 0x0c80, 0x0cff], // Kannada
  [23, 0x0d00, 0x0d7f], // Malayalam
  [24, 0x0e00, 0x0e7f], // Thai
  [25, 0x0e80, 0x0eff], // Lao
  [26, 0x10a0, 0x10ff], // Georgian
  [26, 0x2d00, 0x2d2f], // Georgian Supplement
  [27, 0x1b00, 0x1b7f], // Balinese
  [28, 0x1100, 0x11ff], // Hangul Jamo
  [29, 0x1e00, 0x1eff], // Latin Extended Additional
  [29, 0x2c60, 0x2c7f], // Latin Extended-C
  [29, 0xa720, 0xa7ff], // Latin Extended-D
  [30, 0x1f00, 0x1fff], // Greek Extended
  [31, 0x2000, 0x206f], // General Punctuation
  [31, 0x2e00, 0x2e7f], // Supplemental Punctuation
  [32, 0x2070, 0x209f], // Superscripts And Subscripts
  [33, 0x20a0, 0x20cf], // Currency Symbols
  [34, 0x20d0, 0x20ff], // Combining Diacritical Marks For Symbols
  [35, 0x2100, 0x214f], // Letterlike Symbols
  [36, 0x2150, 0x218f], // Number Forms
  [37, 0x2190, 0x21ff], // Arrows
  [37, 0x27f0, 0x27ff], // Supplemental Arrows-A
  [37, 0x2900, 0x297f], // Supplemental Arrows-B
  [37, 0x2b00, 0x2bff], // Miscellaneous Symbols and Arrows
  [38, 0x2200, 0x22ff], // Mathematical Operators
  [38, 0x2a00, 0x2aff], // Supplemental Mathematical Operators
  [38, 0x27c0, 0x27ef], // Miscellaneous Mathematical Symbols-A
  [38, 0x2980, 0x29ff], // Miscellaneous Mathematical Symbols-B
  [39, 0x2300, 0x23ff], // Miscellaneous Technical
  [40, 0x2400, 0x243f], // Control Pictures
  [41, 0x2440, 0x245f], // Optical Character Recognition
  [42, 0x2460, 0x24ff], // Enclosed Alphanumerics
  [43, 0x2500, 0x257f], // Box Drawing
  [44, 0x2580, 0x259f], // Block Elements
  [45, 0x25a0, 0x25ff], // Geometric Shapes
  [46, 0x2600, 0x26ff], // Miscellaneous Symbols
  [47, 0x2700, 0x27bf], // Dingbats
  [48, 0x3000, 0x303f], // CJK Symbols And Punctuation
  [49, 0x3040, 0x309f], // Hiragana
  [50, 0x30a0, 0x30ff], // Katakana
  [50, 0x31f0, 0x31ff], // Katakana Phonetic Extensions
  [51, 0x3100, 0x312f], // Bopomofo
  [51, 0x31a0, 0x31bf], // Bopomofo Extended
  [52, 0x3130, 0x318f], // Hangul Compatibility Jamo
  [53, 0xa840, 0xa87f], // Phags-pa
  [54, 0x3200, 0x32ff], // Enclosed CJK Letters And Months
  [55, 0x3300, 0x33ff], // CJK Compatibility
  [56, 0xac00, 0xd7af], // Hangul Syllables
  [57, 0x10000, 0x10ffff], // Non-Plane 0
  [58, 0x10900, 0x1091f], // Phoenician
  [59, 0x2e80, 0x2eff], // CJK Radicals Supplement
  [59, 0x2f00, 0x2fdf], // Kangxi Radicals
  [59, 0x2ff0, 0x2fff], // Ideographic Description Characters
  [59, 0x3190, 0x319f], // Kanbun
  [59, 0x3400, 0x4dbf], // CJK Unified Ideographs Extension A
  [59, 0x4e00, 0x9fff], // CJK Unified Ideographs
  [59, 0x20000, 0x2a6df], // CJK Unified Ideographs Extension B
  [60, 0xe000, 0xf8ff], // Private Use Area
  [61, 0x31c0, 0x31ef], // CJK Strokes
  [61, 0xf900, 0xfaff], // CJK Compatibility Ideographs
  [61, 0x2f800, 0x2fa1f], // CJK Compatibility Ideographs Supplement
  [62, 0xfb00, 0xfb4f], // Alphabetic Presentation Forms
  [63, 0xfb50, 0xfdff], // Arabic Presentation Forms-A
  [64, 0xfe20, 0xfe2f], // Combining Half Marks
  [65, 0xfe10, 0xfe1f], // Vertical Forms
  [65, 0xfe30, 0xfe4f], // CJK Compatibility Forms
  [66, 0xfe50, 0xfe6f], // Small Form Variants
  [67, 0xfe70, 0xfeff], // Arabic Presentation Forms-B
  [68, 0xff00, 0xffef], // Halfwidth And Fullwidth Forms
  [69, 0xfff0, 0xffff], // Specials
  [70, 0x0f00, 0x0fff], // Tibetan
  [71, 0x0700, 0x074f], // Syriac
  [72, 0x0780, 0x07bf], // Thaana
  [73, 0x0d80, 0x0dff], // Sinhala
  [74, 0x1000, 0x109f], // Myanmar
  [75, 0x1200, 0x139f], // Ethiopic
  [75, 0x2d80, 0x2ddf], // Ethiopic Extended
  [76, 0x13a0, 0x13ff], // Cherokee
  [77, 0x1400, 0x167f], // Unified Canadian Aboriginal Syllabics
  [78, 0x1680, 0x169f], // Ogham
  [79, 0x16a0, 0x16ff], // Runic
  [80, 0x1780, 0x17ff], // Khmer
  [80, 0x19e0, 0x19ff], // Khmer Symbols
  [81, 0x1800, 0x18af], // Mongolian
  [82, 0x2800, 0x28ff], // Braille Patterns
  [83, 0xa000, 0xa4cf], // Yi Syllables and Radicals
  [84, 0x1700, 0x177f], // Tagalog, Hanunoo, Buhid, Tagbanwa
  [85, 0x10300, 0x1032f], // Old Italic
  [86, 0x10330, 0x1034f], // Gothic
  [87, 0x10400, 0x1044f], // Deseret
  [88, 0x1d000, 0x1d0ff], // Byzantine Musical Symbols
  [88, 0x1d100, 0x1d1ff], // Musical Symbols
  [88, 0x1d200, 0x1d24f], // Ancient Greek Musical Notation
  [89, 0x1d400, 0x1d7ff], // Mathematical Alphanumeric Symbols
  [90, 0xf0000, 0x10ffff], // Private Use (planes 15 and 16)
  [91, 0xfe00, 0xfe0f], // Variation Selectors
  [91, 0xe0100, 0xe01ef], // Variation Selectors Supplement
  [92, 0xe0000, 0xe007f], // Tags
  [93, 0x1900, 0x194f], // Limbu
  [94, 0x1950, 0x197f], // Tai Le
  [95, 0x1980, 0x19df], // New Tai Lue
  [96, 0x1a00, 0x1a1f], // Buginese
  [97, 0x2c00, 0x2c5f], // Glagolitic
  [98, 0x2d30, 0x2d7f], // Tifinagh
  [99, 0x4dc0, 0x4dff], // Yijing Hexagram Symbols
  [100, 0xa800, 0xa82f], // Syloti Nagri
  [101, 0x10000, 0x1013f], // Linear B and Aegean Numbers
  [102, 0x10140, 0x1018f], // Ancient Greek Numbers
  [103, 0x10380, 0x1039f], // Ugaritic
  [104, 0x103a0, 0x103df], // Old Persian
  [105, 0x10450, 0x1047f], // Shavian
  [106, 0x10480, 0x104af], // Osmanya
  [107, 0x10800, 0x1083f], // Cypriot Syllabary
  [108, 0x10a00, 0x10a5f], // Kharoshthi
  [109, 0x1d300, 0x1d35f], // Tai Xuan Jing Symbols
  [110, 0x12000, 0x1247f], // Cuneiform
  [111, 0x1d360, 0x1d37f], // Counting Rod Numerals
  [112, 0x1b80, 0x1bbf], // Sundanese
  [113, 0x1c00, 0x1c4f], // Lepcha
  [114, 0x1c50, 0x1c7f], // Ol Chiki
  [115, 0xa880, 0xa8df], // Saurashtra
  [116, 0xa900, 0xa92f], // Kayah Li
  [117, 0xa930, 0xa95f], // Rejang
  [118, 0xaa00, 0xaa5f], // Cham
  [119, 0x10190, 0x101cf], // Ancient Symbols
  [120, 0x101d0, 0x101ff], // Phaistos Disc
  [121, 0x10280, 0x102df], // Lycian, Carian
  [121, 0x10920, 0x1093f], // Lydian
  [122, 0x1f000, 0x1f09f], // Domino Tiles and Mahjong Tiles
];

const CODE_PAGE = {
  latin1: 1 << 0,
  latin2: 1 << 1,
  cyrillic: 1 << 2,
  greek: 1 << 3,
  turkish: 1 << 4,
  hebrew: 1 << 5,
  arabic: 1 << 6,
  baltic: 1 << 7,
  vietnamese: 1 << 8,
  thai: 1 << 16,
  japanese: 1 << 17,
  simplifiedChinese: 1 << 18,
  korean: 1 << 19,
  traditionalChinese: 1 << 20,
} as const;

/** ĞğİıŞş, which code page 1254 adds to 1252. */
const TURKISH_CODEPOINTS = [0x011e, 0x011f, 0x0130, 0x0131, 0x015e, 0x015f];
const LATIN2_CODEPOINTS = [
  0x0104, 0x0105, 0x0106, 0x0107, 0x010c, 0x010d, 0x0118, 0x0119, 0x011a, 0x011b,
  0x0141, 0x0142, 0x0143, 0x0144, 0x0150, 0x0151, 0x0158, 0x0159, 0x015a, 0x015b,
  0x016e, 0x016f, 0x0170, 0x0171, 0x0179, 0x017a, 0x017b, 0x017c,
];
const BALTIC_CODEPOINTS = [
  0x0100, 0x0101, 0x0112, 0x0113, 0x0116, 0x0117, 0x0122, 0x0123, 0x012a, 0x012b,
  0x012e, 0x012f, 0x0136, 0x0137, 0x013b, 0x013c, 0x0145, 0x0146, 0x016a, 0x016b,
  0x0172, 0x0173,
];
const VIETNAMESE_CODEPOINTS = [0x01a0, 0x01a1, 0x01af, 0x01b0];

/** The four ulUnicodeRange words. */
function unicodeRanges(codepoints: Iterable<number>): number[] {
  const words = [0, 0, 0, 0];
  for (const cp of codepoints) {
    if (cp >= 0x10000) words[1] |= 1 << (57 & 31);
    for (const [bit, from, to] of UNICODE_RANGES) {
      if (bit !== 57 && cp >= from && cp <= to) words[bit >> 5] |= 1 << (bit & 31);
    }
  }
  return words.map((word) => word >>> 0);
}

/** Sets bits from explicit 0-based bit indices into `wordCount` uint32 words. */
function bitWords(bits: readonly number[], wordCount: number): number[] {
  const words = new Array<number>(wordCount).fill(0);
  for (const bit of bits) {
    if (Number.isInteger(bit) && bit >= 0 && bit < wordCount * 32) {
      words[bit >> 5] |= 1 << (bit & 31);
    }
  }
  return words.map((word) => word >>> 0);
}

/** True when at least 90% of `required` code points are present. */
function hasCoverage(codepoints: ReadonlyMap<number, number>, required: readonly number[]): boolean {
  let present = 0;
  for (const cp of required) if (codepoints.has(cp)) present++;
  return required.length > 0 && present / required.length >= 0.9;
}

function countInRange(codepoints: ReadonlyMap<number, number>, from: number, to: number): number {
  let count = 0;
  for (const cp of codepoints.keys()) if (cp >= from && cp <= to) count++;
  return count;
}

const LATIN1_LETTERS = Array.from({ length: 26 }, (_, i) => 0x41 + i).concat(Array.from({ length: 26 }, (_, i) => 0x61 + i));

/** Windows code page bits for ulCodePageRange1. */
function codePageRange1(codepoints: ReadonlyMap<number, number>): number {
  let bits = 0;
  if (hasCoverage(codepoints, LATIN1_LETTERS)) bits |= CODE_PAGE.latin1;
  if (countInRange(codepoints, 0x0391, 0x03c9) >= 40) bits |= CODE_PAGE.greek;
  if (countInRange(codepoints, 0x0410, 0x044f) >= 58) bits |= CODE_PAGE.cyrillic;
  if (countInRange(codepoints, 0x05d0, 0x05ea) >= 24) bits |= CODE_PAGE.hebrew;
  if (countInRange(codepoints, 0x0621, 0x064a) >= 32) bits |= CODE_PAGE.arabic;
  if (countInRange(codepoints, 0x0e01, 0x0e3a) >= 40) bits |= CODE_PAGE.thai;
  if (countInRange(codepoints, 0x1ea0, 0x1ef9) >= 80) bits |= CODE_PAGE.vietnamese;
  if (countInRange(codepoints, 0x3041, 0x30f6) >= 120) bits |= CODE_PAGE.japanese;
  if (countInRange(codepoints, 0x4e00, 0x9fff) >= 2000) bits |= CODE_PAGE.simplifiedChinese | CODE_PAGE.traditionalChinese;
  if (countInRange(codepoints, 0xac00, 0xd7af) >= 2000) bits |= CODE_PAGE.korean;
  if (hasCoverage(codepoints, LATIN2_CODEPOINTS)) bits |= CODE_PAGE.latin2;
  if (hasCoverage(codepoints, TURKISH_CODEPOINTS)) bits |= CODE_PAGE.turkish;
  if (hasCoverage(codepoints, BALTIC_CODEPOINTS)) bits |= CODE_PAGE.baltic;
  if (hasCoverage(codepoints, VIETNAMESE_CODEPOINTS)) bits |= CODE_PAGE.vietnamese;
  return (bits === 0 ? CODE_PAGE.latin1 : bits) >>> 0;
}

/** The blocks of Unicode that a code page is about, by the bits of both. */
const BLOCKS_OF_CODE_PAGE: readonly (readonly [codePage: number, blocks: readonly number[]])[] = [
  [CODE_PAGE.latin2, [2]], [CODE_PAGE.turkish, [2]], [CODE_PAGE.baltic, [2]], [CODE_PAGE.vietnamese, [29]], [CODE_PAGE.greek, [7]], [CODE_PAGE.cyrillic, [9]],
  [CODE_PAGE.hebrew, [11]], [CODE_PAGE.arabic, [13]], [CODE_PAGE.thai, [24]], [CODE_PAGE.japanese, [49, 50]], [CODE_PAGE.korean, [56]],
];

/**
 * What the font says it is made for. A font that was opened keeps its own
 * words, and gets those of a script that it has all letters of by now.
 */
function rangesOf(project: FontProject, codepoints: ReadonlyMap<number, number>): { blocks: number[]; codePages: number[] } {
  const found = codePageRange1(codepoints);
  const blocks = project.unicodeRanges ? bitWords(project.unicodeRanges, 4) : unicodeRanges(codepoints.keys());
  const codePages = project.codePageRanges ? bitWords(project.codePageRanges, 2) : [found, 0];
  // Latin is what a font without any other script gets, too, and a Japanese font has the characters of Chinese without being made for it
  const added = found & ~(CODE_PAGE.latin1 | CODE_PAGE.simplifiedChinese | CODE_PAGE.traditionalChinese);
  if (project.codePageRanges) codePages[0] = (codePages[0] | added) >>> 0;
  if (project.unicodeRanges) {
    for (const [codePage, bits] of BLOCKS_OF_CODE_PAGE) {
      if (added & codePage) for (const bit of bits) blocks[bit >> 5] = (blocks[bit >> 5] | (1 << (bit & 31))) >>> 0;
    }
  }
  return { blocks, codePages };
}

/** First and last code point, in the 16 bits OS/2 has for each. */
function charRange(codepoints: Iterable<number>): { first: number; last: number } {
  let first = 0xffff;
  let last = -1;
  for (const cp of codepoints) {
    first = Math.min(first, cp);
    last = Math.max(last, Math.min(cp, 0xffff));
  }
  return last < 0 ? { first: 0x20, last: 0x20 } : { first, last };
}

function averageAdvance({ glyphs }: CompiledOutlines, fallback: number): number {
  const widths = glyphs.map((g) => g.advanceWidth).filter((width) => width > 0);
  return widths.length > 0 ? Math.round(widths.reduce((sum, width) => sum + width, 0) / widths.length) : fallback;
}

/** `maxContext` is the longest run of glyphs a layout rule looks at. */
export function buildOS2Table(
  project: FontProject,
  outlines: CompiledOutlines,
  codepoints: ReadonlyMap<number, number>,
  maxContext: number
): Uint8Array {
  const m = project.metrics;
  const upm = unitsPerEmOf(m);
  const em = (fraction: number) => Math.round(upm * fraction);
  const defaults = os2MetricDefaults(m);
  const { isBold, isItalic, weightClass, widthClass } = styleFlags(project);
  const { yMin, yMax } = outlines.extents.bbox;
  const { first, last } = charRange(codepoints.keys());

  let selection: number = m.lines?.useTypo === false ? 0 : FS_SELECTION.useTypoMetrics;
  if (isItalic) selection |= FS_SELECTION.italic;
  if (isBold) selection |= FS_SELECTION.bold;
  if (!isBold && !isItalic) selection |= FS_SELECTION.regular;

  const w = new BinaryWriter(96);
  w.uint16(4); // version
  w.int16(averageAdvance(outlines, em(0.5))); // xAvgCharWidth
  w.uint16(weightClass);
  w.uint16(widthClass);
  w.uint16(project.embedding ?? 0); // fsType
  w.int16(m.subscriptXSize ?? defaults.subscriptXSize)
    .int16(m.subscriptYSize ?? defaults.subscriptYSize)
    .int16(m.subscriptXOffset ?? defaults.subscriptXOffset)
    .int16(m.subscriptYOffset ?? defaults.subscriptYOffset);
  w.int16(m.superscriptXSize ?? defaults.superscriptXSize)
    .int16(m.superscriptYSize ?? defaults.superscriptYSize)
    .int16(m.superscriptXOffset ?? defaults.superscriptXOffset)
    .int16(m.superscriptYOffset ?? defaults.superscriptYOffset);
  w.int16(m.strikeoutSize ?? defaults.strikeoutSize);
  w.int16(m.strikeoutPosition ?? defaults.strikeoutPosition);
  w.int16(project.familyClass ?? 0); // sFamilyClass
  for (let i = 0; i < 10; i++) w.uint8(Math.max(0, Math.min(255, Math.round(project.panose?.[i] ?? 0) || 0)));
  const ranges = rangesOf(project, codepoints);
  for (const word of ranges.blocks) w.uint32(word);
  w.tag(vendorTag(project));
  w.uint16(selection);
  w.uint16(first).uint16(last);
  const typo = m.lines?.typo;
  w.int16(typo?.ascender ?? m.ascender).int16(typo?.descender ?? m.descender).int16(typo?.lineGap ?? (m.lineGap || 0)); // typographic line metrics
  const win = m.lines?.win;
  // Windows cuts off what is higher. Where the font has let that happen it goes on, or its lines would move
  w.uint16(Math.max(0, win?.ascent ?? Math.round(m.ascender), yMax > (win?.top ?? 0) ? yMax : 0)); // usWinAscent
  w.uint16(Math.max(0, win?.descent ?? Math.abs(Math.round(m.descender)), -yMin > (win?.bottom ?? 0) ? -yMin : 0)); // usWinDescent
  for (const word of ranges.codePages) w.uint32(word);
  w.int16(m.xHeight || 0).int16(m.capHeight || 0);
  w.uint16(0); // usDefaultChar
  w.uint16(0x0020); // usBreakChar
  w.uint16(maxContext);
  return w.toUint8Array();
}

/** The project's four-letter vendor ID. */
export function vendorTag(project: FontProject): string {
  return (project.vendorID || "DUCT").slice(0, 4).padEnd(4, " ");
}
