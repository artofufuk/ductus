/** Where the letters of the kerning stage stand. */
import { createKerningLookup, getKerningValue, rightToLeftGlyphs } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { defaultAdvanceForGlyph } from "../../lib/glyph-metrics";
import { glyphOutline } from "../../lib/outlines";
import { activeDrawing } from "../../state/project-store";

export interface StageLetter {
  index: number;
  name: string;
  char: string;
  x: number;
  advance: number;
  /** Null for a letter without an outline. */
  lsb: number | null;
  rsb: number | null;
  pathD: string;
  hasOutline: boolean;
  kernBefore: number;
  /** One of the letters around those that were chosen. */
  isContext: boolean;
}

export interface StageLayout {
  items: StageLetter[];
  totalWidth: number;
  isRightToLeft: boolean;
}

const MIN_WIDTH = 600;

/** `context` is how many letters at each end are only there to compare with. */
export function stageLayout(project: FontProject, names: readonly string[], { context, hasKerning }: { context: number; hasKerning: boolean }): StageLayout {
  const lookup = hasKerning && names.length > 4 ? createKerningLookup(project) : (left: string, right: string) => getKerningValue(project, left, right);
  let x = 0;
  const items = names.map((name, index): StageLetter => {
    const kernBefore = hasKerning && index > 0 ? lookup(names[index - 1], name).value : 0;
    const glyph = project.glyphs[name];
    const char = glyph?.character ?? name;
    const { path: pathD, bounds } = glyphOutline(project, name);
    const advance = Math.round(glyph ? activeDrawing(project, glyph).advanceWidth : defaultAdvanceForGlyph(char, null, project.metrics.unitsPerEm || 1000));
    x += kernBefore;
    const letter = {
      index,
      name,
      char,
      x,
      advance,
      lsb: bounds ? Math.round(bounds.minX) : null,
      rsb: bounds ? Math.round(advance - bounds.maxX) : null,
      pathD,
      hasOutline: pathD !== "",
      kernBefore,
      isContext: index < context || index >= names.length - context
    };
    x += advance;
    return letter;
  });

  const totalWidth = Math.max(x, MIN_WIDTH);
  // Arabic, Hebrew and their like: the first letter stands at the right
  const backwards = rightToLeftGlyphs(project);
  const isRightToLeft = names.some((name) => backwards.has(name));
  if (isRightToLeft) for (const item of items) item.x = totalWidth - item.x - item.advance;
  return { items, totalWidth, isRightToLeft };
}
