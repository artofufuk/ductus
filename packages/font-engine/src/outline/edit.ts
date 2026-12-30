/** Adding, removing and reordering the nodes of a contour. */
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { pointAt, segmentExtrema, segmentPoints, splitAt, type Point } from "./bezier.js";
import { cloneContour, fillOf, cloneNode } from "./contour.js";

function setIn(node: GlyphNode, [x, y]: Point): void {
  node.inX = x;
  node.inY = y;
}

function setOut(node: GlyphNode, [x, y]: Point): void {
  node.outX = x;
  node.outY = y;
}

/** Splits the segment from `a` to `b` at `t`, moving their handles, and returns the node between the halves. */
function insertNode(a: GlyphNode, b: GlyphNode, t: number): GlyphNode {
  const points = segmentPoints(a, b);
  if (a.degree === 1) {
    const [x, y] = pointAt(points, t);
    return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
  }
  const { left, right } = splitAt(points, t);
  const [x, y] = right[0];
  const middle: GlyphNode = { x, y, inX: x, inY: y, outX: x, outY: y, degree: a.degree, smooth: true };
  setOut(a, left[1]);
  setIn(middle, left[left.length - 2]);
  setOut(middle, right[1]);
  setIn(b, right[right.length - 2]);
  return middle;
}

/** Where the segment turns, from start to end, without near-duplicates and without its ends. */
function turningPoints(points: readonly Point[]): number[] {
  const turns: number[] = [];
  for (const t of segmentExtrema(points, 0.001, 0.999).sort((u, v) => u - v)) {
    if (turns.length === 0 || t - turns[turns.length - 1] > 1e-4) turns.push(t);
  }
  return turns;
}

/** Splits cubic and quadratic segments at interior x/y extrema (t in (0.001, 0.999)). */
export function addExtremes(contours: GlyphContour[]): GlyphContour[] {
  return addExtremesWithSplits(contours).contours;
}

/** Reports insertions by original segment so masters can be compared before accepting a change. */
export function addExtremesWithSplits(contours: GlyphContour[]) {
  const splits: [contour: number, segment: number, added: number][] = [];
  const result = contours.map((contour, contourIndex) => {
    const { closed, nodes } = cloneContour(contour);
    if (nodes.length < 2) return { closed, nodes, ...fillOf(contour) };
    const withExtremes = nodes.flatMap((node, i) => {
      if (!closed && i === nodes.length - 1) return [node];
      const next = nodes[(i + 1) % nodes.length];
      const segment = [node];
      let done = 0;
      for (const t of turningPoints(segmentPoints(node, next))) {
        segment.push(insertNode(segment[segment.length - 1], next, (t - done) / (1 - done)));
        done = t;
      }
      if (segment.length > 1) splits.push([contourIndex, i, segment.length - 1]);
      return segment;
    });
    return { closed, nodes: withExtremes, ...fillOf(contour) };
  });
  return { contours: result, splits };
}

/** Splits the segment starting at nodeIndex at parameter t in (0, 1). */
export function splitSegment(contour: GlyphContour, nodeIndex: number, t: number): GlyphContour {
  const { closed, nodes } = cloneContour(contour);
  const n = nodes.length;
  const hasSegment = n >= 2 && nodeIndex >= 0 && nodeIndex < (closed ? n : n - 1);
  if (hasSegment) {
    const inserted = insertNode(nodes[nodeIndex], nodes[(nodeIndex + 1) % n], Math.max(1e-6, Math.min(1 - 1e-6, t)));
    nodes.splice(nodeIndex + 1, 0, inserted);
  }
  return { closed, nodes, ...fillOf(contour) };
}

/** Joins the segments `a`-`b` and `b`-`c` into one cubic that follows them closely. */
function joinSegments(a: GlyphNode, b: GlyphNode, c: GlyphNode): void {
  if (a.degree === 1 && b.degree === 1) {
    setOut(a, [a.x, a.y]);
    setIn(c, [c.x, c.y]);
    return;
  }
  // The outer handles of the two segments as cubics, lengthened as if de Casteljau had split the result at t.
  const outer = (end: GlyphNode, { degree, outX, outY }: GlyphNode, cubic: Point): Point => {
    if (degree === 1) return [end.x + (b.x - end.x) / 3, end.y + (b.y - end.y) / 3];
    return degree === 2 ? [end.x + (2 / 3) * (outX - end.x), end.y + (2 / 3) * (outY - end.y)] : cubic;
  };
  const first = outer(a, a, [a.outX, a.outY]);
  const last = outer(c, b, [c.inX, c.inY]);
  const before = Math.hypot(b.x - a.x, b.y - a.y);
  const after = Math.hypot(c.x - b.x, c.y - b.y);
  const t = before + after > 1e-9 ? Math.max(0.1, Math.min(0.9, before / (before + after))) : 0.5;
  setOut(a, [a.x + (first[0] - a.x) / t, a.y + (first[1] - a.y) / t]);
  setIn(c, [c.x + (last[0] - c.x) / (1 - t), c.y + (last[1] - c.y) / (1 - t)]);
  a.degree = 3;
}

/**
 * Deletes the node at nodeIndex while preserving approximate curve shape
 * by merging the incoming and outgoing segments.
 */
export function deleteNode(contour: GlyphContour, nodeIndex: number): GlyphContour {
  const { closed, nodes } = cloneContour(contour);
  const n = nodes.length;
  if (nodeIndex < 0 || nodeIndex >= n) return { closed, nodes, ...fillOf(contour) };
  if (n === 1) return { closed, nodes: [], ...fillOf(contour) };

  const isEnd = !closed && (nodeIndex === 0 || nodeIndex === n - 1);
  if (!isEnd) joinSegments(nodes[(nodeIndex - 1 + n) % n], nodes[nodeIndex], nodes[(nodeIndex + 1) % n]);
  nodes.splice(nodeIndex, 1);
  if (isEnd) {
    const [first, last] = [nodes[0], nodes[nodes.length - 1]];
    setIn(first, [first.x, first.y]);
    setOut(last, [last.x, last.y]);
    last.degree = 1;
  }
  return { closed, nodes, ...fillOf(contour) };
}

/** Rotates a contour's node array so that nodeIndex becomes index 0. */
export function setStartNode(contour: GlyphContour, nodeIndex: number): GlyphContour {
  const { closed, nodes } = contour;
  if (nodes.length <= 1) return cloneContour(contour);
  const start = ((nodeIndex % nodes.length) + nodes.length) % nodes.length;
  return { closed, nodes: [...nodes.slice(start), ...nodes.slice(0, start)].map(cloneNode), ...fillOf(contour) };
}
