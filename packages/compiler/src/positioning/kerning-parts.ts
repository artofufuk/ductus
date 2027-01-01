/** Kerning that has to see the marks, apart from kerning that has not. */
import type { FontProject, GlyphCategory, GlyphData, KerningClasses, KerningPair } from "@ductus/shared";

export interface KerningPart {
  kerning: KerningPair[];
  kerningClasses: KerningClasses;
  /** Letters keep their kerning with an accent between them. */
  ignoresMarks: boolean;
  /** The class of the project that one of `kerningClasses` is a part of; other names are as they were. */
  originOf(name: string): string;
}

export const GLYPH_CATEGORY_CLASS: Record<GlyphCategory, number> = { base: 1, ligature: 2, mark: 3, component: 4 };
export const CLASS_GLYPH_CATEGORY: Record<number, GlyphCategory> = { 1: "base", 2: "ligature", 3: "mark", 4: "component" };
const CATEGORIES_IN_ORDER: readonly GlyphCategory[] = ["base", "ligature", "mark", "component"];

/** Characters that programs take for marks where a font does not say. */
export const isMarkCharacter = (codepoint: number): boolean => codepoint >= 0 && codepoint <= 0x10ffff && /\p{Mn}/u.test(String.fromCodePoint(codepoint));

/** Explicit glyph classes declared by `GlyphClassDef` inside `rawFeaHeader`. */
export function declaredGlyphCategories(rawFeaHeader?: string): Map<string, GlyphCategory> {
  const out = new Map<string, GlyphCategory>();
  const body = /\bGlyphClassDef([^;]*);/.exec(rawFeaHeader ?? "")?.[1];
  if (!body) return out;
  const groups = body.split(",");
  for (let i = 0; i < CATEGORIES_IN_ORDER.length; i++) {
    const names = groups[i]?.match(/[^\s[\]]+/g) ?? [];
    for (const name of names) out.set(name, CATEGORIES_IN_ORDER[i]);
  }
  return out;
}

/** Resolved OpenType GDEF category: explicit `table GDEF` wins, then `glyph.category`, then anchor/Unicode inference. */
export function glyphCategoryOf(
  glyph: Pick<GlyphData, "name" | "unicode" | "anchors" | "category">,
  declared?: ReadonlyMap<string, GlyphCategory>
): GlyphCategory | undefined {
  const fromFea = declared?.get(glyph.name);
  if (fromFea !== undefined) return fromFea;
  if (glyph.category !== undefined) return glyph.category;
  return undefined;
}

/** Whether a glyph is a mark according to `table GDEF`, `glyph.category`, `_` anchors, or Unicode Mn. */
export function isMarkGlyph(
  glyph: Pick<GlyphData, "name" | "unicode" | "anchors" | "category">,
  declared?: ReadonlyMap<string, GlyphCategory>
): boolean {
  const explicit = glyphCategoryOf(glyph, declared);
  if (explicit !== undefined) return explicit === "mark";
  return Boolean(glyph.anchors?.some((anchor) => anchor.name.startsWith("_")) || (typeof glyph.unicode === "number" && isMarkCharacter(glyph.unicode)));
}

/** The marks of a font: explicit `GlyphClassDef`, `glyph.category`, `_` anchors, and combining characters. */
export function markGlyphs({ glyphs, rawFeaHeader }: Pick<FontProject, "glyphs" | "rawFeaHeader">): ReadonlySet<string> {
  const declared = declaredGlyphCategories(rawFeaHeader);
  const marks = new Set<string>();
  for (const glyph of Object.values(glyphs)) {
    if (isMarkGlyph(glyph, declared)) marks.add(glyph.name);
  }
  return marks;
}

/**
 * The kerning as lookups that do not get in each other's way: that between
 * letters, for which marks are not there, and that with a mark on either side.
 * It is as ufo2ft and Glyphs write the kern feature.
 */
export function kerningParts(project: Pick<FontProject, "glyphs" | "kerning" | "kerningClasses" | "rawFeaHeader">): KerningPart[] {
  const kerning = project.kerning ?? [];
  const kerningClasses = project.kerningClasses ?? { left: {}, right: {} };
  const marks = markGlyphs(project);
  const same = (name: string) => name;
  if (marks.size === 0) return [{ kerning, kerningClasses, ignoresMarks: false, originOf: same }];

  const origins = new Map<string, string>();
  const [letters, others]: [KerningClasses, KerningClasses] = [{ left: {}, right: {} }, { left: {}, right: {} }];
  /** What stands for a side of a pair where it is a letter, and where it is a mark. */
  const sides = { left: new Map<string, { letter?: string; mark?: string }>(), right: new Map<string, { letter?: string; mark?: string }>() };
  for (const side of ["left", "right"] as const) {
    for (const [name, members] of Object.entries(kerningClasses[side] ?? {})) {
      const own = members.filter((glyph) => marks.has(glyph));
      if (own.length === 0) {
        letters[side][name] = members;
        others[side][name] = members;
        continue;
      }
      const rest = members.filter((glyph) => !marks.has(glyph));
      const ofMarks = `${name}_marks`;
      const ofLetters = `${name}_letters`;
      origins.set(ofMarks, name).set(ofLetters, name);
      others[side][ofMarks] = own;
      if (rest.length > 0) {
        letters[side][name] = rest;
        others[side][ofLetters] = rest;
      }
      sides[side].set(name, { ...(rest.length > 0 && { letter: ofLetters }), mark: ofMarks });
    }
  }
  const partsOf = (side: "left" | "right", name: string) => sides[side].get(name) ?? (marks.has(name) ? { mark: name } : { letter: name });
  const [withoutMarks, withMarks]: [KerningPair[], KerningPair[]] = [[], []];
  for (const pair of kerning) {
    const [left, right] = [partsOf("left", pair.left), partsOf("right", pair.right)];
    if (left.letter && right.letter) withoutMarks.push(pair);
    if (left.mark && right.letter) withMarks.push({ ...pair, left: left.mark });
    if (right.mark) for (const name of [left.letter, left.mark]) if (name) withMarks.push({ ...pair, left: name, right: right.mark });
  }
  const originOf = (name: string) => origins.get(name) ?? name;
  return [
    { kerning: withoutMarks, kerningClasses: letters, ignoresMarks: true, originOf },
    { kerning: withMarks, kerningClasses: others, ignoresMarks: false, originOf },
  ].filter((part) => part.kerning.length > 0);
}
