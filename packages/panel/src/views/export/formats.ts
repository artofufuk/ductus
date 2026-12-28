/** The kinds of files that can be exported, and the sets of characters to keep. */
import type { MenuOption } from "../../components/MenuSelect";

export type ExportFormat = "ttf" | "otf" | "woff2" | "variable" | "variable-otf" | "variable-woff2" | "bundle" | "glyphs" | "ufo";

/** Null for what is a folder. */
export const EXTENSIONS: Record<ExportFormat, string | null> = {
  ttf: "ttf",
  otf: "otf",
  woff2: "woff2",
  variable: "ttf",
  "variable-otf": "otf",
  "variable-woff2": "woff2",
  bundle: null,
  glyphs: "glyphs",
  ufo: null
};

export const isVariable = (format: ExportFormat): boolean => format.startsWith("variable");
/** Formats for other font editors, which have everything whatever the options say. */
export const isSource = (format: ExportFormat): boolean => format === "ufo" || format === "glyphs";

export const formatOptions = (hasVariations: boolean): MenuOption[] => [
  { value: "otf", label: "OpenType (.otf)" },
  { value: "ttf", label: "TrueType (.ttf)" },
  { value: "woff2", label: "Web Font (.woff2)" },
  ...(hasVariations
    ? [
        { value: "variable", label: "Variable TrueType (.ttf)", dividerBefore: true },
        { value: "variable-otf", label: "Variable OpenType (.otf)" },
        { value: "variable-woff2", label: "Variable Web Font (.woff2)" }
      ]
    : []),
  { value: "bundle", label: "OpenType, TrueType and Web Font", dividerBefore: true },
  { value: "glyphs", label: "Glyphs, FontLab (.glyphs)", dividerBefore: true },
  { value: "ufo", label: "RoboFont, FontForge (.ufo)" }
];

export const ALL_CHARACTERS = "all";
export const OWN_CHARACTERS = "own";

const within = (...ranges: [number, number][]) => (code: number) => ranges.some(([from, to]) => code >= from && code <= to);
/** Sets to keep web fonts small, as they are usually split. */
const CHARACTER_SETS: readonly { id: string; label: string; has: (code: number) => boolean }[] = [
  { id: "basic", label: "Basic Latin", has: within([0x41, 0x5a], [0x61, 0x7a]) },
  { id: "turkish", label: "Turkish and Western Europe", has: (code) => within([0x41, 0x5a], [0x61, 0x7a], [0xc0, 0xff], [0x152, 0x153])(code) || [0x11e, 0x11f, 0x130, 0x131, 0x15e, 0x15f, 0x178].includes(code) },
  { id: "latin", label: "All Latin", has: within([0x41, 0x5a], [0x61, 0x7a], [0xaa, 0xaa], [0xba, 0xba], [0xc0, 0x24f], [0x300, 0x36f], [0x1e00, 0x1eff], [0xfb00, 0xfb06]) },
  { id: "greek", label: "Greek", has: within([0x370, 0x3ff], [0x1f00, 0x1fff]) },
  { id: "cyrillic", label: "Cyrillic", has: within([0x400, 0x52f], [0x1c80, 0x1c8f]) },
  { id: "arabic", label: "Arabic", has: within([0x600, 0x6ff], [0x750, 0x77f], [0x8a0, 0x8ff], [0xfb50, 0xfdff], [0xfe70, 0xfeff]) },
  { id: "hebrew", label: "Hebrew", has: within([0x590, 0x5ff], [0xfb1d, 0xfb4f]) }
];
/** Figures, punctuation and spaces belong to every script. */
const isShared = (code: number) => /[\p{Nd}\p{P}\p{S}\p{Z}]/u.test(String.fromCodePoint(code));

/** Sets that the font has some letters of. */
export const characterOptions = (drawn: Iterable<number>): MenuOption[] => {
  const codes = [...drawn];
  return [
    { value: ALL_CHARACTERS, label: "All" },
    ...CHARACTER_SETS.filter(({ has }) => codes.some(has)).map(({ id, label }, i) => ({ value: id, label, dividerBefore: i === 0 })),
    { value: OWN_CHARACTERS, label: "Only These…", dividerBefore: true }
  ];
};

/** The characters to keep, or undefined for all. `own` is what somebody has typed. */
export function subsetOf(set: string, own: string, drawn: Iterable<number>): { codepoints: number[] } | undefined {
  if (set === OWN_CHARACTERS) return { codepoints: [...new Set([...own].map((character) => character.codePointAt(0)!))] };
  const chosen = CHARACTER_SETS.find(({ id }) => id === set);
  return chosen && { codepoints: [...drawn, 0x20, 0xa0].filter((code) => chosen.has(code) || isShared(code)) };
}
