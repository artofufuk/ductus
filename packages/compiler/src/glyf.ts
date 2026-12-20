import type {
  FontProject,
  GlyphComponent,
  GlyphContour,
  GlyphData,
  GlyphNode,
} from "@ductus/shared";
import { buildSimpleGlyph as buildSimpleGlyphNative } from "@ductus/native-core";
import { BinaryWriter } from "./binary.js";
import { contourToTrueTypePoints, type TTPoint } from "./quadratic.js";

export interface BBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

export interface CompiledGlyphInfo {
  gid: number;
  name: string;
  glyph: GlyphData;
  advanceWidth: number;
  lsb: number;
  bbox: BBox | null;
  isComposite: boolean;
  isEmpty: boolean;
  pointCount: number;
  contourCount: number;
}

export interface GlyfBuildResult {
  glyphs: CompiledGlyphInfo[];
  glyphIdMap: Map<string, number>;
  glyf: Uint8Array;
  loca: Uint8Array;
  hmtx: Uint8Array;
  globalBBox: BBox;
  maxPoints: number;
  maxContours: number;
  maxCompositePoints: number;
  maxCompositeContours: number;
  maxComponentElements: number;
  maxComponentDepth: number;
  advanceWidthMax: number;
  minLeftSideBearing: number;
  minRightSideBearing: number;
  xMaxExtent: number;
}

const ARG_1_AND_2_ARE_WORDS = 0x0001;
const ARGS_ARE_XY_VALUES = 0x0002;
const ROUND_XY_TO_GRID = 0x0004;
const WE_HAVE_A_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const WE_HAVE_AN_X_AND_Y_SCALE = 0x0040;
const WE_HAVE_A_TWO_BY_TWO = 0x0080;

const ON_CURVE_POINT = 0x01;
const X_SHORT_VECTOR = 0x02;
const Y_SHORT_VECTOR = 0x04;
const REPEAT_FLAG = 0x08;
const X_IS_SAME_OR_POSITIVE_X_SHORT_VECTOR = 0x10;
const Y_IS_SAME_OR_POSITIVE_Y_SHORT_VECTOR = 0x20;

function makeRectContour(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ccw: boolean
): GlyphContour {
  const pts: [number, number][] = ccw
    ? [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ]
    : [
        [x0, y0],
        [x0, y1],
        [x1, y1],
        [x1, y0],
      ];
  const nodes: GlyphNode[] = pts.map(([x, y]) => ({
    x,
    y,
    inX: x,
    inY: y,
    outX: x,
    outY: y,
    degree: 1,
  }));
  return { closed: true, nodes };
}

function synthesizeNotdef(project: FontProject): GlyphData {
  const upm = project.metrics.unitsPerEm || 1000;
  const adv = Math.round(upm * 0.5);
  const top = Math.round(project.metrics.capHeight || project.metrics.ascender * 0.85 || upm * 0.7);
  const margin = Math.max(10, Math.round(upm * 0.05));
  const stroke = Math.max(10, Math.round(upm * 0.05));

  const x0 = margin;
  const y0 = 0;
  const x1 = Math.max(x0 + stroke * 3, adv - margin);
  const y1 = Math.max(y0 + stroke * 3, top);

  const contours: GlyphContour[] = [
    // Outer contour: PostScript CCW
    makeRectContour(x0, y0, x1, y1, true),
    // Inner hollow contour: PostScript CW
    makeRectContour(x0 + stroke, y0 + stroke, x1 - stroke, y1 - stroke, false),
  ];

  return {
    name: ".notdef",
    unicode: null,
    status: "approved",
    advanceWidth: adv,
    contours,
    anchors: [],
    components: [],
  };
}

function synthesizeSpace(project: FontProject): GlyphData {
  const upm = project.metrics.unitsPerEm || 1000;
  return {
    name: "space",
    unicode: 0x0020,
    status: "approved",
    advanceWidth: Math.round(upm / 4),
    contours: [],
    anchors: [],
    components: [],
  };
}

/**
 * Determine export glyph order:
 * 0: .notdef (synthesized if missing or export === false)
 * 1: space (synthesized if missing or export === false)
 * 2+: project.glyphOrder if set, else insertion order of project.glyphs
 * Glyphs with export === false are skipped.
 */
export function resolveOrderedGlyphs(project: FontProject): GlyphData[] {
  const ordered: GlyphData[] = [];
  const seen = new Set<string>();

  const notdefSrc = project.glyphs[".notdef"];
  if (notdefSrc && notdefSrc.export !== false) {
    ordered.push(notdefSrc);
  } else {
    ordered.push(synthesizeNotdef(project));
  }
  seen.add(".notdef");

  const spaceSrc = project.glyphs["space"];
  if (spaceSrc && spaceSrc.export !== false) {
    ordered.push(spaceSrc);
  } else {
    ordered.push(synthesizeSpace(project));
  }
  seen.add("space");

  const addIfEligible = (name: string): void => {
    if (seen.has(name)) return;
    const g = project.glyphs[name];
    if (!g || g.export === false) return;
    seen.add(name);
    ordered.push(g);
  };

  if (project.glyphOrder && project.glyphOrder.length > 0) {
    for (const name of project.glyphOrder) {
      addIfEligible(name);
    }
  }

  for (const name of Object.keys(project.glyphs)) {
    addIfEligible(name);
  }

  return ordered;
}

interface Affine {
  xx: number;
  xy: number; // scale01
  yx: number; // scale10
  yy: number;
  dx: number;
  dy: number;
}

function componentAffine(c: GlyphComponent): Affine {
  return {
    xx: c.xScale ?? 1,
    xy: c.xyScale ?? 0,
    yx: c.yxScale ?? 0,
    yy: c.yScale ?? 1,
    dx: c.xOffset ?? 0,
    dy: c.yOffset ?? 0,
  };
}

function concatAffine(parent: Affine, child: Affine): Affine {
  // Apply child first, then parent:
  // x1 = child.xx * x + child.yx * y + child.dx
  // y1 = child.xy * x + child.yy * y + child.dy
  // x2 = parent.xx * x1 + parent.yx * y1 + parent.dx
  // y2 = parent.xy * x1 + parent.yy * y1 + parent.dy
  return {
    xx: parent.xx * child.xx + parent.yx * child.xy,
    yx: parent.xx * child.yx + parent.yx * child.yy,
    xy: parent.xy * child.xx + parent.yy * child.xy,
    yy: parent.xy * child.yx + parent.yy * child.yy,
    dx: parent.xx * child.dx + parent.yx * child.dy + parent.dx,
    dy: parent.xy * child.dx + parent.yy * child.dy + parent.dy,
  };
}

function applyAffine(m: Affine, x: number, y: number): [number, number] {
  return [m.xx * x + m.yx * y + m.dx, m.xy * x + m.yy * y + m.dy];
}

function reversePostScriptContour(contour: GlyphContour): GlyphContour {
  const n = contour.nodes.length;
  if (n < 2) return { closed: contour.closed, nodes: contour.nodes.map((nd) => ({ ...nd })) };
  const out: GlyphNode[] = [];
  for (let i = 0; i < n; i++) {
    const srcIdx = (n - i) % n;
    const prevIdx = (srcIdx - 1 + n) % n;
    const curr = contour.nodes[srcIdx];
    const prev = contour.nodes[prevIdx];
    const deg = prev.degree;
    out.push({
      x: curr.x,
      y: curr.y,
      inX: curr.outX,
      inY: curr.outY,
      outX: deg === 3 ? curr.inX : deg === 2 ? prev.outX : curr.x,
      outY: deg === 3 ? curr.inY : deg === 2 ? prev.outY : curr.y,
      degree: deg,
      smooth: curr.smooth,
    });
  }
  // Fix inX/inY for each node from incoming reversed segment
  for (let i = 0; i < n; i++) {
    const curr = out[i];
    const next = out[(i + 1) % n];
    if (curr.degree === 1) {
      curr.outX = curr.x;
      curr.outY = curr.y;
      next.inX = next.x;
      next.inY = next.y;
    } else if (curr.degree === 2) {
      next.inX = curr.outX;
      next.inY = curr.outY;
    }
  }
  return { closed: contour.closed, nodes: out };
}

function transformContour(contour: GlyphContour, m: Affine): GlyphContour {
  const nodes: GlyphNode[] = contour.nodes.map((nd) => {
    const [x, y] = applyAffine(m, nd.x, nd.y);
    const [inX, inY] = applyAffine(m, nd.inX, nd.inY);
    const [outX, outY] = applyAffine(m, nd.outX, nd.outY);
    return {
      x,
      y,
      inX,
      inY,
      outX,
      outY,
      degree: nd.degree,
      smooth: nd.smooth,
    };
  });
  const transformed: GlyphContour = { closed: contour.closed, nodes };
  const det = m.xx * m.yy - m.xy * m.yx;
  return det < 0 ? reversePostScriptContour(transformed) : transformed;
}

/**
 * All contours of a glyph with its components decomposed (recursively, with
 * their transforms applied and winding kept), for outline formats without
 * component references such as CFF.
 */
export function decomposedGlyphContours(
  glyph: GlyphData,
  glyphByName: Map<string, GlyphData>,
  warnings: string[]
): GlyphContour[] {
  const identity: Affine = { xx: 1, xy: 0, yx: 0, yy: 1, dx: 0, dy: 0 };
  return decomposeContoursRecursive(glyph, glyphByName, identity, new Set<string>([glyph.name]), warnings);
}

function decomposeContoursRecursive(
  glyph: GlyphData,
  glyphByName: Map<string, GlyphData>,
  transform: Affine,
  visiting: Set<string>,
  warnings: string[]
): GlyphContour[] {
  const result: GlyphContour[] = [];

  for (const c of glyph.contours) {
    result.push(transformContour(c, transform));
  }

  for (const comp of glyph.components) {
    if (visiting.has(comp.baseGlyph)) {
      warnings.push(`Circular component reference detected: ${glyph.name} -> ${comp.baseGlyph}`);
      continue;
    }
    const base = glyphByName.get(comp.baseGlyph);
    if (!base) {
      warnings.push(`Missing component base glyph '${comp.baseGlyph}' in '${glyph.name}'`);
      continue;
    }
    visiting.add(comp.baseGlyph);
    const childM = concatAffine(transform, componentAffine(comp));
    const childContours = decomposeContoursRecursive(base, glyphByName, childM, visiting, warnings);
    for (const cc of childContours) {
      result.push(cc);
    }
    visiting.delete(comp.baseGlyph);
  }

  return result;
}

function pointsBBox(rings: TTPoint[][]): BBox | null {
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  let hasAny = false;

  for (const ring of rings) {
    for (const pt of ring) {
      hasAny = true;
      if (pt.x < xMin) xMin = pt.x;
      if (pt.y < yMin) yMin = pt.y;
      if (pt.x > xMax) xMax = pt.x;
      if (pt.y > yMax) yMax = pt.y;
    }
  }

  if (!hasAny) return null;
  return { xMin, yMin, xMax, yMax };
}

function mergeBBox(a: BBox | null, b: BBox | null): BBox | null {
  if (!a) return b;
  if (!b) return a;
  return {
    xMin: Math.min(a.xMin, b.xMin),
    yMin: Math.min(a.yMin, b.yMin),
    xMax: Math.max(a.xMax, b.xMax),
    yMax: Math.max(a.yMax, b.yMax),
  };
}

function transformBBox(box: BBox, m: Affine): BBox {
  const corners: [number, number][] = [
    applyAffine(m, box.xMin, box.yMin),
    applyAffine(m, box.xMax, box.yMin),
    applyAffine(m, box.xMin, box.yMax),
    applyAffine(m, box.xMax, box.yMax),
  ];
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  for (const [x, y] of corners) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (rx < xMin) xMin = rx;
    if (ry < yMin) yMin = ry;
    if (rx > xMax) xMax = rx;
    if (ry > yMax) yMax = ry;
  }
  return { xMin, yMin, xMax, yMax };
}

const INT16_MIN = -32768;
const INT16_MAX = 32767;

function fitsInt16(v: number): boolean {
  return v >= INT16_MIN && v <= INT16_MAX;
}

/** TrueType limits for one simple glyph (endPtsOfContours is uint16, numberOfContours int16). */
const MAX_GLYPH_POINTS = 65535;
const MAX_GLYPH_CONTOURS = 32767;

/** Coordinates beyond this magnitude are rejected as invalid input (DT_MAX_COORDINATE). */
const MAX_COORDINATE = 1e7;

function validCoordinate(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) <= MAX_COORDINATE;
}

/** True when every value of every node is finite and within MAX_COORDINATE. */
function contourHasValidCoordinates(contour: GlyphContour): boolean {
  for (const n of contour.nodes) {
    if (
      !validCoordinate(n.x) ||
      !validCoordinate(n.y) ||
      !validCoordinate(n.inX) ||
      !validCoordinate(n.inY) ||
      !validCoordinate(n.outX) ||
      !validCoordinate(n.outY) ||
      !validCoordinate(n.degree)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Encodes a simple glyph record. `exact` is false when a bounding-box value
 * or a coordinate delta had to be clamped to int16, which distorts the outline.
 */
function encodeSimpleGlyph(rings: TTPoint[][], bbox: BBox): { bytes: Uint8Array; exact: boolean } {
  let exact =
    fitsInt16(bbox.xMin) && fitsInt16(bbox.yMin) && fitsInt16(bbox.xMax) && fitsInt16(bbox.yMax);
  const w = new BinaryWriter(128);
  w.int16(rings.length);
  w.int16(bbox.xMin);
  w.int16(bbox.yMin);
  w.int16(bbox.xMax);
  w.int16(bbox.yMax);

  let totalPts = 0;
  for (const ring of rings) {
    totalPts += ring.length;
    w.uint16(totalPts - 1);
  }

  // instructionLength = 0
  w.uint16(0);

  const flags: number[] = [];
  const xBytes = new BinaryWriter(totalPts * 2);
  const yBytes = new BinaryWriter(totalPts * 2);

  let prevX = 0;
  let prevY = 0;

  for (const ring of rings) {
    for (const pt of ring) {
      let flag = pt.onCurve ? ON_CURVE_POINT : 0;
      const dx = pt.x - prevX;
      const dy = pt.y - prevY;
      prevX = pt.x;
      prevY = pt.y;

      if (dx === 0) {
        flag |= X_IS_SAME_OR_POSITIVE_X_SHORT_VECTOR;
      } else if (dx >= -255 && dx <= 255) {
        flag |= X_SHORT_VECTOR;
        if (dx > 0) {
          flag |= X_IS_SAME_OR_POSITIVE_X_SHORT_VECTOR;
          xBytes.uint8(dx);
        } else {
          xBytes.uint8(-dx);
        }
      } else {
        if (!fitsInt16(dx)) exact = false;
        xBytes.int16(dx);
      }

      if (dy === 0) {
        flag |= Y_IS_SAME_OR_POSITIVE_Y_SHORT_VECTOR;
      } else if (dy >= -255 && dy <= 255) {
        flag |= Y_SHORT_VECTOR;
        if (dy > 0) {
          flag |= Y_IS_SAME_OR_POSITIVE_Y_SHORT_VECTOR;
          yBytes.uint8(dy);
        } else {
          yBytes.uint8(-dy);
        }
      } else {
        if (!fitsInt16(dy)) exact = false;
        yBytes.int16(dy);
      }

      flags.push(flag);
    }
  }

  // Run-length encode flags
  let i = 0;
  while (i < flags.length) {
    const f = flags[i];
    let run = 1;
    while (i + run < flags.length && flags[i + run] === f && run < 256) {
      run++;
    }
    if (run > 2) {
      w.uint8(f | REPEAT_FLAG);
      w.uint8(run - 1);
      i += run;
    } else {
      w.uint8(f);
      i += 1;
    }
  }

  w.bytes(xBytes.toUint8Array());
  w.bytes(yBytes.toUint8Array());
  w.pad4();
  return { bytes: w.toUint8Array(), exact };
}

interface SimpleGlyphRecord {
  /** Encoded glyf record, or null for an empty glyph. */
  encoded: Uint8Array | null;
  bbox: BBox | null;
  pointCount: number;
  contourCount: number;
}

const BAD_CONTOUR_DROPPED = 1;
const INT16_OVERFLOW = 2;
const LIMIT_EXCEEDED = 4;

export function reportGlyphStatus(
  glyphName: string,
  status: number,
  firstBadContour: number,
  warnings: string[]
): void {
  if (status & BAD_CONTOUR_DROPPED) {
    warnings.push(
      `Glyph '${glyphName}': skipped contours with NaN, infinite or out-of-range coordinates (first: #${firstBadContour})`
    );
  }
  if (status & LIMIT_EXCEEDED) {
    warnings.push(
      `Glyph '${glyphName}' exceeds the TrueType limit of ${MAX_GLYPH_POINTS} points or ${MAX_GLYPH_CONTOURS} contours and was left empty`
    );
  }
  if (status & INT16_OVERFLOW) {
    warnings.push(
      `Glyph '${glyphName}' has coordinates outside the TrueType 16-bit range (${INT16_MIN}..${INT16_MAX}); its outline is distorted`
    );
  }
}

/** TypeScript reference implementation of the native dt_build_simple_glyph(). */
function buildSimpleGlyphTS(
  contours: GlyphContour[],
  tolerance: number
): SimpleGlyphRecord & { status: number; firstBadContour: number } {
  let status = 0;
  let firstBadContour = -1;
  const rings: TTPoint[][] = [];
  for (let ci = 0; ci < contours.length; ci++) {
    const c = contours[ci];
    if (c.closed && c.nodes.length >= 2 && !contourHasValidCoordinates(c)) {
      status |= BAD_CONTOUR_DROPPED;
      if (firstBadContour < 0) firstBadContour = ci;
      continue;
    }
    const ring = contourToTrueTypePoints(c, tolerance);
    if (ring.length >= 2) rings.push(ring);
  }
  let pointCount = 0;
  for (const r of rings) pointCount += r.length;
  const empty = { encoded: null, bbox: null, pointCount: 0, contourCount: 0, firstBadContour };
  if (rings.length === 0) return { ...empty, status };
  if (pointCount > MAX_GLYPH_POINTS || rings.length > MAX_GLYPH_CONTOURS) {
    return { ...empty, status: status | LIMIT_EXCEEDED };
  }
  const bbox = pointsBBox(rings) as BBox;
  const { bytes, exact } = encodeSimpleGlyph(rings, bbox);
  if (!exact) status |= INT16_OVERFLOW;
  return { encoded: bytes, bbox, pointCount, contourCount: rings.length, status, firstBadContour };
}

/**
 * Converts outline contours into an encoded simple-glyph record, through the
 * native core when it is loaded and the TypeScript reference otherwise. Both
 * paths produce the same bytes and the same warnings.
 */
function buildSimpleGlyphRecord(
  glyphName: string,
  contours: GlyphContour[],
  tolerance: number,
  warnings: string[]
): SimpleGlyphRecord {
  const native = buildSimpleGlyphNative(contours, tolerance);
  const result = native
    ? {
        encoded: native.bytes.length > 0 ? native.bytes : null,
        bbox: native.bytes.length > 0 ? native.bbox : null,
        pointCount: native.bytes.length > 0 ? native.pointCount : 0,
        contourCount: native.bytes.length > 0 ? native.contourCount : 0,
        status: native.status,
        firstBadContour: native.firstBadContour,
      }
    : buildSimpleGlyphTS(contours, tolerance);
  reportGlyphStatus(glyphName, result.status, result.firstBadContour, warnings);
  return result;
}

function encodeCompositeGlyph(
  components: { comp: GlyphComponent; gid: number }[],
  bbox: BBox
): Uint8Array {
  const w = new BinaryWriter(64);
  w.int16(-1); // composite
  w.int16(bbox.xMin);
  w.int16(bbox.yMin);
  w.int16(bbox.xMax);
  w.int16(bbox.yMax);

  for (let i = 0; i < components.length; i++) {
    const { comp, gid } = components[i];
    const xScale = comp.xScale ?? 1;
    const yScale = comp.yScale ?? 1;
    const xyScale = comp.xyScale ?? 0;
    const yxScale = comp.yxScale ?? 0;

    let flags = ARG_1_AND_2_ARE_WORDS | ARGS_ARE_XY_VALUES | ROUND_XY_TO_GRID;
    if (i < components.length - 1) {
      flags |= MORE_COMPONENTS;
    }

    const hasTwoByTwo = Math.abs(xyScale) > 1e-6 || Math.abs(yxScale) > 1e-6;
    const hasXYScale = !hasTwoByTwo && Math.abs(xScale - yScale) > 1e-6;
    const hasUniformScale =
      !hasTwoByTwo && !hasXYScale && Math.abs(xScale - 1) > 1e-6;

    if (hasTwoByTwo) {
      flags |= WE_HAVE_A_TWO_BY_TWO;
    } else if (hasXYScale) {
      flags |= WE_HAVE_AN_X_AND_Y_SCALE;
    } else if (hasUniformScale) {
      flags |= WE_HAVE_A_SCALE;
    }

    w.uint16(flags);
    w.uint16(gid);
    w.int16(Math.round(comp.xOffset ?? 0));
    w.int16(Math.round(comp.yOffset ?? 0));

    if (hasTwoByTwo) {
      w.f2dot14(xScale);
      w.f2dot14(xyScale);
      w.f2dot14(yxScale);
      w.f2dot14(yScale);
    } else if (hasXYScale) {
      w.f2dot14(xScale);
      w.f2dot14(yScale);
    } else if (hasUniformScale) {
      w.f2dot14(xScale);
    }
  }

  w.pad4();
  return w.toUint8Array();
}

export function buildGlyfLocaHmtx(
  project: FontProject,
  quadraticTolerance: number,
  warnings: string[]
): GlyfBuildResult {
  const ordered = resolveOrderedGlyphs(project);
  const glyphIdMap = new Map<string, number>();
  const glyphByName = new Map<string, GlyphData>();

  for (let i = 0; i < ordered.length; i++) {
    glyphIdMap.set(ordered[i].name, i);
    glyphByName.set(ordered[i].name, ordered[i]);
  }
  // Also allow decomposing components from non-exported helper glyphs if needed
  for (const [name, g] of Object.entries(project.glyphs)) {
    if (!glyphByName.has(name)) {
      glyphByName.set(name, g);
    }
  }

  interface PreparedGlyph {
    gid: number;
    glyph: GlyphData;
    isComposite: boolean;
    encoded: Uint8Array | null;
    validComponents: { comp: GlyphComponent; gid: number }[];
    bbox: BBox | null;
    pointCount: number;
    contourCount: number;
  }

  const identity: Affine = { xx: 1, xy: 0, yx: 0, yy: 1, dx: 0, dy: 0 };
  const prepared: PreparedGlyph[] = [];

  // Pass 1: prepare simple glyphs (and decompose mixed glyphs) and validate composite components
  for (let gid = 0; gid < ordered.length; gid++) {
    const g = ordered[gid];
    const hasContours = g.contours.length > 0;
    const hasComponents = g.components.length > 0;

    if (hasComponents && !hasContours) {
      const validComponents: { comp: GlyphComponent; gid: number }[] = [];
      for (const comp of g.components) {
        const baseGid = glyphIdMap.get(comp.baseGlyph);
        if (baseGid === undefined) {
          warnings.push(
            `Composite glyph '${g.name}' references missing or non-exported glyph '${comp.baseGlyph}'`
          );
          continue;
        }
        validComponents.push({ comp, gid: baseGid });
      }
      prepared.push({
        gid,
        glyph: g,
        isComposite: validComponents.length > 0,
        encoded: null,
        validComponents,
        bbox: null,
        pointCount: 0,
        contourCount: 0,
      });
    } else if (hasContours && hasComponents) {
      // Mixed glyph: recursively decompose components and emit as simple glyph
      const visiting = new Set<string>([g.name]);
      const allContours = decomposeContoursRecursive(g, glyphByName, identity, visiting, warnings);
      const record = buildSimpleGlyphRecord(g.name, allContours, quadraticTolerance, warnings);
      prepared.push({ gid, glyph: g, isComposite: false, validComponents: [], ...record });
    } else if (hasContours) {
      const record = buildSimpleGlyphRecord(g.name, g.contours, quadraticTolerance, warnings);
      prepared.push({ gid, glyph: g, isComposite: false, validComponents: [], ...record });
    } else {
      prepared.push({
        gid,
        glyph: g,
        isComposite: false,
        encoded: null,
        validComponents: [],
        bbox: null,
        pointCount: 0,
        contourCount: 0,
      });
    }
  }

  // Pass 2: recursively resolve bounding boxes, composite point/contour counts, and depth
  interface CompositeStats {
    bbox: BBox | null;
    points: number;
    contours: number;
    depth: number;
  }

  const statsCache = new Map<number, CompositeStats>();

  function resolveStats(gid: number, visiting: Set<number>): CompositeStats {
    const cached = statsCache.get(gid);
    if (cached) return cached;
    const p = prepared[gid];
    if (!p.isComposite) {
      const st: CompositeStats = {
        bbox: p.bbox,
        points: p.pointCount,
        contours: p.contourCount,
        depth: 0,
      };
      statsCache.set(gid, st);
      return st;
    }

    if (visiting.has(gid)) {
      warnings.push(`Circular composite reference detected in '${p.glyph.name}'`);
      return { bbox: null, points: 0, contours: 0, depth: 0 };
    }

    visiting.add(gid);
    let bbox: BBox | null = null;
    let points = 0;
    let contours = 0;
    let maxChildDepth = 0;

    for (const { comp, gid: childGid } of p.validComponents) {
      const childSt = resolveStats(childGid, visiting);
      if (childSt.bbox) {
        const tb = transformBBox(childSt.bbox, componentAffine(comp));
        bbox = mergeBBox(bbox, tb);
      }
      points += childSt.points;
      contours += childSt.contours;
      if (childSt.depth > maxChildDepth) {
        maxChildDepth = childSt.depth;
      }
    }

    visiting.delete(gid);
    const st: CompositeStats = {
      bbox,
      points,
      contours,
      depth: maxChildDepth + 1,
    };
    statsCache.set(gid, st);
    return st;
  }

  let maxPoints = 0;
  let maxContours = 0;
  let maxCompositePoints = 0;
  let maxCompositeContours = 0;
  let maxComponentElements = 0;
  let maxComponentDepth = 0;

  let globalBBox: BBox | null = null;
  let advanceWidthMax = 0;
  let minLeftSideBearing = Infinity;
  let minRightSideBearing = Infinity;
  let xMaxExtent = -Infinity;

  const glyfWriter = new BinaryWriter(ordered.length * 64);
  const locaWriter = new BinaryWriter((ordered.length + 1) * 4);
  const hmtxWriter = new BinaryWriter(ordered.length * 4);
  const compiledGlyphs: CompiledGlyphInfo[] = [];

  for (let gid = 0; gid < prepared.length; gid++) {
    const p = prepared[gid];
    const st = resolveStats(gid, new Set<number>());
    const bbox = st.bbox;
    const adv = Math.max(0, Math.round(p.glyph.advanceWidth || 0));
    const lsb = bbox ? bbox.xMin : 0;

    if (adv > advanceWidthMax) advanceWidthMax = adv;

    const offset = glyfWriter.length;
    locaWriter.uint32(offset);

    let isEmpty = false;
    if (p.isComposite && p.validComponents.length > 0) {
      const compBBox = bbox ?? { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
      const encoded = encodeCompositeGlyph(p.validComponents, compBBox);
      glyfWriter.bytes(encoded);
      if (st.points > maxCompositePoints) maxCompositePoints = st.points;
      if (st.contours > maxCompositeContours) maxCompositeContours = st.contours;
      if (p.validComponents.length > maxComponentElements) {
        maxComponentElements = p.validComponents.length;
      }
      if (st.depth > maxComponentDepth) maxComponentDepth = st.depth;
    } else if (!p.isComposite && p.encoded && bbox) {
      glyfWriter.bytes(p.encoded);
      if (p.pointCount > maxPoints) maxPoints = p.pointCount;
      if (p.contourCount > maxContours) maxContours = p.contourCount;
    } else {
      isEmpty = true;
    }

    if (!isEmpty && bbox) {
      globalBBox = mergeBBox(globalBBox, bbox);
      if (lsb < minLeftSideBearing) minLeftSideBearing = lsb;
      const rsb = adv - bbox.xMax;
      if (rsb < minRightSideBearing) minRightSideBearing = rsb;
      if (bbox.xMax > xMaxExtent) xMaxExtent = bbox.xMax;
    }

    hmtxWriter.uint16(adv);
    hmtxWriter.int16(lsb);

    compiledGlyphs.push({
      gid,
      name: p.glyph.name,
      glyph: p.glyph,
      advanceWidth: adv,
      lsb,
      bbox,
      isComposite: p.isComposite && !isEmpty,
      isEmpty,
      pointCount: st.points,
      contourCount: st.contours,
    });
  }

  // Final loca sentinel entry
  locaWriter.uint32(glyfWriter.length);

  // Ensure glyf table is never 0 bytes
  if (glyfWriter.length === 0) {
    glyfWriter.uint32(0);
  }

  return {
    glyphs: compiledGlyphs,
    glyphIdMap,
    glyf: glyfWriter.toUint8Array(),
    loca: locaWriter.toUint8Array(),
    hmtx: hmtxWriter.toUint8Array(),
    globalBBox: globalBBox ?? { xMin: 0, yMin: 0, xMax: 0, yMax: 0 },
    maxPoints,
    maxContours,
    maxCompositePoints,
    maxCompositeContours,
    maxComponentElements,
    maxComponentDepth,
    advanceWidthMax,
    minLeftSideBearing: minLeftSideBearing === Infinity ? 0 : minLeftSideBearing,
    minRightSideBearing: minRightSideBearing === Infinity ? 0 : minRightSideBearing,
    xMaxExtent: xMaxExtent === -Infinity ? 0 : xMaxExtent,
  };
}
