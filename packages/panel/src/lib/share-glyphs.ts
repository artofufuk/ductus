import type { FontProject } from "@ductus/shared";
import { isEqualGlyph } from "./is-equal";

/**
 * `next`, with the glyphs of `previous` that are the same. A font that came from
 * another panel is all new objects, and what is remembered about a glyph (its
 * artboard, its drawing on screen) goes by the object.
 */
export function shareGlyphs(previous: FontProject, next: FontProject): FontProject {
  const glyphs: FontProject["glyphs"] = {};
  for (const [name, glyph] of Object.entries(next.glyphs)) {
    const known = previous.glyphs[name];
    glyphs[name] = known && isEqualGlyph(known, glyph) ? known : glyph;
  }
  return { ...next, glyphs };
}
