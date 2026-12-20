import type { FontProject, GlyphData, QADiagnostic } from "@ductus/shared";
import { checkCompatibility } from "./interpolation.js";
import { findSelfIntersections } from "./intersections.js";
import {
  contourArea,
  contourNestingDepths,
  cubicExtrema1D,
  evalCubic1D,
  evalQuad1D,
  quadExtrema1D
} from "./outline.js";

const EPS = 1e-4;

function nearlyEqual(a: number, b: number, eps = EPS): boolean {
  return Math.abs(a - b) <= eps;
}

/**
 * Runs geometry QA checks on a single glyph:
 * NEGATIVE_ADVANCE, EMPTY_GLYPH, OPEN_CONTOUR, ZERO_LENGTH_SEGMENT,
 * MISSING_EXTREMA (true derivative-based), WRONG_WINDING, OFF_GRID,
 * SELF_INTERSECTION (a closed contour that crosses itself).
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

  const isWhitespace =
    glyph.unicode === 0x20 ||
    glyph.unicode === 0xa0 ||
    glyph.name === "space" ||
    glyph.name === "nbspace";

  if (glyph.contours.length === 0 && glyph.components.length === 0 && !isWhitespace) {
    diagnostics.push({
      code: "EMPTY_GLYPH",
      severity: "info",
      glyphName: glyph.name,
      message: `Glyph '${glyph.name}' has no contours or components.`
    });
  }

  // Nesting depths for PostScript winding direction check
  const depths = contourNestingDepths(glyph.contours);

  glyph.contours.forEach((contour, ci) => {
    if (!contour.closed) {
      diagnostics.push({
        code: "OPEN_CONTOUR",
        severity: "error",
        glyphName: glyph.name,
        contourIndex: ci,
        message: `Contour #${ci} is open; font outlines must be closed paths.`
      });
    } else if (contour.nodes.length >= 2) {
      const area = contourArea(contour);
      if (Math.abs(area) > 1e-6) {
        const shouldBeCCW = depths[ci] % 2 === 0;
        const isCCW = area > 0;
        if (shouldBeCCW !== isCCW) {
          diagnostics.push({
            code: "WRONG_WINDING",
            severity: "warning",
            glyphName: glyph.name,
            contourIndex: ci,
            message: `Contour #${ci} has ${isCCW ? "CCW" : "CW"} winding; expected ${shouldBeCCW ? "CCW (outer)" : "CW (counter)"} for PostScript direction.`
          });
        }
      }
    }

    const { nodes } = contour;
    const n = nodes.length;
    const segCount = contour.closed ? n : Math.max(0, n - 1);

    for (let i = 0; i < n; i++) {
      const a = nodes[i];

      // OFF_GRID check on on-curve coordinates
      if (
        Math.abs(a.x - Math.round(a.x)) > 1e-3 ||
        Math.abs(a.y - Math.round(a.y)) > 1e-3
      ) {
        diagnostics.push({
          code: "OFF_GRID",
          severity: "info",
          glyphName: glyph.name,
          contourIndex: ci,
          nodeIndex: i,
          message: `Contour #${ci} node #${i} (${a.x}, ${a.y}) is off the integer UPM grid.`
        });
      }

      if (i >= segCount) continue;
      const b = nodes[(i + 1) % n];

      // ZERO_LENGTH_SEGMENT
      if (a.degree === 1) {
        if (nearlyEqual(a.x, b.x) && nearlyEqual(a.y, b.y)) {
          diagnostics.push({
            code: "ZERO_LENGTH_SEGMENT",
            severity: "warning",
            glyphName: glyph.name,
            contourIndex: ci,
            nodeIndex: i,
            message: `Contour #${ci} node #${i} has a zero-length line segment.`
          });
        }
      } else if (a.degree === 3) {
        if (
          nearlyEqual(a.x, b.x) &&
          nearlyEqual(a.y, b.y) &&
          nearlyEqual(a.outX, a.x) &&
          nearlyEqual(a.outY, a.y) &&
          nearlyEqual(b.inX, b.x) &&
          nearlyEqual(b.inY, b.y)
        ) {
          diagnostics.push({
            code: "ZERO_LENGTH_SEGMENT",
            severity: "warning",
            glyphName: glyph.name,
            contourIndex: ci,
            nodeIndex: i,
            message: `Contour #${ci} node #${i} has a zero-length cubic segment.`
          });
        } else {
          // True derivative-based MISSING_EXTREMA check
          const xRoots = cubicExtrema1D(a.x, a.outX, b.inX, b.x, 0.01, 0.99);
          const yRoots = cubicExtrema1D(a.y, a.outY, b.inY, b.y, 0.01, 0.99);
          const minX = Math.min(a.x, b.x);
          const maxX = Math.max(a.x, b.x);
          const minY = Math.min(a.y, b.y);
          const maxY = Math.max(a.y, b.y);

          const hasMissingX = xRoots.some((t) => {
            const vx = evalCubic1D(a.x, a.outX, b.inX, b.x, t);
            return vx < minX - 0.5 || vx > maxX + 0.5;
          });
          const hasMissingY = yRoots.some((t) => {
            const vy = evalCubic1D(a.y, a.outY, b.inY, b.y, t);
            return vy < minY - 0.5 || vy > maxY + 0.5;
          });

          if (hasMissingX || hasMissingY) {
            diagnostics.push({
              code: "MISSING_EXTREMA",
              severity: "warning",
              glyphName: glyph.name,
              contourIndex: ci,
              nodeIndex: i,
              message: `Contour #${ci} cubic segment #${i} is missing an extremum node.`
            });
          }
        }
      } else if (a.degree === 2) {
        if (
          nearlyEqual(a.x, b.x) &&
          nearlyEqual(a.y, b.y) &&
          nearlyEqual(a.outX, a.x) &&
          nearlyEqual(a.outY, a.y)
        ) {
          diagnostics.push({
            code: "ZERO_LENGTH_SEGMENT",
            severity: "warning",
            glyphName: glyph.name,
            contourIndex: ci,
            nodeIndex: i,
            message: `Contour #${ci} node #${i} has a zero-length quadratic segment.`
          });
        } else {
          const xRoots = quadExtrema1D(a.x, a.outX, b.x, 0.01, 0.99);
          const yRoots = quadExtrema1D(a.y, a.outY, b.y, 0.01, 0.99);
          const minX = Math.min(a.x, b.x);
          const maxX = Math.max(a.x, b.x);
          const minY = Math.min(a.y, b.y);
          const maxY = Math.max(a.y, b.y);

          const hasMissingX = xRoots.some((t) => {
            const vx = evalQuad1D(a.x, a.outX, b.x, t);
            return vx < minX - 0.5 || vx > maxX + 0.5;
          });
          const hasMissingY = yRoots.some((t) => {
            const vy = evalQuad1D(a.y, a.outY, b.y, t);
            return vy < minY - 0.5 || vy > maxY + 0.5;
          });

          if (hasMissingX || hasMissingY) {
            diagnostics.push({
              code: "MISSING_EXTREMA",
              severity: "warning",
              glyphName: glyph.name,
              contourIndex: ci,
              nodeIndex: i,
              message: `Contour #${ci} quadratic segment #${i} is missing an extremum node.`
            });
          }
        }
      }
    }
  });

  diagnostics.push(...selfIntersectionDiagnostics(glyph));

  return diagnostics;
}

function formatCoord(v: number): string {
  return String(Math.round(v * 10) / 10);
}

function selfIntersectionDiagnostics(glyph: GlyphData): QADiagnostic[] {
  const { intersections, truncated } = findSelfIntersections(glyph.contours);
  const diagnostics: QADiagnostic[] = intersections.map((hit) => ({
    code: "SELF_INTERSECTION",
    severity: "warning",
    glyphName: glyph.name,
    contourIndex: hit.contourIndex,
    nodeIndex: hit.nodeA,
    message:
      hit.nodeA === hit.nodeB
        ? `Contour #${hit.contourIndex} segment #${hit.nodeA} loops over itself near (${formatCoord(hit.x)}, ${formatCoord(hit.y)}).`
        : `Contour #${hit.contourIndex} crosses itself between segments #${hit.nodeA} and #${hit.nodeB} near (${formatCoord(hit.x)}, ${formatCoord(hit.y)}).`
  }));
  if (truncated) {
    diagnostics.push({
      code: "SELF_INTERSECTION",
      severity: "warning",
      glyphName: glyph.name,
      message: `Glyph '${glyph.name}' has more self-intersections than the ${intersections.length} listed.`
    });
  }
  return diagnostics;
}

/**
 * Audits an entire FontProject: runs auditGlyph on every glyph, checks missing
 * component bases, and validates master interpolation compatibility.
 */
export function auditProject(project: FontProject): QADiagnostic[] {
  const diagnostics: QADiagnostic[] = [];

  for (const [name, glyph] of Object.entries(project.glyphs)) {
    diagnostics.push(...auditGlyph(glyph));

    for (const comp of glyph.components) {
      if (!project.glyphs[comp.baseGlyph]) {
        diagnostics.push({
          code: "MISSING_COMPONENT_BASE",
          severity: "error",
          glyphName: name,
          message: `Component references missing base glyph '${comp.baseGlyph}'.`
        });
      }
    }

    diagnostics.push(...checkCompatibility(project, name));
  }

  return diagnostics;
}
