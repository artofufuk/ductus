import type { FontProject, GlyphContour } from "@ductus/shared";
import { createOutlineResolver, createProjectAuditor } from "@ductus/font-engine";
import { getContoursHorizontalBounds } from "./glyph-metrics";
import { contoursToSvgPath } from "./svg-path";

/** Preflight findings, shared by every view so that an edit is audited once. */
export const auditOnce = createProjectAuditor();

const resolveOutline = createOutlineResolver();

export interface GlyphOutline {
  /** SVG path data, empty for a glyph without an outline. */
  path: string;
  bounds: { minX: number; maxX: number } | null;
}

const NO_OUTLINE: GlyphOutline = { path: "", bounds: null };
const outlines = new WeakMap<GlyphContour[], { ascender: number; outline: GlyphOutline }>();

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
  const known = outlines.get(contours);
  if (known?.ascender === ascender) return known.outline;
  const outline = { path: contoursToSvgPath(contours, ascender), bounds: getContoursHorizontalBounds(contours) };
  outlines.set(contours, { ascender, outline });
  return outline;
}
