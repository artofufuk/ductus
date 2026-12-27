import { moveGradient } from "@ductus/compiler";
import type { BoundingBox } from "@ductus/font-engine";
import type { GlyphContour } from "@ductus/shared";
import type { GlyphRoom } from "./illustrator";

const NARROW_CHARS = new Set(
  "iIljıİ!|.,:;'`·˙¸¨¡¦´"
);
const NARROW_MEDIUM_CHARS = new Set(
  "frtJ1()[]{}/\\-–\"«»‹›"
);
const WIDE_CHARS = new Set(
  "mwMWŒÆœæ%@&—…ЖШЩЮЫжшщюыΩΨΜωψ"
);
const ARABIC_NARROW = new Set("اأإآلرزذدوؤء");
const ARABIC_WIDE = new Set("سشصضطظ");
const HEBREW_NARROW = new Set("יוןז");

/**
 * Script- and proportion-aware default advance width in font units (UPM),
 * giving glyphs natural vertical-rectangle artboards instead of oversized squares.
 */
export function defaultAdvanceForGlyph(
  char: string | undefined,
  unicode: number | null | undefined,
  unitsPerEm = 1000
): number {
  const scale = unitsPerEm / 1000;
  const s = (v: number) => Math.round(v * scale);

  if (char === " " || unicode === 0x0020) return s(260);

  if (unicode !== null && unicode !== undefined) {
    // CJK, Hangul, Kana, full-width forms: em-square
    if (
      (unicode >= 0x3000 && unicode <= 0x9fff) ||
      (unicode >= 0xac00 && unicode <= 0xd7af) ||
      (unicode >= 0xf900 && unicode <= 0xfaff) ||
      (unicode >= 0xff00 && unicode <= 0xff60)
    ) {
      return s(1000);
    }
    // Arabic & Persian
    if (
      (unicode >= 0x0600 && unicode <= 0x06ff) ||
      (unicode >= 0x0750 && unicode <= 0x077f) ||
      (unicode >= 0xfb50 && unicode <= 0xfdff) ||
      (unicode >= 0xfe70 && unicode <= 0xfeff)
    ) {
      if (char && ARABIC_NARROW.has(char)) return s(360);
      if (char && ARABIC_WIDE.has(char)) return s(780);
      return s(560);
    }
    // Hebrew
    if (unicode >= 0x0590 && unicode <= 0x05ff) {
      if (char && HEBREW_NARROW.has(char)) return s(320);
      return s(580);
    }
    // Devanagari & South Asian scripts
    if (unicode >= 0x0900 && unicode <= 0x0dff) {
      return s(720);
    }
    // Combining marks: compact width
    if (unicode >= 0x0300 && unicode <= 0x036f) {
      return s(340);
    }
    // Greek
    if (unicode >= 0x0370 && unicode <= 0x03ff) {
      if (char === "ι" || char === "Ι" || char === "ί" || char === "Ί") return s(320);
      if (char && WIDE_CHARS.has(char)) return s(800);
      return s(620);
    }
    // Cyrillic
    if (unicode >= 0x0400 && unicode <= 0x04ff) {
      if (char && WIDE_CHARS.has(char)) return s(840);
      return unicode <= 0x042f ? s(680) : s(580);
    }
  }

  if (char) {
    if (NARROW_CHARS.has(char)) return s(300);
    if (NARROW_MEDIUM_CHARS.has(char)) return s(440);
    if (WIDE_CHARS.has(char)) return s(860);
    if (char >= "0" && char <= "9") return s(600);
    if (char === char.toUpperCase() && char !== char.toLowerCase()) return s(660);
  }

  return s(560);
}

const ROUND_CHARS = new Set("OCGQocgeöçğüÖÇĞÜ0689");
const DIAGONAL_CHARS = new Set("AVWXYvwxyAT7");

/**
 * Standard typographic LSB/RSB defaults (in UPM) before contours are drawn,
 * following international font spacing conventions (flat > round > diagonal).
 */
export function defaultSidebearingsForGlyph(
  char: string | undefined,
  unicode: number | null | undefined,
  unitsPerEm = 1000
): { lsb: number; rsb: number } {
  const scale = unitsPerEm / 1000;
  const s = (v: number) => Math.round(v * scale);

  if (char === " " || unicode === 0x0020) return { lsb: 0, rsb: 0 };
  if (
    unicode !== null &&
    unicode !== undefined &&
    ((unicode >= 0x3000 && unicode <= 0x9fff) || (unicode >= 0xac00 && unicode <= 0xd7af))
  ) {
    return { lsb: s(50), rsb: s(50) };
  }
  if (char) {
    if (NARROW_CHARS.has(char)) return { lsb: s(40), rsb: s(40) };
    if (DIAGONAL_CHARS.has(char)) return { lsb: s(25), rsb: s(25) };
    if (ROUND_CHARS.has(char)) return { lsb: s(45), rsb: s(45) };
  }
  return { lsb: s(65), rsb: s(65) };
}

export function getContoursHorizontalBounds(
  contours: GlyphContour[]
): { minX: number; maxX: number } | null {
  let minX = Infinity;
  let maxX = -Infinity;
  for (const c of contours) {
    for (const n of c.nodes) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.inX < minX) minX = n.inX;
      if (n.inX > maxX) maxX = n.inX;
      if (n.outX < minX) minX = n.outX;
      if (n.outX > maxX) maxX = n.outX;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
  return { minX, maxX };
}

export function shiftContoursX(contours: GlyphContour[], dx: number): GlyphContour[] {
  if (dx === 0) return contours;
  return contours.map((c) => ({
    ...c,
    ...(c.gradient && { gradient: moveGradient(c.gradient, (x, y) => [x + dx, y]) }),
    nodes: c.nodes.map((n) => ({
      ...n,
      x: n.x + dx,
      inX: n.inX + dx,
      outX: n.outX + dx
    }))
  }));
}

/** How far a letter goes from its origin and the baseline. */
export function roomOf(box: BoundingBox | null | undefined): GlyphRoom {
  const { xMin, xMax, yMin, yMax } = box ?? { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
  return { above: yMax, below: -yMin, left: xMin, right: xMax, top: yMax, bottom: -yMin };
}
