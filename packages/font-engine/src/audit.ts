/** Checks of glyph outlines and of whole projects. */
import { sameNodes, smartAxes } from "@ductus/compiler";
import type { FontProject, GlyphContour, GlyphData, GlyphNode, QADiagnostic } from "@ductus/shared";
import { checkCompatibility, defaultMasterId } from "./interpolation/index.js";
import { findSelfIntersections } from "./intersections.js";
import { axisExtrema, pointAt, segmentPoints, type Point } from "./outline/bezier.js";
import { hasOutline, outlineOf, withOutline } from "./packed-glyph.js";
import { contourArea, contourNestingDepths } from "./outline/index.js";

/** A diagnostic without the name of the glyph it is about. */
type Finding = Omit<QADiagnostic, "glyphName">;

const SEGMENT_KIND = { 1: "line", 2: "quadratic", 3: "cubic" } as const;

const EMPTY_NAMES = new Set(["space", "nbspace", ".null", "null", "NULL", "CR", "nonmarkingreturn"]);

/** Whether a glyph is meant to be empty: a space of some width, a control character, or one that only tells a program what to do. */
function isWhitespace({ name, unicode }: GlyphData): boolean {
  return EMPTY_NAMES.has(name) || (typeof unicode === "number" && unicode >= 0 && unicode <= 0x10ffff && /[\p{Z}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(String.fromCodePoint(unicode)));
}

/** The one handle of a quadratic curve, also of one that was written as a cubic one when its font was opened. Null for other segments. */
function quadraticHandle(a: GlyphNode, b: GlyphNode): Point | null {
  if (a.degree === 2) return [a.outX, a.outY];
  const [x, y] = [(3 * a.outX - a.x) / 2, (3 * a.outY - a.y) / 2];
  const isQuadratic = a.degree === 3 && Math.abs((3 * b.inX - b.x) / 2 - x) <= 1e-3 && Math.abs((3 * b.inY - b.y) / 2 - y) <= 1e-3;
  return isQuadratic ? [x, y] : null;
}

/** A point halfway between the handles of two quadratic curves. TrueType stores only the handles, so it may lie on half a unit. */
function isImplied(before: GlyphNode, node: GlyphNode, after: GlyphNode): boolean {
  const [a, b] = [quadraticHandle(before, node), quadraticHandle(node, after)];
  return a !== null && b !== null && Math.abs((a[0] + b[0]) / 2 - node.x) <= 1e-3 && Math.abs((a[1] + b[1]) / 2 - node.y) <= 1e-3;
}

function glyphFindings(glyph: GlyphData): Finding[] {
  const findings: Finding[] = [];
  if (glyph.advanceWidth < 0) {
    findings.push({ code: "NEGATIVE_ADVANCE", severity: "error", message: `Advance width (${glyph.advanceWidth}) cannot be negative.` });
  }
  if (!hasOutline(glyph) && glyph.components.length === 0 && !isWhitespace(glyph)) {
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

const DEGREES = 180 / Math.PI;
/** A smooth point whose handles are this far from one line is seen as a corner. */
const KINK_DEGREES = 1.5;
/** So far a kink that comes between two masters may go. */
const MASTER_KINK_DEGREES = 2.5;

/** By how many degrees the outline turns at a point between two curves, or a curve and a line. Null where it has no direction. */
function turnAt(nodes: readonly GlyphNode[], i: number): number | null {
  const [before, node, after] = [nodes[(i + nodes.length - 1) % nodes.length], nodes[i], nodes[(i + 1) % nodes.length]];
  const [ax, ay] = before.degree === 1 ? [node.x - before.x, node.y - before.y] : [node.x - node.inX, node.y - node.inY];
  const [bx, by] = node.degree === 1 ? [after.x - node.x, after.y - node.y] : [node.outX - node.x, node.outY - node.y];
  if (Math.hypot(ax, ay) < 1 || Math.hypot(bx, by) < 1) return null;
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * DEGREES;
}

/** Curves that somebody meant to be smooth and that are not, and handles that reach past where they would meet. */
function shapeFindings({ closed, nodes }: GlyphContour, contourIndex: number): Finding[] {
  if (!closed || nodes.length < 3) return [];
  return nodes.flatMap((node, nodeIndex): Finding[] => {
    const findings: Finding[] = [];
    const before = nodes[(nodeIndex + nodes.length - 1) % nodes.length];
    const turn = node.smooth && (node.degree !== 1 || before.degree !== 1) ? turnAt(nodes, nodeIndex) : null;
    // Whole units bend short handles by a little
    const shortest = Math.min(Math.hypot(node.inX - node.x, node.inY - node.y) || Infinity, Math.hypot(node.outX - node.x, node.outY - node.y) || Infinity);
    if (turn !== null && turn > KINK_DEGREES + (Number.isFinite(shortest) ? 60 / shortest : 0) && turn < 90) {
      findings.push({ code: "KINK", severity: "warning", contourIndex, nodeIndex, message: `Contour #${contourIndex} turns by ${turn.toFixed(1)}° at smooth node #${nodeIndex}.` });
    }
    const next = nodes[(nodeIndex + 1) % nodes.length];
    if (node.degree === 3 && handlesCross(node, next)) {
      findings.push({ code: "LONG_HANDLE", severity: "warning", contourIndex, nodeIndex, message: `A handle after node #${nodeIndex} of contour #${contourIndex} reaches past the other one; the curve bulges.` });
    }
    return findings;
  });
}

/** Whether a handle goes farther than to where the two tangents meet. */
function handlesCross(a: GlyphNode, b: GlyphNode): boolean {
  const [ux, uy] = [a.outX - a.x, a.outY - a.y];
  const [vx, vy] = [b.inX - b.x, b.inY - b.y];
  const cross = ux * vy - uy * vx;
  const [lu, lv] = [Math.hypot(ux, uy), Math.hypot(vx, vy)];
  if (lu < 2 || lv < 2 || Math.abs(cross) < 0.05 * lu * lv) return false;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const alongA = (dx * vy - dy * vx) / cross;
  const alongB = (dx * uy - dy * ux) / cross;
  // Where the tangents meet ahead of both points; an S-curve has no such place
  return alongA > 0 && alongB > 0 && (alongA < 0.97 || alongB < 0.97) && 1 / Math.min(alongA, alongB) > 1.05;
}

/** Extremes of a smart part whose nodes are others than its own, so that nothing lies between them. */
function smartMismatches(project: FontProject, glyphName: string): QADiagnostic[] {
  const glyph = project.glyphs[glyphName];
  return smartAxes(project.glyphs, glyphName).flatMap((axis): QADiagnostic[] => {
    const extreme = project.glyphs[`${glyphName}.${axis}`];
    if (extreme.contours.length === 0 || sameNodes(glyph.contours, extreme.contours)) return [];
    return [{ code: "SMART_MISMATCH", severity: "error", glyphName: extreme.name, message: `'${extreme.name}' does not have the nodes of '${glyphName}', so the part cannot go towards it.` }];
  });
}

/** Points that are smooth in two masters and not halfway between them: their handles have other lengths and another angle. */
function masterKinks(project: FontProject, glyphName: string): QADiagnostic[] {
  const defaultId = defaultMasterId(project);
  const glyph = project.glyphs[glyphName];
  return project.masters.flatMap(({ id, name }): QADiagnostic[] => {
    const layer = id === defaultId ? undefined : glyph.layers?.[id];
    if (!layer || layer.contours.length !== glyph.contours.length) return [];
    return glyph.contours.flatMap(({ nodes, closed }, contourIndex): QADiagnostic[] => {
      const other = layer.contours[contourIndex].nodes;
      if (!closed || other.length !== nodes.length) return [];
      const middle = nodes.map((node, i): GlyphNode => {
        const mix = (key: "x" | "y" | "inX" | "inY" | "outX" | "outY") => (node[key] + other[i][key]) / 2;
        return { ...node, x: mix("x"), y: mix("y"), inX: mix("inX"), inY: mix("inY"), outX: mix("outX"), outY: mix("outY") };
      });
      return nodes.flatMap((node, nodeIndex): QADiagnostic[] => {
        if (!node.smooth) return [];
        const [here, there, between] = [turnAt(nodes, nodeIndex), turnAt(other, nodeIndex), turnAt(middle, nodeIndex)];
        if (here === null || there === null || between === null || between < MASTER_KINK_DEGREES || between < 2 * Math.max(here, there)) return [];
        return [{ code: "MASTER_KINK", severity: "warning", glyphName, contourIndex, nodeIndex, message: `Contour #${contourIndex} gets a kink of ${between.toFixed(1)}° at node #${nodeIndex} between the default master and '${name}'.` }];
      });
    });
  });
}

function nodeFindings({ closed, nodes }: GlyphContour, contourIndex: number): Finding[] {
  return nodes.flatMap((node, nodeIndex): Finding[] => {
    const findings: Finding[] = [];
    const at = { contourIndex, nodeIndex };
    const isOffGrid = Math.abs(node.x - Math.round(node.x)) > 1e-3 || Math.abs(node.y - Math.round(node.y)) > 1e-3;
    if (isOffGrid && !(closed && isImplied(nodes[(nodeIndex + nodes.length - 1) % nodes.length], node, nodes[(nodeIndex + 1) % nodes.length]))) {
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
    ...glyph.contours.flatMap((contour, i) => [...contourFindings(contour, i, depths[i]), ...nodeFindings(contour, i), ...shapeFindings(contour, i)]),
    ...crossingFindings(glyph),
  ];
  return findings.map((finding) => ({ ...finding, glyphName: glyph.name }));
}

/** What is wrong with a glyph that only the rest of the font tells. */
function contextFindings(project: FontProject, glyphName: string, betweenMasters: (project: FontProject, glyphName: string) => QADiagnostic[]): QADiagnostic[] {
  const glyph = project.glyphs[glyphName];
  return [
    ...glyph.components
      .filter(({ baseGlyph }) => !project.glyphs[baseGlyph])
      .map(({ baseGlyph }): QADiagnostic => {
        const message = `Component references missing base glyph '${baseGlyph}'.`;
        return { code: "MISSING_COMPONENT_BASE", severity: "error", glyphName, message };
      }),
    ...betweenMasters(project, glyphName),
    ...smartMismatches(project, glyphName),
  ];
}

const masterFindings = (project: FontProject, glyphName: string): QADiagnostic[] => (project.glyphs[glyphName].layers ? [...checkCompatibility(project, glyphName), ...masterKinks(project, glyphName)] : []);

const isValidUnicode = (cp: unknown): cp is number =>
  typeof cp === "number" && Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff);

function sameCodepoints(a: GlyphData | undefined, b: GlyphData): boolean {
  if (!a) return false;
  if (a === b) return true;
  if (a.export !== b.export || a.unicode !== b.unicode) return false;
  const ua = a.unicodes ?? [];
  const ub = b.unicodes ?? [];
  return ua.length === ub.length && ua.every((cp, i) => cp === ub[i]);
}

function duplicateUnicodeFindings(project: FontProject): QADiagnostic[] {
  const seenNames = new Set<string>();
  const ordered: string[] = [];
  for (const name of [".notdef", "space", ...(project.glyphOrder ?? []), ...Object.keys(project.glyphs)]) {
    if (!seenNames.has(name) && Object.prototype.hasOwnProperty.call(project.glyphs, name)) {
      seenNames.add(name);
      if (project.glyphs[name].export !== false) ordered.push(name);
    }
  }
  const owners = new Map<number, string>();
  const findings: QADiagnostic[] = [];
  for (const name of ordered) {
    const glyph = project.glyphs[name];
    const cps = [glyph.unicode, ...(glyph.unicodes ?? [])];
    for (const cp of cps) {
      if (!isValidUnicode(cp)) continue;
      const owner = owners.get(cp);
      if (owner === undefined) {
        owners.set(cp, name);
      } else if (owner !== name) {
        const hex = cp.toString(16).toUpperCase().padStart(4, "0");
        findings.push({
          code: "DUPLICATE_UNICODE",
          severity: "warning",
          glyphName: name,
          message: `U+${hex} (${String.fromCodePoint(cp)}) belongs to '${owner}' already; '${name}' cannot be typed.`,
        });
      }
    }
  }
  return findings;
}

/**
 * Audits an entire FontProject: runs auditGlyph on every glyph, checks missing
 * component bases, duplicate Unicode code points, and master interpolation compatibility.
 */
export function auditProject(project: FontProject): QADiagnostic[] {
  return [
    ...Object.keys(project.glyphs).flatMap((name) => [...auditGlyph(project.glyphs[name]), ...contextFindings(project, name, masterFindings)]),
    ...duplicateUnicodeFindings(project),
  ];
}

export interface ProjectAuditor {
  (project: FontProject): readonly QADiagnostic[];
  /**
   * Audits glyphs that are new for as long as `hasTime` says so. True when none
   * is left, and the findings of the project are there at once. A large font
   * takes seconds, in which a panel would stand still.
   */
  advance(project: FontProject, hasTime: () => boolean): boolean;
}

/**
 * Returns an `auditProject` that remembers its findings, so that after an edit
 * only the glyphs that changed are measured again. Projects and glyphs must be
 * replaced when they change, never modified in place.
 */
export function createProjectAuditor(): ProjectAuditor {
  const projects = new WeakMap<FontProject, QADiagnostic[]>();
  const glyphs = new WeakMap<GlyphData, QADiagnostic[]>();
  const masters = new WeakMap<GlyphData, { of: FontProject["masters"]; axes: FontProject["axes"]; findings: QADiagnostic[] }>();
  let lastDup: { glyphs: FontProject["glyphs"]; order: FontProject["glyphOrder"]; findings: QADiagnostic[] } | null = null;
  let progress: { project: FontProject; names: string[]; next: number } | null = null;

  const audit = (glyph: GlyphData): QADiagnostic[] => {
    let findings = glyphs.get(glyph);
    // All glyphs are looked at once, and not all of their points are to stay in memory
    if (!findings) glyphs.set(glyph, (findings = auditGlyph(withOutline(glyph, outlineOf(glyph)))));
    return findings;
  };
  const betweenMasters = (project: FontProject, glyphName: string): QADiagnostic[] => {
    const glyph = project.glyphs[glyphName];
    if (!glyph.layers) return [];
    const known = masters.get(glyph);
    if (known?.of === project.masters && known.axes === project.axes) return known.findings;
    const findings = masterFindings(project, glyphName);
    masters.set(glyph, { of: project.masters, axes: project.axes, findings });
    return findings;
  };
  const duplicatesOf = (project: FontProject): QADiagnostic[] => {
    if (lastDup && lastDup.order === project.glyphOrder) {
      const prev = lastDup.glyphs;
      const next = project.glyphs;
      const keys = Object.keys(next);
      const prevKeys = Object.keys(prev);
      if (keys.length === prevKeys.length && keys.every((k, i) => k === prevKeys[i] && sameCodepoints(prev[k], next[k]))) {
        return lastDup.findings;
      }
    }
    const findings = duplicateUnicodeFindings(project);
    lastDup = { glyphs: project.glyphs, order: project.glyphOrder, findings };
    return findings;
  };

  const auditor = (project: FontProject): readonly QADiagnostic[] => {
    let findings = projects.get(project);
    if (findings) return findings;
    findings = [];
    for (const name of Object.keys(project.glyphs)) {
      for (const finding of audit(project.glyphs[name])) findings.push(finding);
      for (const finding of contextFindings(project, name, betweenMasters)) findings.push(finding);
    }
    for (const finding of duplicatesOf(project)) findings.push(finding);
    projects.set(project, findings);
    return findings;
  };
  const advance = (project: FontProject, hasTime: () => boolean): boolean => {
    if (projects.has(project)) return true;
    if (progress?.project !== project) progress = { project, names: Object.keys(project.glyphs), next: 0 };
    const { names } = progress;
    for (; progress.next < names.length; progress.next++) {
      const glyph = project.glyphs[names[progress.next]];
      if (glyphs.has(glyph) && (!glyph.layers || (masters.get(glyph)?.of === project.masters && masters.get(glyph)?.axes === project.axes))) continue;
      if (!hasTime()) return false;
      audit(glyph);
      betweenMasters(project, names[progress.next]);
    }
    progress = null;
    return true;
  };
  return Object.assign(auditor, { advance });
}
