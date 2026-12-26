/** Letters at a size in pixels, with their hints and without, as the TrueType font has them. */
import type { FontProject, GlyphData } from "@ductus/shared";
import { decomposedContours } from "../glyphs/components.js";
import { hasValidCoordinates } from "../glyphs/outline.js";
import { contourToTrueTypePoints, type TTPoint } from "../glyphs/quadratic.js";
import { withSmartParts } from "../glyphs/smart.js";
import { unitsPerEmOf } from "../tables/metrics.js";
import { HintInterpreter } from "./interpreter.js";
import { trueTypeHinter } from "./truetype.js";
import type { Hinting } from "./zones.js";

export interface HintedLetter {
  /** In pixels, up from the baseline. */
  hinted: TTPoint[][];
  plain: TTPoint[][];
  advance: number;
  /** The heights that the hints set, from the bottom up: where they are in units, and in pixels. */
  lines: { at: number; y: number }[];
}

/** `project` has one master. Gives null for a glyph that is not there. */
export function hintPreview(project: FontProject, hinting: Hinting, size: number, tolerance = 1): (glyphName: string) => HintedLetter | null {
  const { glyphs, metrics } = withSmartParts(project);
  const byName = new Map(Object.entries(glyphs));
  const unitsPerEm = unitsPerEmOf(metrics);
  const hinter = trueTypeHinter(hinting, { unitsPerEm, xHeight: metrics.xHeight });
  const interpreter = new HintInterpreter(hinter.cvt, hinter.prep, unitsPerEm, size);
  const ringsOf = (glyph: GlyphData) =>
    (glyph.components.length > 0 ? decomposedContours(glyph, byName, []) : glyph.contours)
      .filter((contour) => contour.closed && contour.nodes.length >= 2 && hasValidCoordinates(contour))
      .map((contour) => contourToTrueTypePoints(contour, tolerance, true))
      .filter((ring) => ring.length >= 2);
  return (glyphName) => {
    const glyph = byName.get(glyphName);
    if (!glyph) return null;
    const rings = ringsOf(glyph);
    const lines: HintedLetter["lines"] = [];
    const program = rings.length > 0 ? hinter.instruct(rings, [], glyph.nudges, (at, ring, point) => lines.push({ at, y: ring * 1e5 + point })) : null;
    const hinted = interpreter.place(rings, program);
    return {
      hinted,
      plain: interpreter.place(rings, null),
      advance: Math.round((glyph.advanceWidth * size) / unitsPerEm),
      lines: lines.map(({ at, y }) => ({ at, y: hinted[Math.floor(y / 1e5)][y % 1e5].y })).sort((a, b) => a.at - b.at),
    };
  };
}
