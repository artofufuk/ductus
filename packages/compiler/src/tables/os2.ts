/** The OS/2 table, version 4. */
import type { FontProject } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import type { CompiledOutlines } from "../glyphs/extents.js";
import { unitsPerEmOf } from "./metrics.js";
import { styleFlags } from "./style.js";

const FS_SELECTION = { italic: 0x01, bold: 0x20, regular: 0x40, useTypoMetrics: 0x80 } as const;

/** ulUnicodeRange bits of the blocks these fonts usually cover. */
const UNICODE_RANGES: readonly { bit: number; from: number; to: number }[] = [
  { bit: 0, from: 0x0000, to: 0x007f }, // Basic Latin
  { bit: 1, from: 0x0080, to: 0x00ff }, // Latin-1 Supplement
  { bit: 2, from: 0x0100, to: 0x017f }, // Latin Extended-A
  { bit: 3, from: 0x0180, to: 0x024f }, // Latin Extended-B
  { bit: 6, from: 0x0300, to: 0x036f }, // Combining Diacritical Marks
  { bit: 31, from: 0x2000, to: 0x206f }, // General Punctuation
  { bit: 57, from: 0x10000, to: 0x10ffff }, // Non-Plane 0
];

const CODE_PAGE = { latin1: 1 << 0, turkish: 1 << 4 } as const;
/** ĞğİıŞş, which code page 1254 adds to 1252. */
const TURKISH_CODEPOINTS = [0x011e, 0x011f, 0x0130, 0x0131, 0x015e, 0x015f];

/** The four ulUnicodeRange words. */
function unicodeRanges(codepoints: Iterable<number>): number[] {
  const words = [0, 0, 0, 0];
  for (const cp of codepoints) {
    const range = UNICODE_RANGES.find(({ from, to }) => cp >= from && cp <= to);
    if (range) words[range.bit >> 5] |= 1 << (range.bit & 31);
  }
  return words;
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
  const { isBold, isItalic, weightClass, widthClass } = styleFlags(project);
  const { yMin, yMax } = outlines.extents.bbox;
  const { first, last } = charRange(codepoints.keys());

  let selection: number = FS_SELECTION.useTypoMetrics;
  if (isItalic) selection |= FS_SELECTION.italic;
  if (isBold) selection |= FS_SELECTION.bold;
  if (!isBold && !isItalic) selection |= FS_SELECTION.regular;

  const w = new BinaryWriter(96);
  w.uint16(4); // version
  w.int16(averageAdvance(outlines, em(0.5))); // xAvgCharWidth
  w.uint16(weightClass);
  w.uint16(widthClass);
  w.uint16(project.embedding ?? 0); // fsType
  w.int16(em(0.65)).int16(em(0.6)).int16(0).int16(em(0.075)); // subscript size and offset
  w.int16(em(0.65)).int16(em(0.6)).int16(0).int16(em(0.35)); // superscript size and offset
  w.int16(em(0.05)); // yStrikeoutSize
  w.int16((m.xHeight || upm * 0.5) * 0.5); // yStrikeoutPosition
  w.int16(0); // sFamilyClass
  for (let i = 0; i < 10; i++) w.uint8(Math.max(0, Math.min(255, Math.round(project.panose?.[i] ?? 0) || 0)));
  for (const word of unicodeRanges(codepoints.keys())) w.uint32(word);
  w.tag(vendorTag(project));
  w.uint16(selection);
  w.uint16(first).uint16(last);
  w.int16(m.ascender).int16(m.descender).int16(m.lineGap || 0); // typographic line metrics
  w.uint16(Math.max(0, Math.round(m.ascender), yMax)); // usWinAscent
  w.uint16(Math.max(0, Math.abs(Math.round(m.descender)), -yMin)); // usWinDescent
  w.uint32(CODE_PAGE.latin1 | (TURKISH_CODEPOINTS.some((cp) => codepoints.has(cp)) ? CODE_PAGE.turkish : 0)).uint32(0);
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
