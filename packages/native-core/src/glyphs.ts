/** Encoding outlines for the glyf and CFF tables, and their variations. */
import type { GlyphContour } from "@ductus/shared";
import { withCore } from "./loader.js";
import { Block, checked, F64, I32, queryContours, writeOutline } from "./memory.js";

export const GLYPH_BAD_CONTOUR_DROPPED = 1;
export const GLYPH_INT16_OVERFLOW = 2;
export const GLYPH_LIMIT_EXCEEDED = 4;

interface GlyphResult {
  bytes: Uint8Array;
  /** Integer bounds, or null when the glyph is empty. */
  bbox: { xMin: number; yMin: number; xMax: number; yMax: number } | null;
  contourCount: number;
  pointCount: number;
  /** Bit set of GLYPH_* flags. */
  status: number;
  /** Index of the first contour skipped for invalid coordinates, or -1. */
  firstBadContour: number;
}

/** `bytes` is the encoded `glyf` record (padded to 4 bytes); empty for an empty glyph. */
export type SimpleGlyphResult = GlyphResult;
/** `bytes` is the Type 2 charstring, ending with endchar. The bounds are those of the curves, rounded outwards. */
export type CharstringResult = GlyphResult;

/** int32 fields of dt_glyph_info. */
const INFO_FIELDS = 8;

function readGlyph(block: Block<"out" | "info">, length: number): GlyphResult {
  const info = block.int32("info", INFO_FIELDS);
  return {
    bytes: block.bytes("out", length).slice(),
    bbox: info[5] > 0 ? { xMin: info[0], yMin: info[1], xMax: info[2], yMax: info[3] } : null,
    pointCount: info[4],
    contourCount: info[5],
    status: info[6],
    firstBadContour: info[7],
  };
}

/**
 * Converts contours (PostScript direction, cubic/quadratic/line) into a
 * TrueType simple-glyph record. Same output as the compiler's TypeScript path.
 */
export function buildSimpleGlyph(contours: GlyphContour[], tolerance: number): SimpleGlyphResult | null {
  return withCore((core) => {
    const scratch = queryContours(core, contours, (at) => core.dt_glyph_scratch_capacity(at, contours.length));
    if (scratch === null) return null;
    // Every TrueType point uses one flag slot plus a (x, y, on) triple, and a
    // TrueType glyph holds at most 65535 points.
    const maxPoints = Math.min(65535, Math.floor(scratch / 4) + 1);
    const capacity = checked(core.dt_glyph_byte_capacity(maxPoints, contours.length));
    if (capacity === null) return null;
    const { block, outline } = writeOutline(core, contours, { scratch: scratch * I32, out: capacity, info: INFO_FIELDS * I32 });
    const { at } = block;
    const length = checked(core.dt_build_simple_glyph(...outline, tolerance, at.out, capacity, at.scratch, scratch, at.info));
    return length === null ? null : readGlyph(block, length);
  });
}

/**
 * Encodes contours as a CFF Type 2 charstring with the given advance width
 * (relative to nominalWidthX = defaultWidthX = 0). Same output as the
 * compiler's TypeScript path.
 */
export function buildCharstring(contours: GlyphContour[], width: number): CharstringResult | null {
  return withCore((core) => {
    const capacity = queryContours(core, contours, (at) => core.dt_charstring_capacity(at, contours.length));
    if (capacity === null) return null;
    const { block, outline } = writeOutline(core, contours, { out: capacity, info: INFO_FIELDS * I32 });
    const length = checked(core.dt_build_charstring(...outline, width | 0, block.at.out, capacity, block.at.info));
    return length === null ? null : readGlyph(block, length);
  });
}

/**
 * IUP optimization of one gvar tuple (fontTools iup_delta_optimize for
 * integer coordinates and deltas): 1 for every point whose delta must be
 * stored. `coords` and `deltas` are interleaved x, y with the four phantom
 * points last; `endPts` ends each contour before them. Same result as the
 * compiler's TypeScript reference.
 */
export function iupOptimize(
  coords: ArrayLike<number>,
  deltas: ArrayLike<number>,
  endPts: ArrayLike<number>,
  tolerance: number
): Uint8Array | null {
  if (coords.length !== deltas.length || coords.length % 2 !== 0 || !(tolerance >= 0)) return null;
  const points = coords.length / 2;
  if (points < 4 || points > 65539 || endPts.length > points - 4) return null;
  return withCore((core) => {
    const scratch = checked(core.dt_iup_scratch_capacity(points));
    if (scratch === null) return null;
    const block = new Block(core, {
      coords: coords.length * F64,
      deltas: coords.length * F64,
      ends: endPts.length * I32,
      keep: points,
      scratch: scratch * I32,
    });
    block.float64("coords", coords.length).set(coords);
    block.float64("deltas", coords.length).set(deltas);
    block.int32("ends", endPts.length).set(endPts);
    const { at } = block;
    const code = core.dt_iup_optimize(at.coords, at.deltas, points, at.ends, endPts.length, tolerance, at.keep, at.scratch, scratch);
    return checked(code) === null ? null : block.bytes("keep", points).slice();
  });
}
