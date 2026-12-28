/** What the transform fields of the Outline panel do to letters. */
import type { FontProject, GlyphContour } from "@ductus/shared";
import { correctDirection, hasSameContours, hasSameOutline, scaleKerning, transformGlyphs, type Matrix } from "@ductus/font-engine";
import { getActiveGlyphLayer } from "../state/project-store";
import { isEqual } from "./is-equal";
import { offsetContourAnisotropic } from "./offset-contour";

export interface TransformFields {
  /** Weight of upright and of level strokes, in units. */
  wh: number;
  wv: number;
  /** Scale in percent. */
  sx: number;
  sy: number;
  /** Slant and rotation in degrees. */
  sl: number;
  rot: number;
  /** Shift in units. */
  dx: number;
  dy: number;
}

const kerningIn = ({ activeMasterId, kerning, masters }: FontProject) => [kerning, masters.find(({ id }) => id === activeMasterId)?.kerning];

function matrixOf({ sx, sy, sl, rot, dx, dy }: TransformFields): Matrix {
  const [scaleX, scaleY] = [sx / 100, sy / 100];
  const skew = Math.tan((sl * Math.PI) / 180);
  const angle = (rot * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [scaleX * cos, scaleX * sin, skew * scaleY * cos - scaleY * sin, skew * scaleY * sin + scaleY * cos, dx, dy];
}

/** `project` with letters that differ by `fields` from how they were in `from`. When all letters become wider, the space and the kerning do, too. */
export function transformedBy(project: FontProject, from: FontProject, names: readonly string[], isWholeFont: boolean, fields: TransformFields): FontProject {
  const { wh, wv, sx } = fields;
  const masterId = project.activeMasterId;
  // Only a new weight needs to know where the inside is. It takes long to find out for a font of tens of thousands of letters
  const reshape = wh === 0 && wv === 0 ? undefined : (contours: GlyphContour[]) => offsetContourAnisotropic(correctDirection(contours), wh, wv);
  const next = transformGlyphs(project, isWholeFont && from.glyphs.space ? [...names, "space"] : names, { matrix: matrixOf(fields), reshape }, { masterId, from });
  return isWholeFont ? scaleKerning(next, sx / 100, masterId, from) : next;
}

/**
 * Whether these letters are the same in both, whoever has drawn them, and so is
 * the kerning that goes along with the whole font. The fields begin anew where
 * they are not: they would bring back widths, anchors and kerning from before.
 */
export function isAsLeft(a: FontProject, b: FontProject, names: readonly string[], isWholeFont: boolean): boolean {
  if (a.activeMasterId !== b.activeMasterId) return false;
  if (isWholeFont && !isEqual(kerningIn(a), kerningIn(b))) return false;
  return names.every((name) => {
    const [own, other] = [a.glyphs[name], b.glyphs[name]];
    if (own === other) return true;
    if (!own || !other) return false;
    const [now, was] = [getActiveGlyphLayer(a, own), getActiveGlyphLayer(b, other)];
    const isSameShape = hasSameOutline(now, was, (a, b) => a === b || hasSameContours(a as GlyphContour[], b as GlyphContour[]));
    return isSameShape && now.advanceWidth === was.advanceWidth && isEqual([now.anchors, now.components], [was.anchors, was.components]);
  });
}
