/** Simple glyf records: contours as TrueType quadratics. */
import type { GlyphContour } from "@ductus/shared";
import { buildSimpleGlyph as buildSimpleGlyphNative } from "@ductus/native-core";
import { BinaryWriter, fitsInt16 } from "../binary.js";
import {
  hasValidCoordinates,
  MAX_GLYPH_CONTOURS,
  MAX_GLYPH_POINTS,
  OUTLINE_STATUS,
  pointsBBox,
  warnOutlineStatus,
  type BBox,
} from "./outline.js";
import { contourToTrueTypePoints, type TTPoint } from "./quadratic.js";

export interface SimpleGlyph {
  bytes: Uint8Array;
  bbox: BBox;
  pointCount: number;
  contourCount: number;
  instructionLength?: number;
}

/** Makes the program of a glyph from its points. */
export type Instruct = (rings: readonly TTPoint[][]) => Uint8Array | null;

interface SimpleGlyphBuild {
  /** Null when no contour has an area to draw. */
  glyph: SimpleGlyph | null;
  /** OUTLINE_STATUS bits. */
  status: number;
  firstBadContour: number;
}

const ON_CURVE_POINT = 0x01;
const REPEAT_FLAG = 0x08;
/** Flag bits of the x and y deltas: stored in one byte; zero when not short, positive when short. */
const X_FLAGS = { short: 0x02, sameOrPositive: 0x10 };
const Y_FLAGS = { short: 0x04, sameOrPositive: 0x20 };

/** The deltas of one axis as they are stored, with their flags. */
class DeltaWriter {
  readonly bytes: BinaryWriter;
  /** Some delta did not fit 16 bits. */
  clamped = false;
  private last = 0;

  constructor(
    private readonly flags: typeof X_FLAGS,
    pointCount: number
  ) {
    this.bytes = new BinaryWriter(pointCount * 2);
  }

  /** Writes the move to `value` and returns its flag bits. */
  moveTo(value: number): number {
    const delta = value - this.last;
    this.last = value;
    if (delta === 0) return this.flags.sameOrPositive;
    if (Math.abs(delta) <= 255) {
      this.bytes.uint8(Math.abs(delta));
      return this.flags.short | (delta > 0 ? this.flags.sameOrPositive : 0);
    }
    if (!fitsInt16(delta)) this.clamped = true;
    this.bytes.int16(delta);
    return 0;
  }
}

/** Runs of three or more equal flags take two bytes. */
function writeFlags(w: BinaryWriter, flags: number[]): void {
  for (let i = 0; i < flags.length; ) {
    let run = 1;
    while (run < 256 && flags[i + run] === flags[i]) run++;
    if (run > 2) {
      w.uint8(flags[i] | REPEAT_FLAG).uint8(run - 1);
      i += run;
    } else {
      w.uint8(flags[i]);
      i++;
    }
  }
}

function encodeRings(rings: TTPoint[][], bbox: BBox, pointCount: number, instructions: Uint8Array | null = null): { bytes: Uint8Array; clamped: boolean } {
  const w = new BinaryWriter(128);
  w.int16(rings.length).int16(bbox.xMin).int16(bbox.yMin).int16(bbox.xMax).int16(bbox.yMax);
  let end = -1;
  for (const ring of rings) w.uint16((end += ring.length));
  w.uint16(instructions?.length ?? 0);
  if (instructions) w.bytes(instructions);
  const xs = new DeltaWriter(X_FLAGS, pointCount);
  const ys = new DeltaWriter(Y_FLAGS, pointCount);
  writeFlags(w, rings.flat().map((p) => (p.onCurve ? ON_CURVE_POINT : 0) | xs.moveTo(p.x) | ys.moveTo(p.y)));
  w.bytes(xs.bytes.toUint8Array()).bytes(ys.bytes.toUint8Array()).pad4();
  return { bytes: w.toUint8Array(), clamped: xs.clamped || ys.clamped || !Object.values(bbox).every(fitsInt16) };
}

/** TypeScript reference implementation of the native dt_build_simple_glyph(). */
function buildSimpleGlyphTS(contours: GlyphContour[], tolerance: number, keepAll = false, instruct: Instruct | null = null): SimpleGlyphBuild {
  let status = 0;
  let firstBadContour = -1;
  const rings: TTPoint[][] = [];
  contours.forEach((contour, i) => {
    if (contour.closed && contour.nodes.length >= 2 && !hasValidCoordinates(contour)) {
      status |= OUTLINE_STATUS.BadContourDropped;
      if (firstBadContour < 0) firstBadContour = i;
      return;
    }
    const ring = contourToTrueTypePoints(contour, tolerance, keepAll);
    if (ring.length >= 2) rings.push(ring);
  });
  const pointCount = rings.reduce((n, ring) => n + ring.length, 0);
  if (pointCount > MAX_GLYPH_POINTS || rings.length > MAX_GLYPH_CONTOURS) {
    return { glyph: null, status: status | OUTLINE_STATUS.LimitExceeded, firstBadContour };
  }
  const bbox = pointsBBox(rings.flat());
  if (!bbox) return { glyph: null, status, firstBadContour };
  const instructions = instruct?.(rings) ?? null;
  const { bytes, clamped } = encodeRings(rings, bbox, pointCount, instructions);
  if (clamped) status |= OUTLINE_STATUS.Int16Overflow;
  return { glyph: { bytes, bbox, pointCount, contourCount: rings.length, instructionLength: instructions?.length ?? 0 }, status, firstBadContour };
}

function buildNative(contours: GlyphContour[], tolerance: number): SimpleGlyphBuild | null {
  const native = buildSimpleGlyphNative(contours, tolerance);
  if (!native) return null;
  const { bytes, bbox, pointCount, contourCount, status, firstBadContour } = native;
  return { glyph: bbox && bytes.length > 0 ? { bytes, bbox, pointCount, contourCount } : null, status, firstBadContour };
}

/**
 * Converts outline contours into a simple glyf record, through the native
 * core when it is loaded and the TypeScript reference otherwise. Both paths
 * produce the same bytes and the same warnings. Only the TypeScript one can
 * keep the points that a TrueType contour may leave out (`keepAll`).
 */
export function buildSimpleGlyph(
  name: string,
  contours: GlyphContour[],
  tolerance: number,
  warnings: string[],
  keepAll = false,
  instruct: Instruct | null = null
): SimpleGlyph | null {
  // Hints need the points where curves turn, which may be left out otherwise
  const native = keepAll || instruct ? null : buildNative(contours, tolerance);
  const { glyph, status, firstBadContour } = native ?? buildSimpleGlyphTS(contours, tolerance, keepAll || instruct !== null, instruct);
  warnOutlineStatus(name, status, firstBadContour, warnings);
  return glyph;
}
