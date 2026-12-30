/** What is done with several letters at once: color labels, leaving them out of the font, deleting them. */
import { deleteLetters, isPart } from "@ductus/font-engine";
import type { FontProject, GlyphData } from "@ductus/shared";
import { isDrawn } from "../state/project-store";
import { openThreads } from "./reviews";

export { deleteLetters };

/** Keep old color IDs readable and filterable without offering them as new labels. */
const LEGACY_LABELS: readonly { id: number; name: string; color: string }[] = [
  { id: 1, name: "Orange", color: "#d6893a" },
  { id: 2, name: "Yellow", color: "#c9b13c" },
  { id: 3, name: "Green", color: "#5c9e63" },
  { id: 4, name: "Blue", color: "#4b86c0" },
  { id: 5, name: "Violet", color: "#8b6fbe" },
  { id: 6, name: "Gray", color: "#8c8c8c" }
];

/** Each has a mark of its own, for those who do not tell the colors apart. */
export const LABELS = [
  { id: 8, name: "Approved", color: "#57ba76", mark: "\u2713" },
  { id: 7, name: "Rejected", color: "#ed6262", mark: "\u00d7" },
  { id: 9, name: "Warning", color: "#e8c34a", mark: "!" }
] as const;

const allLabels = [...LABELS, ...LEGACY_LABELS.filter((old) => !LABELS.some(({ id }) => id === old.id))];
/** How a label looks on the tile of its letter. One of an earlier version has the first letter of its color. */
export function labelOf(label: number | undefined): { name: string; color: string; mark: string } | undefined {
  const own = allLabels.find(({ id }) => id === label);
  return own && { mark: own.name[0], ...own };
}

/** Illustrator allows this many in a document. */
export const MOST_ARTBOARDS = 1000;

/** Latin with its accents, punctuation and currency signs. */
const isCommonCharacter = (cp: number) => (cp > 0x20 && cp <= 0x17f) || (cp >= 0x2010 && cp <= 0x203a) || (cp >= 0x20a0 && cp <= 0x20bf);

/** Letters that show something in the master that is worked on: an outline of their own, or other letters that they are made of. */
export const drawableLetters = (font: FontProject): GlyphData[] => Object.values(font.glyphs).filter((glyph) => isDrawn(font, glyph));

/** Whether letters are drawn in the font that no artboard shows. */
export function hasMoreLetters(font: FontProject): boolean {
  for (const name in font.glyphs) if (!font.glyphs[name].sourceDrawing && isDrawn(font, font.glyphs[name])) return true;
  return false;
}

/** In the order in which letters get artboards: common characters, other characters, and then those without one. */
export function lettersByNeed(drawable: readonly GlyphData[]): string[] {
  const groups: string[][] = [[], [], []];
  for (const { name, unicode } of drawable) groups[unicode == null ? 2 : isCommonCharacter(unicode) ? 0 : 1].push(name);
  return groups.flat();
}

/** As many as fit into a document. */
export const lettersToBeginWith = (drawable: readonly GlyphData[]): string[] => lettersByNeed(drawable).slice(0, MOST_ARTBOARDS);

/** The letters that follow those on artboards, as many as fit into a document. After the last ones it begins with the first. */
export function nextLetters(font: FontProject): string[] {
  const names = lettersByNeed(drawableLetters(font));
  let bestEnd = -1;
  let bestLen = 0;
  let runLen = 0;
  for (let i = 0; i < names.length; i++) {
    if (font.glyphs[names[i]].sourceDrawing) {
      runLen++;
      if (runLen >= bestLen) {
        bestLen = runLen;
        bestEnd = i;
      }
    } else {
      runLen = 0;
    }
  }
  const from = bestEnd >= 0 && bestEnd + 1 < names.length ? bestEnd + 1 : 0;
  return names.slice(from, from + MOST_ARTBOARDS);
}

const change = (project: FontProject, names: readonly string[], edit: (glyph: GlyphData) => GlyphData): FontProject => ({
  ...project,
  glyphs: { ...project.glyphs, ...Object.fromEntries(names.filter((name) => project.glyphs[name]).map((name) => [name, edit(project.glyphs[name])])) }
});

export const labelLetters = (project: FontProject, names: readonly string[], label: number | undefined) =>
  change(project, names, ({ label: _old, ...glyph }) => (label === undefined ? glyph : { ...glyph, label }));

export const exportLetters = (project: FontProject, names: readonly string[], isExported: boolean) =>
  change(project, names, ({ export: _old, ...glyph }) => (isExported ? glyph : { ...glyph, export: false }));

/** The lists that some letter of the font is in, found in one go: a large font has 65,000 letters. */
export function filtersInUse(glyphs: FontProject["glyphs"]): typeof SHEET_FILTERS {
  let missing = SHEET_FILTERS;
  for (const name in glyphs) {
    if (missing.length === 0) break;
    if (missing.some(({ has }) => has(glyphs[name]))) missing = missing.filter(({ has }) => !has(glyphs[name]));
  }
  return SHEET_FILTERS.filter((filter) => !missing.includes(filter));
}

/** Lists of the sheet beside the blocks of Unicode. */
export const SHEET_FILTERS: readonly { id: string; label: string; has: (glyph: GlyphData) => boolean }[] = [
  ...allLabels.map(({ id, name }) => ({ id: `label:${id}`, label: `Label: ${name}`, has: (glyph: GlyphData) => glyph.label === id })),
  { id: "parts", label: "Parts", has: ({ name }) => isPart(name) },
  { id: "notes", label: "Open Notes", has: (glyph) => openThreads(glyph).length > 0 },
  { id: "unexported", label: "Not Exported", has: (glyph) => glyph.export === false }
];
