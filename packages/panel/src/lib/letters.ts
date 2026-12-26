/** What is done with several letters at once: color labels, leaving them out of the font, deleting them. */
import { isPart, withoutKerningOf } from "@ductus/font-engine";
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

const change = (project: FontProject, names: readonly string[], edit: (glyph: GlyphData) => GlyphData): FontProject => ({
  ...project,
  glyphs: { ...project.glyphs, ...Object.fromEntries(names.filter((name) => project.glyphs[name]).map((name) => [name, edit(project.glyphs[name])])) }
});

export const labelLetters = (project: FontProject, names: readonly string[], label: number | undefined) =>
  change(project, names, ({ label: _old, ...glyph }) => (label === undefined ? glyph : { ...glyph, label }));

export const exportLetters = (project: FontProject, names: readonly string[], isExported: boolean) =>
  change(project, names, ({ export: _old, ...glyph }) => (isExported ? glyph : { ...glyph, export: false }));

export function deleteLetters(project: FontProject, names: readonly string[]): FontProject {
  const gone = new Set(names);
  const kept = withoutKerningOf(project, gone);
  return { ...kept, glyphs: Object.fromEntries(Object.entries(project.glyphs).filter(([name]) => !gone.has(name))) };
}

/** Lists of the sheet beside the blocks of Unicode. */
export const SHEET_FILTERS: readonly { id: string; label: string; has: (glyph: GlyphData) => boolean }[] = [
  ...LABELS.map(({ id, name }) => ({ id: `label:${id}`, label: `Label: ${name}`, has: (glyph: GlyphData) => glyph.label === id })),
  { id: "parts", label: "Parts", has: ({ name }) => isPart(name) },
  { id: "unexported", label: "Not Exported", has: (glyph) => glyph.export === false }
];
