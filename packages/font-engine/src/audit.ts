/** Checks of glyph outlines and of whole projects. */
import type { FontProject, GlyphContour, GlyphData, QADiagnostic } from "@ductus/shared";
import { checkCompatibility } from "./interpolation/index.js";
import { findSelfIntersections } from "./intersections.js";
import { axisExtrema, pointAt, segmentPoints, type Point } from "./outline/bezier.js";
import { contourArea, contourNestingDepths } from "./outline/index.js";

/** A diagnostic without the name of the glyph it is about. */
type Finding = Omit<QADiagnostic, "glyphName">;

const SEGMENT_KIND = { 1: "line", 2: "quadratic", 3: "cubic" } as const;

/** The names and code points of glyphs that are meant to be empty. */
function isWhitespace({ name, unicode }: GlyphData): boolean {
  return unicode === 0x20 || unicode === 0xa0 || name === "space" || name === "nbspace";
}

function glyphFindings(glyph: GlyphData): Finding[] {
  const findings: Finding[] = [];
  if (glyph.advanceWidth < 0) {
    findings.push({ code: "NEGATIVE_ADVANCE", severity: "error", message: `Advance width (${glyph.advanceWidth}) cannot be negative.` });
  }
  if (glyph.contours.length === 0 && glyph.components.length === 0 && !isWhitespace(glyph)) {
    findings.push({ code: "EMPTY_GLYPH", severity: "info", message: `Glyph '${glyph.name}' has no contours or components.` });
  }
  return findings;
}

function contourFindings(contour: GlyphContour, contourIndex: number, depth: number): Finding[] {
  if (!contour.closed) {
    const message = `Contour #${contourIndex} is open; font outlines must be closed paths.`;
    return [{ code: "OPEN_CONTOUR", severity: "error", contourIndex, message }];
  }
  const area = contourArea(contour);
  const isOuter = depth % 2 === 0;
  const hasDirection = Math.abs(area) > 1e-6; // false for NaN too
  if (!hasDirection || area > 0 === isOuter) return [];
  const message = `Contour #${contourIndex} has ${area > 0 ? "CCW" : "CW"} winding; expected ${isOuter ? "CCW (outer)" : "CW (counter)"} for PostScript direction.`;
  return [{ code: "WRONG_WINDING", severity: "warning", contourIndex, message }];
}

/** Whether all control points of a segment lie in one place. */
function hasNoLength(points: readonly Point[]): boolean {
  const [x0, y0] = points[0];
  return points.every(([x, y]) => Math.abs(x - x0) <= 1e-4 && Math.abs(y - y0) <= 1e-4);
}

/** Whether the segment turns outside the box of its two ends, by more than half a unit. */
function bulges(points: readonly Point[]): boolean {
  return [0, 1].some((axis) => {
    const [start, end] = [points[0][axis], points[points.length - 1][axis]];
    return axisExtrema(points, axis, 0.01, 0.99).some((t) => {
      const v = pointAt(points, t)[axis];
      return v < Math.min(start, end) - 0.5 || v > Math.max(start, end) + 0.5;
    });
  });
}

function nodeFindings({ closed, nodes }: GlyphContour, contourIndex: number): Finding[] {
  return nodes.flatMap((node, nodeIndex): Finding[] => {
    const findings: Finding[] = [];
    const at = { contourIndex, nodeIndex };
    if (Math.abs(node.x - Math.round(node.x)) > 1e-3 || Math.abs(node.y - Math.round(node.y)) > 1e-3) {
      const message = `Contour #${contourIndex} node #${nodeIndex} (${node.x}, ${node.y}) is off the integer UPM grid.`;
      findings.push({ code: "OFF_GRID", severity: "info", ...at, message });
    }
    if (!closed && nodeIndex === nodes.length - 1) return findings;
    const points = segmentPoints(node, nodes[(nodeIndex + 1) % nodes.length]);
    if (hasNoLength(points)) {
      const message = `Contour #${contourIndex} node #${nodeIndex} has a zero-length ${SEGMENT_KIND[node.degree]} segment.`;
      findings.push({ code: "ZERO_LENGTH_SEGMENT", severity: "warning", ...at, message });
    } else if (bulges(points)) {
      const message = `Contour #${contourIndex} ${SEGMENT_KIND[node.degree]} segment #${nodeIndex} is missing an extremum node.`;
      findings.push({ code: "MISSING_EXTREMA", severity: "warning", ...at, message });
    }
    return findings;
  });
}

function crossingFindings(glyph: GlyphData): Finding[] {
  const { intersections, truncated } = findSelfIntersections(glyph.contours);
  const oneDecimal = (v: number) => Math.round(v * 10) / 10;
  const findings = intersections.map(({ contourIndex, nodeA, nodeB, x, y }): Finding => {
    const crossing =
      nodeA === nodeB ? `segment #${nodeA} loops over itself` : `crosses itself between segments #${nodeA} and #${nodeB}`;
    const message = `Contour #${contourIndex} ${crossing} near (${oneDecimal(x)}, ${oneDecimal(y)}).`;
    return { code: "SELF_INTERSECTION", severity: "warning", contourIndex, nodeIndex: nodeA, message };
  });
  if (truncated) {
    const message = `Glyph '${glyph.name}' has more self-intersections than the ${intersections.length} listed.`;
    findings.push({ code: "SELF_INTERSECTION", severity: "warning", message });
  }
  return findings;
}

/**
 * Runs geometry QA checks on a single glyph:
 * NEGATIVE_ADVANCE, EMPTY_GLYPH, OPEN_CONTOUR, ZERO_LENGTH_SEGMENT,
 * MISSING_EXTREMA (true derivative-based), WRONG_WINDING, OFF_GRID,
 * SELF_INTERSECTION (a closed contour that crosses itself).
 */
export function auditGlyph(glyph: GlyphData): QADiagnostic[] {
  const depths = contourNestingDepths(glyph.contours);
  const findings = [
    ...glyphFindings(glyph),
    ...glyph.contours.flatMap((contour, i) => [...contourFindings(contour, i, depths[i]), ...nodeFindings(contour, i)]),
    ...crossingFindings(glyph),
  ];
  return findings.map((finding) => ({ ...finding, glyphName: glyph.name }));
}

/** Audits a project, with `audit` for the checks that need only the glyph itself. */
function projectFindings(project: FontProject, audit: (glyph: GlyphData) => QADiagnostic[]): QADiagnostic[] {
  return Object.entries(project.glyphs).flatMap(([glyphName, glyph]) => [
    ...audit(glyph),
    ...glyph.components
      .filter(({ baseGlyph }) => !project.glyphs[baseGlyph])
      .map(({ baseGlyph }): QADiagnostic => {
        const message = `Component references missing base glyph '${baseGlyph}'.`;
        return { code: "MISSING_COMPONENT_BASE", severity: "error", glyphName, message };
      }),
    ...checkCompatibility(project, glyphName),
  ]);
}

/**
 * Audits an entire FontProject: runs auditGlyph on every glyph, checks missing
 * component bases, and validates master interpolation compatibility.
 */
export function auditProject(project: FontProject): QADiagnostic[] {
  return projectFindings(project, auditGlyph);
}

/**
 * Returns an `auditProject` that remembers its findings, so that after an edit
 * only the glyphs that changed are measured again. Projects and glyphs must be
 * replaced when they change, never modified in place.
 */
export function createProjectAuditor(): (project: FontProject) => readonly QADiagnostic[] {
  const projects = new WeakMap<FontProject, QADiagnostic[]>();
  const glyphs = new WeakMap<GlyphData, QADiagnostic[]>();
  const audit = (glyph: GlyphData): QADiagnostic[] => {
    const known = glyphs.get(glyph);
    if (known) return known;
    const findings = auditGlyph(glyph);
    glyphs.set(glyph, findings);
    return findings;
  };
  return (project) => {
    const known = projects.get(project);
    if (known) return known;
    const findings = projectFindings(project, audit);
    projects.set(project, findings);
    return findings;
  };
}
