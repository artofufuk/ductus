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

/** The findings of `project`, null until all of it is checked. */
function useCurrentAudit(project: FontProject): readonly QADiagnostic[] | null {
  const [, showFindings] = useReducer((count: number) => count + 1, 0);
  const isDone = useMemo(() => audit.advance(project, timeFor(AT_ONCE_MS)), [project]);
  useEffect(() => (isDone ? undefined : inSlices((hasTime) => audit.advance(project, hasTime), showFindings)), [project, isDone]);
  return audit.advance(project, () => false) ? audit(project) : null;
}

/**
 * The findings to show. The last ones stay while a large font is checked again,
 * and must not be acted on then. Those of another font, which has another
 * number in `openedFonts`, go at once: `findings` is null until there are new ones.
 */
export function useFindings(project: FontProject, openedFonts: number): { findings: readonly QADiagnostic[] | null; isCurrent: boolean } {
  const current = useCurrentAudit(project);
  const last = useRef<{ openedFonts: number; findings: readonly QADiagnostic[] | null }>({ openedFonts, findings: null });
  if (current || last.current.openedFonts !== openedFonts) last.current = { openedFonts, findings: current };
  return { findings: last.current.findings, isCurrent: current !== null };
}

/** The findings of `project`. Those of a large font come later, and until then the last ones stay. */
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
