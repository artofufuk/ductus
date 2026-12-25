/** What every reader of fonts gives back. */
import type { FontProject } from "@ductus/shared";
import { SUBSTITUTIONS } from "../features/substitutions.js";

export interface OpenedFont {
  project: FontProject;
  /** What the file has and the project cannot hold, one sentence each. */
  warnings: string[];
}

/**
 * Turns off the generated features that the font does not have. They are made
 * from glyph names, and a font that was finished elsewhere has the features
 * its maker wanted: an `f_i` that no feature uses is not to become a ligature.
 */
export function asOpened(project: FontProject): FontProject {
  const own = new Set(project.features.map(({ tag }) => tag));
  const off = SUBSTITUTIONS.flatMap(([tag]) =>
    own.has(tag) ? [] : [{ tag, title: tag, enabled: false, autoGenerate: true, code: "" }]
  );
  return { ...project, features: [...project.features, ...off] };
}
