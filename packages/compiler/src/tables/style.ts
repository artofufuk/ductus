/** Weight, width and slope of a font, from its style name and metrics where the project does not say. */
import type { FontProject } from "@ductus/shared";

export interface StyleFlags {
  /** usWeightClass, 1 to 1000. */
  weightClass: number;
  /** usWidthClass, 1 to 9. */
  widthClass: number;
  /** The bold one of the four styles that programs reach with their B and I buttons. */
  isBold: boolean;
  isItalic: boolean;
  /** Family and style for programs that know only regular, italic, bold and bold italic. */
  linkedFamily: string;
  linkedStyle: string;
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

const WIDTHS: readonly [widthClass: number, ...words: string[]][] = [
  [1, "ultracondensed", "ultracompressed"],
  [2, "extracondensed", "compressed"],
  [4, "semicondensed", "seminarrow"],
  [3, "condensed", "narrow"],
  [6, "semiexpanded", "semiextended"],
  [8, "extraexpanded", "extraextended"],
  [9, "ultraexpanded", "ultraextended"],
  [7, "expanded", "extended", "wide"],
];

const SLOPES = /\b(italic|oblique|slanted)\b/gi;

function within(value: number | undefined, least: number, most: number): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(least, Math.min(most, Math.round(value))) : undefined;
}

export function styleFlags(project: FontProject): StyleFlags {
  const family = project.familyName || "Untitled";
  const style = (project.styleName || "Regular").trim();
  const words = style.toLowerCase().replace(/[\s-]+/g, "");
  const { italicAngle } = project.metrics;
  const slanted = Number.isFinite(italicAngle) && italicAngle !== 0;
  const byName = (classes: readonly [number, ...string[]][]) => classes.find(([, ...names]) => names.some((name) => words.includes(name)))?.[0];
  const isItalic = slanted || /italic|oblique/.test(words);
  const upright = style.replace(SLOPES, "").replace(/\s+/g, " ").trim();
  const isLinked = /^(regular|bold)?$/i.test(upright);
  const isBold = /^bold$/i.test(upright);
  return {
    weightClass: within(project.weightClass, 1, 1000) ?? byName(WEIGHTS) ?? 400,
    widthClass: within(project.widthClass, 1, 9) ?? byName(WIDTHS) ?? 5,
    isBold,
    isItalic,
    linkedFamily: isLinked ? family : `${family} ${upright}`,
    linkedStyle: [isBold && "Bold", isItalic && "Italic"].filter(Boolean).join(" ") || "Regular",
  };
}
