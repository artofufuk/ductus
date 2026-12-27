/** Conversion between Illustrator drawings and glyph contours. */
import type { GlyphContour, GlyphNode, IllustratorDrawing, IllustratorPath, IllustratorPathPoint, Point2D } from "@ductus/shared";
import { moveGradient, plainColor } from "@ductus/compiler";
import { compactContours, correctDirection } from "./outline/index.js";

function near([ax, ay]: Point2D, [bx, by]: Point2D): boolean {
  return Math.abs(ax - bx) <= 1e-4 && Math.abs(ay - by) <= 1e-4;
}

function pathToContour({ closed, reverse, pathPoints, fill, gradient, blend }: IllustratorPath, map: (point: Point2D) => Point2D, place: (x: number, y: number) => Point2D): GlyphContour {
  const points = pathPoints.map(({ anchor, leftDirection, rightDirection, pointType }) => ({
    anchor: map(anchor),
    // On a reversed path the two handles change places.
    incoming: map(reverse ? rightDirection : leftDirection),
    outgoing: map(reverse ? leftDirection : rightDirection),
    smooth: pointType === "smooth",
  }));
  if (reverse) points.reverse();
  const nodes = points.map(({ anchor, incoming, outgoing, smooth }, i): GlyphNode => {
    const next = points[(i + 1) % points.length];
    const isLine = near(outgoing, anchor) && near(next.incoming, next.anchor);
    const [[x, y], [inX, inY], [outX, outY]] = [anchor, incoming, outgoing];
    return { x, y, inX, inY, outX, outY, degree: isLine ? 1 : 3, smooth };
  });
  // Without gradients a program shows their mean color
  if (gradient) return { closed, nodes, fill: fill ?? plainColor(gradient), gradient: moveGradient(gradient, place), ...(blend && { blend }) };
  return { closed, nodes, ...(fill !== undefined && { fill }), ...(blend && { blend }) };
}

/**
 * Converts an IllustratorDrawing into normalized UPM contours (y-up)
 * in PostScript direction (outer CCW, counters CW).
 */
export function illustratorDrawingToContours(drawing: IllustratorDrawing, roundToInt = true): GlyphContour[] {
  const [originX, originY] = drawing.origin;
  const scale = drawing.unitsPerPoint;
  const round = (v: number) => (roundToInt ? Math.round(v) : v);
  const map = ([x, y]: Point2D): Point2D => {
    const up = (y - originY) * scale;
    return [round((x - originX) * scale), round(drawing.yDown ? -up : up)];
  };
  /** To a tenth of a unit: more is noise of the drawing program. */
  const place = (x: number, y: number): Point2D => {
    const up = (y - originY) * scale;
    return [Math.round((x - originX) * scale * 10) / 10 + 0, Math.round((drawing.yDown ? -up : up) * 10) / 10 + 0];
  };
  return compactContours(correctDirection(drawing.paths.map((path) => pathToContour(path, map, place))));
}

/** The handles of `node` for cubic curves on both sides; a line has them on the point. */
function cubicHandles(node: GlyphNode, previous: GlyphNode): { incoming: Point2D; outgoing: Point2D } {
  const handle = (segment: GlyphNode, cubic: Point2D): Point2D => {
    if (segment.degree === 1) return [node.x, node.y];
    if (segment.degree === 3) return cubic;
    return [node.x + (2 / 3) * (segment.outX - node.x), node.y + (2 / 3) * (segment.outY - node.y)];
  };
  return { incoming: handle(previous, [node.inX, node.inY]), outgoing: handle(node, [node.outX, node.outY]) };
}

/**
 * Converts UPM contours (y-up) back into an IllustratorDrawing using the given frame.
 */
export function contoursToIllustratorDrawing(
  contours: GlyphContour[],
  { origin: [originX, originY], unitsPerPoint }: { origin: Point2D; unitsPerPoint: number }
): IllustratorDrawing {
  const scale = unitsPerPoint !== 0 ? 1 / unitsPerPoint : 1;
  const map = ([x, y]: Point2D): Point2D => [originX + x * scale, originY + y * scale];
  const paths = contours.map(({ closed, nodes, fill, gradient, blend }): IllustratorPath => ({
    closed,
    ...(fill !== undefined && { fill }),
    ...(blend && { blend }),
    ...(gradient && { gradient: moveGradient(gradient, (x, y) => map([x, y])) }),
    pathPoints: nodes.map((node, i): IllustratorPathPoint => {
      const { incoming, outgoing } = cubicHandles(node, nodes[(i - 1 + nodes.length) % nodes.length]);
      return {
        anchor: map([node.x, node.y]),
        leftDirection: map(incoming),
        rightDirection: map(outgoing),
        pointType: node.smooth ? "smooth" : "corner",
      };
    }),
  }));
  return { origin: [originX, originY], unitsPerPoint, yDown: false, paths };
}
