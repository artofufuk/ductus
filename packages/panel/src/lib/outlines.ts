import type { FontProject, GlyphContour, GlyphData, GlyphLayer, QADiagnostic } from "@ductus/shared";
import { useEffect, useMemo, useReducer, useRef } from "react";
import { contoursBounds, createOutlineResolver, createProjectAuditor, isPacked, masterMetrics, outlineOf, upright } from "@ductus/font-engine";
import { getContoursHorizontalBounds } from "./glyph-metrics";
import { inSlices, timeFor } from "./slices";
import { contoursToSvgPath } from "./svg-path";

/** Preflight findings, shared by every view so that an edit is audited once. */
const audit = createProjectAuditor();

/** So long a change of the font may wait for its audit; the rest is done in between. */
const AT_ONCE_MS = 24;

/** Actions on the findings must wait for the current project to finish its audit. */
export function useCurrentAudit(project: FontProject): readonly QADiagnostic[] | null {
  const [, showFindings] = useReducer((count: number) => count + 1, 0);
  const isDone = useMemo(() => audit.advance(project, timeFor(AT_ONCE_MS)), [project]);
  useEffect(() => (isDone ? undefined : inSlices((hasTime) => audit.advance(project, hasTime), showFindings)), [project, isDone]);
  return audit.advance(project, () => false) ? audit(project) : null;
}

/** Read-only summaries keep their last findings while a large font is being checked. */
export function useAudit(project: FontProject): readonly QADiagnostic[] {
  const last = useRef<readonly QADiagnostic[]>([]);
  const findings = useCurrentAudit(project);
  if (findings) last.current = findings;
  return last.current;
}

const resolveOutline = createOutlineResolver();

export interface GlyphOutline {
  /** SVG path data, empty for a glyph without an outline. */
  path: string;
  bounds: { minX: number; maxX: number } | null;
  /** How far it goes up and down from the baseline. */
  lowest: number;
  highest: number;
}

const NO_OUTLINE: GlyphOutline = { path: "", bounds: null, lowest: 0, highest: 0 };
const outlines = new WeakMap<GlyphContour[], { key: string; outline: GlyphOutline }>();

type Sides = { minX: number; maxX: number } | null;

/** By outline, or by the glyph whose outline is a text, for the tables that list every letter. */
const sides = new WeakMap<object, { italicAngle: number; xHeight: number; bounds: Sides }>();

function sidesOnce(project: FontProject, of: object, contours: () => GlyphContour[]): Sides {
  const metrics = masterMetrics(project, project.activeMasterId);
  const known = sides.get(of);
  if (known && known.italicAngle === metrics.italicAngle && known.xHeight === metrics.xHeight) return known.bounds;
  const bounds = getContoursHorizontalBounds(upright(contours(), metrics));
  sides.set(of, { italicAngle: metrics.italicAngle, xHeight: metrics.xHeight, bounds });
  return bounds;
}

/** The sides that a letter is spaced by, in the active master: along the slope of an italic. */
export const sideBounds = (project: FontProject, contours: GlyphContour[]): Sides => sidesOnce(project, contours, () => contours);

/** The same for the drawing of a glyph, whose points do not stay in memory for it. */
export const sideBoundsOf = (project: FontProject, drawing: GlyphData | GlyphLayer): Sides =>
  isPacked(drawing) ? sidesOnce(project, drawing, () => outlineOf(drawing)) : sideBounds(project, drawing.contours);

/**
 * The outline of a glyph in the active master, with its components, or that of
 * the default one for a glyph that was not drawn for the active one. The same
 * object comes back until the glyph changes, so it works as a memo key.
 */
export function glyphOutline(project: FontProject, glyphName: string): GlyphOutline {
  const { layers } = project.glyphs[glyphName] ?? {};
  const contours = resolveOutline(project, glyphName, layers?.[project.activeMasterId] ? project.activeMasterId : undefined);
  if (contours.length === 0) return NO_OUTLINE;
  const { ascender } = project.metrics;
  const { italicAngle, xHeight } = masterMetrics(project, project.activeMasterId);
  const key = `${ascender} ${italicAngle} ${xHeight}`;
  const known = outlines.get(contours);
  if (known?.key === key) return known.outline;
  const box = contoursBounds(contours);
  const outline = { path: contoursToSvgPath(contours, ascender), bounds: sideBounds(project, contours), lowest: box?.yMin ?? 0, highest: box?.yMax ?? 0 };
  outlines.set(contours, { key, outline });
  return outline;
}
