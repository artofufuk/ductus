/** Which contours lie inside others, and the directions that follow from it. */
import type { GlyphContour } from "@ductus/shared";
import { nestingDepths as nestingDepthsNative } from "@ductus/native-core";
import { cloneContour, contourArea, contoursBounds, flattenContour, reverseContour } from "./contour.js";

/** Line segments per curve in the point-in-polygon test. */
const STEPS_PER_CURVE = 16;

interface Nesting {
  depths: ArrayLike<number>;
  /** Signed; positive is counter-clockwise. */
  areas: ArrayLike<number>;
}

/** Ray-casting point-in-polygon test. */
function pointInPolygon(px: number, py: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * TypeScript reference for nesting depths and signed areas; the native core
 * (packages/native-core/cpp/src/geometry.cpp) mirrors it operation by operation.
 */
function nestingTS(contours: GlyphContour[]): Nesting {
  const shapes = contours.map((contour) => ({
    polygon: contour.closed && contour.nodes.length >= 2 ? flattenContour(contour, STEPS_PER_CURVE) : [],
    area: contourArea(contour),
    box: contoursBounds([contour]),
  }));
  const depths = shapes.map((inner) => {
    if (inner.polygon.length < 2) return 0;
    const [px, py] = inner.polygon[0];
    return shapes.filter((outer) => {
      const { polygon, area, box } = outer;
      // Only a strictly larger contour can enclose this one.
      if (outer === inner || polygon.length < 3 || !box || Math.abs(area) <= Math.abs(inner.area) + 1e-6) return false;
      if (px < box.xMin || px > box.xMax || py < box.yMin || py > box.yMax) return false;
      return pointInPolygon(px, py, polygon);
    }).length;
  });
  return { depths, areas: shapes.map(({ area }) => area) };
}

/** The corners of a flattened contour, x and y in turn: every point of a letter is compared with all of them. */
const flatPolygon = (contour: GlyphContour) => (contour.closed && contour.nodes.length >= 2 ? Float64Array.from(flattenContour(contour, STEPS_PER_CURVE).flat()) : new Float64Array(0));

/** Whether (px, py) is inside `polygon`, or within a unit of its outline. */
function isWithin(px: number, py: number, polygon: Float64Array): boolean {
  let inside = false;
  let x0 = polygon[polygon.length - 2];
  let y0 = polygon[polygon.length - 1];
  for (let i = 0; i < polygon.length; i += 2) {
    const [x1, y1] = [polygon[i], polygon[i + 1]];
    if (y1 > py !== y0 > py && px < ((x0 - x1) * (py - y1)) / (y0 - y1) + x1) inside = !inside;
    x0 = x1;
    y0 = y1;
  }
  return inside || isOnOutline(px, py, polygon);
}

/** Whether (px, py) is within a unit of the outline of `polygon`. */
function isOnOutline(px: number, py: number, polygon: Float64Array): boolean {
  let x0 = polygon[polygon.length - 2];
  let y0 = polygon[polygon.length - 1];
  for (let i = 0; i < polygon.length; i += 2) {
    const [x1, y1] = [polygon[i], polygon[i + 1]];
    // Most lines are far away, which their ends tell
    if (Math.min(x0, x1) - 1 <= px && Math.max(x0, x1) + 1 >= px && Math.min(y0, y1) - 1 <= py && Math.max(y0, y1) + 1 >= py) {
      const length = (x1 - x0) ** 2 + (y1 - y0) ** 2;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - x0) * (x1 - x0) + (py - y0) * (y1 - y0)) / length));
      if (Math.hypot(px - x0 - t * (x1 - x0), py - y0 - t * (y1 - y0)) <= 1) return true;
    }
    x0 = x1;
    y0 = y1;
  }
  return false;
}

/** Whether all corners of `inner` are within `outer`. */
function holds(outer: Float64Array, inner: Float64Array): boolean {
  if (outer.length < 6) return false;
  for (let i = 0; i < inner.length; i += 2) if (!isWithin(inner[i], inner[i + 1], outer)) return false;
  return true;
}

/**
 * The kernels test one point of each contour. That also finds a bar that starts
 * inside a stem and leaves it on the other side; such a part of a letter is no
 * counter, so the enclosing contours are counted again with all points.
 */
function withoutOverlaps(contours: GlyphContour[], depths: number[], areas: ArrayLike<number>): number[] {
  if (!depths.some((depth) => depth > 0)) return depths;
  // Most contours are far from each other, which their boxes tell without a polygon
  const boxes = contours.map((contour) => contoursBounds([contour]));
  const polygons: Float64Array[] = [];
  const polygonOf = (i: number) => (polygons[i] ??= flatPolygon(contours[i]));
  const mayHold = (outer: number, inner: number): boolean => {
    const [o, i] = [boxes[outer], boxes[inner]];
    return !o || !i || (i.xMin >= o.xMin - 1.5 && i.yMin >= o.yMin - 1.5 && i.xMax <= o.xMax + 1.5 && i.yMax <= o.yMax + 1.5);
  };
  return depths.map((depth, i) => {
    if (depth === 0) return 0;
    return contours.filter(
      (_, k) =>
        k !== i &&
        Math.abs(areas[k]) > Math.abs(areas[i]) + 1e-6 &&
        mayHold(k, i) &&
        holds(polygonOf(k), polygonOf(i))
    ).length;
  });
}

function refined(contours: GlyphContour[], { depths, areas }: Nesting): Nesting {
  return { depths: withoutOverlaps(contours, Array.from(depths), areas), areas };
}

/** Nesting depths and signed areas, from the native core when it is loaded. */
function nesting(contours: GlyphContour[]): Nesting {
  if (contours.length === 0) return { depths: [], areas: [] };
  return refined(contours, nestingDepthsNative(contours, STEPS_PER_CURVE) ?? nestingTS(contours));
}

/**
 * Computes nesting depth for each contour in a glyph.
 * Even depth = outer (should be CCW, area > 0); odd depth = counter (should be CW, area < 0).
 */
export function contourNestingDepths(contours: GlyphContour[]): number[] {
  return Array.from(nesting(contours).depths);
}

/** @internal TypeScript reference of contourNestingDepths(), for differential tests. */
export function contourNestingDepthsTS(contours: GlyphContour[]): number[] {
  return Array.from(refined(contours, nestingTS(contours)).depths);
}

/**
 * Corrects contour winding directions to PostScript convention
 * (even nesting depth = CCW / positive area, odd depth = CW / negative area).
 */
export function correctDirection(contours: GlyphContour[]): GlyphContour[] {
  const { depths, areas } = nesting(contours);
  return contours.map((contour, i) => {
    const hasDirection = contour.closed && contour.nodes.length >= 2 && !(Math.abs(areas[i]) < 1e-9);
    const isRight = !hasDirection || areas[i] > 0 === (depths[i] % 2 === 0);
    return isRight ? cloneContour(contour) : reverseContour(contour);
  });
}
