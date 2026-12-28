/** What is done with several letters at once: color labels, leaving them out of the font, deleting them. */
import { drawOutComponents, isPart, withoutKerningOf } from "@ductus/font-engine";
import type { FontProject, GlyphData } from "@ductus/shared";

/** Colors to keep track of the work, whatever they mean to somebody. */
export const LABELS: readonly { id: number; name: string; color: string }[] = [
  { id: 1, name: "Orange", color: "#d6893a" },
  { id: 2, name: "Yellow", color: "#c9b13c" },
  { id: 3, name: "Green", color: "#5c9e63" },
  { id: 4, name: "Blue", color: "#4b86c0" },
  { id: 5, name: "Violet", color: "#8b6fbe" },
  { id: 6, name: "Gray", color: "#8c8c8c" }
];

export const labelColor = (label: number | undefined) => LABELS.find(({ id }) => id === label)?.color;

/** Illustrator allows this many in a document. */
export const MOST_ARTBOARDS = 1000;
/** Of a font without Latin letters so many are drawn at first. */
const FIRST_GLYPHS = 300;

/** Latin with its accents, punctuation and currency signs. */
const isCommonCharacter = (cp: number) => (cp > 0x20 && cp <= 0x17f) || (cp >= 0x2010 && cp <= 0x203a) || (cp >= 0x20a0 && cp <= 0x20bf);

/** The letters of a large font that get an artboard when it is opened: Latin ones, or else the first that are for a character. */
export function lettersToBeginWith(drawable: readonly GlyphData[]): string[] {
  const namesOf = (glyphs: readonly GlyphData[]) => glyphs.map(({ name }) => name);
  const common = drawable.filter(({ unicode }) => unicode !== null && isCommonCharacter(unicode));
  if (common.some(({ unicode }) => /\p{L}/u.test(String.fromCodePoint(unicode!)))) return namesOf(common).slice(0, MOST_ARTBOARDS);
  const encoded = drawable.filter(({ unicode }) => unicode !== null).sort((a, b) => a.unicode! - b.unicode!);
  return namesOf(encoded.length > 0 ? encoded : drawable).slice(0, FIRST_GLYPHS);
}

const change = (project: FontProject, names: readonly string[], edit: (glyph: GlyphData) => GlyphData): FontProject => ({
  ...project,
  glyphs: { ...project.glyphs, ...Object.fromEntries(names.filter((name) => project.glyphs[name]).map((name) => [name, edit(project.glyphs[name])])) }
});

export const labelLetters = (project: FontProject, names: readonly string[], label: number | undefined) =>
  change(project, names, ({ label: _old, ...glyph }) => (label === undefined ? glyph : { ...glyph, label }));

export const exportLetters = (project: FontProject, names: readonly string[], isExported: boolean) =>
  change(project, names, ({ export: _old, ...glyph }) => (isExported ? glyph : { ...glyph, export: false }));

/** The font without these letters and their kerning. Letters that are made of them have the parts as outlines of their own. */
export function deleteLetters(project: FontProject, names: readonly string[]): FontProject {
  const gone = new Set(names);
  const isMadeOfThem = (glyph: GlyphData) => [glyph, ...Object.values(glyph.layers ?? {})].some(({ components = [] }) => components.some(({ baseGlyph }) => gone.has(baseGlyph)));
  const whole = Object.values(project.glyphs).reduce((font, glyph) => (!gone.has(glyph.name) && isMadeOfThem(glyph) ? drawOutComponents(font, glyph.name) : font), project);
  const kept = withoutKerningOf(whole, gone);
  return { ...kept, glyphs: Object.fromEntries(Object.entries(whole.glyphs).filter(([name]) => !gone.has(name))) };
}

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
  ...LABELS.map(({ id, name }) => ({ id: `label:${id}`, label: `Label: ${name}`, has: (glyph: GlyphData) => glyph.label === id })),
  { id: "parts", label: "Parts", has: ({ name }) => isPart(name) },
  { id: "unexported", label: "Not Exported", has: (glyph) => glyph.export === false }
];
