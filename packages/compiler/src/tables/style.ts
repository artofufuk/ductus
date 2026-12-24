/** Weight and slope of a font, read from its style name and metrics. */
import type { FontProject } from "@ductus/shared";

export interface StyleFlags {
  /** usWeightClass, 100 to 900. */
  weightClass: number;
  isBold: boolean;
  isItalic: boolean;
}

/** The first entry with a word in the style name wins, so "extralight" comes before "light". */
const WEIGHTS: readonly [weightClass: number, ...words: string[]][] = [
  [100, "thin", "hairline"],
  [200, "extralight", "ultralight"],
  [300, "light"],
  [500, "medium"],
  [600, "semibold", "demibold"],
  [800, "extrabold", "ultrabold"],
  [900, "black", "heavy"],
  [700, "bold"],
];

export function styleFlags(project: FontProject): StyleFlags {
  const style = (project.styleName || "Regular").toLowerCase();
  const { italicAngle } = project.metrics;
  const slanted = Number.isFinite(italicAngle) && italicAngle !== 0;
  const [weightClass] = WEIGHTS.find(([, ...words]) => words.some((word) => style.includes(word))) ?? [400];
  return {
    weightClass,
    isBold: weightClass >= 700,
    isItalic: slanted || style.includes("italic") || style.includes("oblique"),
  };
}
