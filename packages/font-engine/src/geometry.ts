import type {
  FontProject,
  GlyphContour,
  GlyphData,
  GlyphNode,
  IllustratorDrawing,
  QADiagnostic
} from "@glyphometry-studio/shared";

function nearlyEqual(a: number, b: number, eps = 1e-4): boolean {
  return Math.abs(a - b) <= eps;
}

/**
 * Converts an Adobe Illustrator `IllustratorDrawing` (exact glyphometry schema)
 * into normalized integer/float UPM contours (x right, y up).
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

  return drawing.paths.map((path) => {
    const rawPts = path.reverse ? [...path.pathPoints].reverse() : path.pathPoints;
    const nodes: GlyphNode[] = rawPts.map((pt) => ({
      x: mapX(pt.anchor[0]),
      y: mapY(pt.anchor[1]),
      inX: mapX(pt.leftDirection[0]),
      inY: mapY(pt.leftDirection[1]),
      outX: mapX(pt.rightDirection[0]),
      outY: mapY(pt.rightDirection[1]),
      degree: 3,
      smooth: pt.pointType === "smooth"
    }));

    // Classify straight line segments (degree 1) vs cubic curves (degree 3)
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
}

/**
 * Computes signed shoelace area of a contour's on-curve polygon.
 * Negative => clockwise (exterior in PostScript/OTF), Positive => counter-clockwise (hole).
 */
export function signedContourArea(contour: GlyphContour): number {
  const { nodes } = contour;
  if (nodes.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

export function reverseContour(contour: GlyphContour): GlyphContour {
  const reversed = [...contour.nodes].reverse().map((n) => ({
    ...n,
    inX: n.outX,
    inY: n.outY,
    outX: n.inX,
    outY: n.inY
  }));
  return { closed: contour.closed, nodes: reversed };
}

/**
 * Runs professional geometry QA checks on a glyph:
 * open contours, zero-length segments, negative advance, missing extrema heuristics.
 */
export function auditGlyph(glyph: GlyphData): QADiagnostic[] {
  const diagnostics: QADiagnostic[] = [];

  if (glyph.advanceWidth < 0) {
    diagnostics.push({
      code: "NEGATIVE_ADVANCE",
      severity: "error",
      glyphName: glyph.name,
      message: `Advance width (${glyph.advanceWidth}) cannot be negative.`
    });
  }

  if (glyph.contours.length === 0 && glyph.components.length === 0 && glyph.unicode !== 0x20) {
    diagnostics.push({
      code: "EMPTY_GLYPH",
      severity: "info",
      glyphName: glyph.name,
      message: `Glyph '${glyph.name}' has no contours or components.`
    });
  }

  glyph.contours.forEach((contour, ci) => {
    if (!contour.closed) {
      diagnostics.push({
        code: "OPEN_CONTOUR",
        severity: "error",
        glyphName: glyph.name,
        contourIndex: ci,
        message: `Contour #${ci} is open; font outlines must be closed paths.`
      });
    }

    const { nodes } = contour;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const b = nodes[(i + 1) % nodes.length];
      if (a.degree === 1 && nearlyEqual(a.x, b.x) && nearlyEqual(a.y, b.y)) {
        diagnostics.push({
          code: "ZERO_LENGTH_SEGMENT",
          severity: "warning",
          glyphName: glyph.name,
          contourIndex: ci,
          nodeIndex: i,
          message: `Contour #${ci} node #${i} has a zero-length line segment.`
        });
      }

      // Check cubic handle overshoot outside segment endpoint bounding box (missing extrema hint)
      if (a.degree === 3) {
        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        const minY = Math.min(a.y, b.y);
        const maxY = Math.max(a.y, b.y);
        const overshoot =
          a.outX < minX - 1 ||
          a.outX > maxX + 1 ||
          b.inX < minX - 1 ||
          b.inX > maxX + 1 ||
          a.outY < minY - 1 ||
          a.outY > maxY + 1 ||
          b.inY < minY - 1 ||
          b.inY > maxY + 1;

        if (overshoot) {
          diagnostics.push({
            code: "MISSING_EXTREMA",
            severity: "warning",
            glyphName: glyph.name,
            contourIndex: ci,
            nodeIndex: i,
            message: `Contour #${ci} segment #${i} may be missing an extremum node.`
          });
        }
      }
    }
  });

  return diagnostics;
}

/**
 * Checks interpolation compatibility across Variable Font masters.
 */
export function auditMasterCompatibility(project: FontProject, glyphName: string): QADiagnostic[] {
  const glyph = project.glyphs[glyphName];
  if (!glyph || !glyph.layers) return [];
  const diagnostics: QADiagnostic[] = [];

  for (const [masterId, layer] of Object.entries(glyph.layers)) {
    if (layer.contours.length !== glyph.contours.length) {
      diagnostics.push({
        code: "MASTER_CONTOUR_MISMATCH",
        severity: "error",
        glyphName,
        message: `Master '${masterId}' has ${layer.contours.length} contours vs base ${glyph.contours.length}.`
      });
      continue;
    }

    layer.contours.forEach((mc, ci) => {
      const baseCount = glyph.contours[ci].nodes.length;
      if (mc.nodes.length !== baseCount) {
        diagnostics.push({
          code: "MASTER_NODE_MISMATCH",
          severity: "error",
          glyphName,
          contourIndex: ci,
          message: `Master '${masterId}' contour #${ci} has ${mc.nodes.length} nodes vs base ${baseCount}.`
        });
      }
    });
  }

  return diagnostics;
}
