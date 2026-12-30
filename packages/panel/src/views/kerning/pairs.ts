/** The pairs that the kerning list shows. */
import { createKerningLookup, glyphNameForChar, getKerningValue } from "@ductus/font-engine";
import type { FontProject, GlyphData } from "@ductus/shared";

export interface DisplayPair {
  key: string;
  left: string;
  right: string;
  leftChar: string;
  rightChar: string;
  value: number;
  /** Chosen, or with kerning of its own; not only one that there could be. */
  isExplicit: boolean;
}

/** Letters that are not kerned are offered up to here. */
const MOST_OFFERED = 300;

export const pairKey = (left: string, right: string) => `${left}|${right}`;

/** A letter as it is written, and a class without what marks its side. */
export function shortLabel(glyphs: FontProject["glyphs"], name: string): string {
  if (/^@MMK_[LR]_/.test(name)) return `@${name.replace(/^@MMK_[LR]_/, "")}`;
  return glyphs[name]?.character || name;
}

/** Classes, letters, then figures and punctuation; marks, which nobody kerns by hand, come last. */
const rankOf = (label: string) => (label.startsWith("@") && label.length > 1 ? 0 : /^\p{L}/u.test(label) ? 1 : /^[\p{N}\p{P}\p{S}]/u.test(label) ? 2 : 3);
const inReadingOrder = (a: string, b: string) => rankOf(a) - rankOf(b) || a.localeCompare(b);

/** Letters that can be kerned, also those that are not drawn yet. */
export const kernedGlyphs = (glyphs: FontProject["glyphs"]): GlyphData[] =>
  Object.values(glyphs)
    .filter(({ name }) => name !== ".notdef" && name !== "space")
    .sort((a, b) => inReadingOrder(a.character ?? a.name, b.character ?? b.name));

/** Those of the chosen letters that stand next to each other; else all pairs with kerning, and some that could have it. */
export function displayPairs(view: FontProject, letters: readonly GlyphData[], chosen: readonly string[]): DisplayPair[] {
  const pairs = new Map<string, DisplayPair>();
  const add = (left: string, right: string, value: number, isExplicit: boolean) => {
    const key = pairKey(left, right);
    pairs.set(key, { key, left, right, leftChar: shortLabel(view.glyphs, left), rightChar: shortLabel(view.glyphs, right), value, isExplicit });
  };

  // A short selection is cheaper to scan than to index the whole font for.
  const lookup = chosen.length >= 2 && chosen.length <= 4
    ? (left: string, right: string) => getKerningValue(view, left, right)
    : createKerningLookup(view);
  if (chosen.length >= 2) {
    chosen.slice(1).forEach((right, i) => add(chosen[i], right, lookup(chosen[i], right).value, true));
    return [...pairs.values()];
  }

  for (const { left, right, value } of view.kerning) add(left, right, value, true);
  let offered = 0;
  for (const { name: left } of letters) {
    if (offered === MOST_OFFERED) break;
    for (const { name: right } of letters) {
      if (offered === MOST_OFFERED) break;
      if (pairs.has(pairKey(left, right))) continue;
      add(left, right, lookup(left, right).value, false);
      offered++;
    }
  }
  return [...pairs.values()].sort((a, b) => inReadingOrder(a.leftChar, b.leftChar) || inReadingOrder(a.rightChar, b.rightChar));
}

/** Pairs whose letters, names or value have `query` in them. */
export function matchingPairs(pairs: readonly DisplayPair[], query: string): DisplayPair[] {
  const wanted = query.toLowerCase();
  return pairs.filter(({ left, right, leftChar, rightChar, value }) =>
    [leftChar, rightChar, left, right, `${leftChar}${rightChar}`, `${leftChar}/${rightChar}`, String(value)].some((text) => text.toLowerCase().includes(wanted))
  );
}

/** What somebody has typed for one side of a pair: a letter, the name of a glyph, or a class with an @. Null for what the font does not have. */
export function sideOf(project: FontProject, side: "left" | "right", typed: string): string | null {
  const text = typed.trim();
  if (text === "") return null;
  const byChar = glyphNameForChar(project, text);
  if (byChar) return byChar;
  if (project.glyphs[text]) return text;
  const classes = project.kerningClasses[side];
  return [text, `@MMK_${side === "left" ? "L" : "R"}_${text.replace(/^@/, "")}`].find((name) => text.startsWith("@") && classes[name]) ?? null;
}
