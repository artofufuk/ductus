import type { GlyphContour, GlyphNode, IllustratorDrawing, IllustratorPath } from "@ductus/shared";
import { correctDirection } from "./outline.js";

function nearlyEqual(a: number, b: number, eps = 1e-4): boolean {
  return Math.abs(a - b) <= eps;
}

/**
 * Converts an IllustratorDrawing into normalized UPM contours (y-up)
 * in PostScript direction (outer CCW, counters CW).
 */
export function illustratorDrawingToContours(
  drawing: IllustratorDrawing,
  roundToInt = true
): GlyphContour[] {
  const [ox, oy] = drawing.origin;
  const scale = drawing.unitsPerPoint;
  const mapX = (x: number) => {
    const v = (x - ox) * scale;
    return roundToInt ? Math.round(v) : v;
  };
  const mapY = (y: number) => {
    const raw = (y - oy) * scale;
    const v = drawing.yDown ? -raw : raw;
    return roundToInt ? Math.round(v) : v;
  };

  const rawContours: GlyphContour[] = drawing.paths.map((path) => {
    const rawPts = path.reverse ? [...path.pathPoints].reverse() : path.pathPoints;
    const nodes: GlyphNode[] = rawPts.map((pt) => {
      // When path.reverse is true, leftDirection and rightDirection swap roles
      const inDir = path.reverse ? pt.rightDirection : pt.leftDirection;
      const outDir = path.reverse ? pt.leftDirection : pt.rightDirection;
      return {
        x: mapX(pt.anchor[0]),
        y: mapY(pt.anchor[1]),
        inX: mapX(inDir[0]),
        inY: mapY(inDir[1]),
        outX: mapX(outDir[0]),
        outY: mapY(outDir[1]),
        degree: 3,
        smooth: pt.pointType === "smooth"
      };
    });

    for (let i = 0; i < nodes.length; i++) {
      const curr = nodes[i];
      const next = nodes[(i + 1) % nodes.length];
      if (
        nearlyEqual(curr.outX, curr.x) &&
        nearlyEqual(curr.outY, curr.y) &&
        nearlyEqual(next.inX, next.x) &&
        nearlyEqual(next.inY, next.y)
      ) {
        curr.degree = 1;
      } else {
        curr.degree = 3;
      }
    }

    return {
      closed: path.closed,
      nodes
    };
  });

  return correctDirection(rawContours);
}

/**
 * Converts UPM contours (y-up) back into an IllustratorDrawing using the given frame.
 */
export function contoursToIllustratorDrawing(
  contours: GlyphContour[],
  frame: { origin: [number, number]; unitsPerPoint: number }
): IllustratorDrawing {
  const [ox, oy] = frame.origin;
  const invScale = frame.unitsPerPoint !== 0 ? 1 / frame.unitsPerPoint : 1;
  const toX = (x: number) => ox + x * invScale;
  const toY = (y: number) => oy + y * invScale;

  const paths: IllustratorPath[] = contours.map((contour) => {
    const n = contour.nodes.length;
    const pathPoints = contour.nodes.map((node, i) => {
      const prev = contour.nodes[(i - 1 + n) % n];
      const next = contour.nodes[(i + 1) % n];

      // Convert quadratic control point to cubic handle if needed
      let inX = node.inX;
      let inY = node.inY;
      if (n > 0 && prev.degree === 1) {
        inX = node.x;
        inY = node.y;
      } else if (n > 0 && prev.degree === 2) {
        inX = node.x + (2 / 3) * (prev.outX - node.x);
        inY = node.y + (2 / 3) * (prev.outY - node.y);
      }

      let outX = node.outX;
      let outY = node.outY;
      if (node.degree === 1) {
        outX = node.x;
        outY = node.y;
      } else if (node.degree === 2 && n > 0) {
        outX = node.x + (2 / 3) * (node.outX - node.x);
        outY = node.y + (2 / 3) * (node.outY - node.y);
      }
      void next;

      return {
        anchor: [toX(node.x), toY(node.y)] as [number, number],
        leftDirection: [toX(inX), toY(inY)] as [number, number],
        rightDirection: [toX(outX), toY(outY)] as [number, number],
        pointType: (node.smooth ? "smooth" : "corner") as "smooth" | "corner"
      };
    });

    return {
      closed: contour.closed,
      pathPoints
    };
  });

  return {
    origin: [ox, oy],
    unitsPerPoint: frame.unitsPerPoint,
    yDown: false,
    paths
  };
}
