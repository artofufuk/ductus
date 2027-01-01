/** What every reader of fonts gives back. */
import type { FontProject, GlyphContour } from "@ductus/shared";
import { compactContours } from "../outline/index.js";
import { isPacked } from "../packed-glyph.js";
import { PROPORTIONAL_TAGS } from "../features/proportional.js";
import { SUBSTITUTIONS } from "../features/substitutions.js";

export interface OpenedFont {
  project: FontProject;
  /** What the file has and the project cannot hold, one sentence each. */
  warnings: string[];
}

/** The result of work that is done in steps, without pauses. */
export function drained<Result>(steps: Generator<unknown, Result>): Result {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value as Result;
  }
}

/** The outlines of a font that was just read, for keeping. They replace the ones that the reader made, glyph by glyph, so that a large font is never in memory twice. */
export function withCompactOutlines(opened: OpenedFont): OpenedFont {
  const compact = (own: { contours: GlyphContour[] }) => {
    if (!isPacked(own)) own.contours = compactContours(own.contours);
  };
  for (const glyph of Object.values(opened.project.glyphs)) {
    compact(glyph);
    Object.values(glyph.layers ?? {}).forEach(compact);
  }
  return opened;
}

/**
 * Turns off the generated features that the font does not have. They are made
 * from glyph names, and a font that was finished elsewhere has the features
 * its maker wanted: an `f_i` that no feature uses is not to become a ligature.
 */
export function asOpened(project: FontProject): FontProject {
  const own = new Set(project.features.map(({ tag }) => tag));
  const off = [...SUBSTITUTIONS.map(([tag]) => tag), ...PROPORTIONAL_TAGS].flatMap((tag) =>
    own.has(tag) ? [] : [{ tag, title: tag, enabled: false, autoGenerate: true, code: "" }]
  );
  return { ...project, features: [...project.features, ...off] };
}
