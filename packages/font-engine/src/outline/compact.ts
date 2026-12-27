/** Outlines that take as little memory as they can: a large font has millions of points. */
import type { GlyphContour, GlyphNode } from "@ductus/shared";

const isWhole = (value: number): boolean => (value | 0) === value;

/**
 * A point for keeping. V8 stores whole numbers inside of an object, and a fraction
 * as an object of its own, 12 to 16 bytes more. It does so for all objects with the
 * same properties in the same order as soon as one of them has had a fraction, as
 * while a letter is scaled. So points of whole numbers have an order that nothing
 * else uses, and never share the fate of the others.
 */
export function compactNode({ x, y, inX, inY, outX, outY, degree, smooth }: GlyphNode): GlyphNode {
  if (!isWhole(x) || !isWhole(y) || !isWhole(inX) || !isWhole(inY) || !isWhole(outX) || !isWhole(outY)) {
    return smooth === undefined ? { x, y, inX, inY, outX, outY, degree } : { x, y, inX, inY, outX, outY, degree, smooth };
  }
  // `| 0` as well, because a whole number that comes out of a calculation may still be stored as a fraction
  const kind = (degree | 0) as GlyphNode["degree"];
  return smooth === undefined
    ? { degree: kind, x: x | 0, y: y | 0, inX: inX | 0, inY: inY | 0, outX: outX | 0, outY: outY | 0 }
    : { degree: kind, x: x | 0, y: y | 0, inX: inX | 0, inY: inY | 0, outX: outX | 0, outY: outY | 0, smooth };
}

/** The same outline for keeping. */
export function compactContours(contours: GlyphContour[]): GlyphContour[] {
  return contours.length === 0 ? contours : contours.map((contour) => ({ ...contour, nodes: contour.nodes.map(compactNode) }));
}
