/** Bounding boxes and the checks that every outline format needs. */
import type { GlyphContour } from "@ductus/shared";

export interface BBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

export function mergeBBox(a: BBox | null, b: BBox | null): BBox | null {
  if (!a || !b) return a ?? b;
  return {
    xMin: Math.min(a.xMin, b.xMin),
    yMin: Math.min(a.yMin, b.yMin),
    xMax: Math.max(a.xMax, b.xMax),
    yMax: Math.max(a.yMax, b.yMax),
  };
}

/** Null when there is no point. */
export function pointsBBox(points: Iterable<{ x: number; y: number }>): BBox | null {
  const box: BBox = { xMin: Infinity, yMin: Infinity, xMax: -Infinity, yMax: -Infinity };
  for (const { x, y } of points) {
    if (x < box.xMin) box.xMin = x;
    if (y < box.yMin) box.yMin = y;
    if (x > box.xMax) box.xMax = x;
    if (y > box.yMax) box.yMax = y;
  }
  return box.xMin <= box.xMax ? box : null;
}

/** Coordinates beyond this magnitude are rejected as invalid input (DT_MAX_COORDINATE in the native core). */
const MAX_COORDINATE = 1e7;

/** Whether every value of every node is finite and within MAX_COORDINATE. */
export function hasValidCoordinates(contour: GlyphContour): boolean {
  const valid = (v: number) => Math.abs(v) <= MAX_COORDINATE; // false for NaN
  return contour.nodes.every(
    (n) => valid(n.x) && valid(n.y) && valid(n.inX) && valid(n.inY) && valid(n.outX) && valid(n.outY) && valid(n.degree)
  );
}

/** Problems an outline encoder reports, as bits; the native core uses the same values. */
export const OUTLINE_STATUS = {
  /** Contours with NaN, infinite or huge coordinates were left out. */
  BadContourDropped: 1,
  /** A coordinate or delta was clamped to 16 bits. */
  Int16Overflow: 2,
  /** The glyph has more points or contours than TrueType allows and was left empty. */
  LimitExceeded: 4,
} as const;

/** TrueType limits for one simple glyph (endPtsOfContours is uint16, numberOfContours int16). */
export const MAX_GLYPH_POINTS = 65535;
export const MAX_GLYPH_CONTOURS = 32767;

export function warnOutlineStatus(glyph: string, status: number, firstBadContour: number, warnings: string[]): void {
  if (status & OUTLINE_STATUS.BadContourDropped) {
    warnings.push(`Glyph '${glyph}': skipped contours with NaN, infinite or out-of-range coordinates (first: #${firstBadContour})`);
  }
  if (status & OUTLINE_STATUS.LimitExceeded) {
    warnings.push(`Glyph '${glyph}' exceeds the TrueType limit of ${MAX_GLYPH_POINTS} points or ${MAX_GLYPH_CONTOURS} contours and was left empty`);
  }
  if (status & OUTLINE_STATUS.Int16Overflow) {
    warnings.push(`Glyph '${glyph}' has coordinates outside the TrueType 16-bit range (-32768..32767); its outline is distorted`);
  }
}
