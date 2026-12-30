import type { FontProject } from "@ductus/shared";
import { glyphOutline } from "../lib/outlines";
import { activeDrawing } from "../state/project-store";

/** A letter of the font as it is drawn, or null where the font has no drawing of it. It is as high as its box, whatever its width. */
export function GlyphPicture({ project, glyphName, height }: { project: FontProject; glyphName: string; height: number }) {
  const glyph = project.glyphs[glyphName];
  const { path, bounds, highest, lowest } = glyphOutline(project, glyphName);
  if (!glyph || path === "") return null;
  const { ascender, descender, unitsPerEm } = project.metrics;
  const top = Math.max(ascender, highest);
  const bottom = Math.min(descender, lowest);
  // A mark has no width, and stands beside its place
  const left = Math.min(0, bounds?.minX ?? 0);
  const right = Math.max(activeDrawing(project, glyph).advanceWidth, bounds?.maxX ?? 0, left + unitsPerEm * 0.1);
  return (
    <svg className="ai-glyph-picture" height={height} viewBox={`${left} ${ascender - top} ${right - left} ${top - bottom}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
