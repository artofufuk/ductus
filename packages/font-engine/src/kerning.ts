/** Kerning pairs and classes. */
import type { FontProject, KerningPair } from "@ductus/shared";
import { kerningOfMaster } from "./interpolation/instance.js";
import { defaultMasterId } from "./interpolation/masters.js";

export function isLeftClass(name: string): boolean {
  return name.startsWith("@MMK_L_") || name.startsWith("public.kern1.");
}

export function isRightClass(name: string): boolean {
  return name.startsWith("@MMK_R_") || name.startsWith("public.kern2.");
}

export function classOfGlyph(project: FontProject, side: "left" | "right", glyphName: string): string | null {
  const classes = Object.entries(project.kerningClasses[side]);
  return classes.find(([, members]) => members.includes(glyphName))?.[0] ?? null;
}

export type KerningSource = "glyph-glyph" | "glyph-class" | "class-glyph" | "class-class" | "none";

type KerningValue = { value: number; source: KerningSource };
type PairLookup = (left: string, right: string) => number | undefined;

function resolvePair(left: string, right: string, leftClass: string | null, rightClass: string | null, lookup: PairLookup): KerningValue {
  const leftGlyph = !isLeftClass(left);
  const rightGlyph = !isRightClass(right);
  const direct = leftGlyph && rightGlyph ? lookup(left, right) : undefined;
  if (direct !== undefined) return { value: direct, source: "glyph-glyph" };
  const second = leftGlyph && rightClass !== null ? lookup(left, rightClass) : undefined;
  if (second !== undefined) return { value: second, source: "glyph-class" };
  const first = leftClass !== null && rightGlyph ? lookup(leftClass, right) : undefined;
  if (first !== undefined) return { value: first, source: "class-glyph" };
  const both = leftClass !== null && rightClass !== null ? lookup(leftClass, rightClass) : undefined;
  return both !== undefined ? { value: both, source: "class-class" } : { value: 0, source: "none" };
}

/** The first class on this side that has each glyph, as in classOfGlyph. */
export function classesByGlyph(groups: Record<string, string[]>): Map<string, string> {
  const byGlyph = new Map<string, string>();
  for (const [name, members] of Object.entries(groups)) {
    for (const member of members) if (!byGlyph.has(member)) byGlyph.set(member, name);
  }
  return byGlyph;
}

/** Look up many pairs in one snapshot. Do not retain indexes across edits or master changes. */
export function createKerningLookup(project: FontProject, masterId?: string): (left: string, right: string) => KerningValue {
  const pairs = masterId === undefined ? project.kerning : kerningOfMaster(project, masterId);
  if (!pairs.length) return () => ({ value: 0, source: "none" });
  const rows = new Map<string, Map<string, number>>();
  for (const { left, right, value } of pairs) {
    let row = rows.get(left);
    if (!row) rows.set(left, (row = new Map()));
    row.set(right, value);
  }
  const leftClasses = classesByGlyph(project.kerningClasses.left);
  const rightClasses = classesByGlyph(project.kerningClasses.right);
  const lookup: PairLookup = (left, right) => rows.get(left)?.get(right);
  return (left, right) => resolvePair(left, right,
    isLeftClass(left) ? left : leftClasses.get(left) ?? null,
    isRightClass(right) ? right : rightClasses.get(right) ?? null,
    lookup);
}

/** A single pair needs no index. Of two entries for the same pair, the later one counts. */
function singlePair(project: FontProject, left: string, right: string, masterId?: string) {
  const kerning = masterId === undefined ? project.kerning : kerningOfMaster(project, masterId);
  const leftClass = isLeftClass(left) ? left : classOfGlyph(project, "left", left);
  const rightClass = isRightClass(right) ? right : classOfGlyph(project, "right", right);
  const result = resolvePair(left, right, leftClass, rightClass, (a, b) => {
    for (let i = kerning.length - 1; i >= 0; i--) {
      const pair = kerning[i];
      if (pair.left === a && pair.right === b) return pair.value;
    }
    return undefined;
  });
  return { leftClass, rightClass, result };
}

export function getKerningValue(project: FontProject, left: string, right: string, masterId?: string): KerningValue {
  return singlePair(project, left, right, masterId).result;
}

/**
 * Sets a pair, or removes it with a value of 0. For a master other than the
 * default one this starts its own kerning, from the values it had without.
 * With `keepsZero` a value of 0 stays, as an exception to the classes needs it.
 */
export function setKerningPair(project: FontProject, left: string, right: string, value: number, masterId?: string, keepsZero = false): FontProject {
  return setKerningPairs(project, [{ left, right, value }], masterId, keepsZero);
}

/** As successive setKerningPair calls, retaining the order of the last edits. */
export function setKerningPairs(project: FontProject, edits: readonly KerningPair[], masterId?: string, keepsZero = false): FontProject {
  if (edits.length === 0) return project;
  const last = new Map<string, Map<string, number>>();
  edits.forEach(({ left, right }, i) => {
    let row = last.get(left);
    if (!row) last.set(left, (row = new Map()));
    row.set(right, i);
  });
  const withPairs = (kerning: readonly KerningPair[]) => {
    const result = kerning.filter(({ left, right }) => !last.get(left)?.has(right));
    edits.forEach(({ left, right, value }, i) => {
      if (last.get(left)?.get(right) !== i || (value === 0 && !keepsZero)) return;
      result.push({ left, right, value, exception: !isLeftClass(left) || !isRightClass(right) });
    });
    return result;
  };
  if (masterId === undefined || masterId === defaultMasterId(project)) return { ...project, kerning: withPairs(project.kerning) };
  const masters = project.masters.map((master) => (master.id === masterId ? { ...master, kerning: withPairs(master.kerning ?? kerningOfMaster(project, master.id)) } : master));
  return { ...project, masters };
}

/** The pair that an edit of these two letters is meant for: that of their classes, unless they have one of their own. */
export function kernedPair(project: FontProject, left: string, right: string, masterId?: string): { left: string; right: string; isException: boolean; hasClass: boolean } {
  const { leftClass, rightClass, result: { source } } = singlePair(project, left, right, masterId);
  const hasClass = (leftClass !== null && leftClass !== left) || (rightClass !== null && rightClass !== right);
  const isException = hasClass && source === "glyph-glyph" && !isLeftClass(left) && !isRightClass(right);
  if (isException || !hasClass) return { left, right, isException, hasClass };
  return { left: leftClass ?? left, right: rightClass ?? right, isException, hasClass };
}

/** Kerns two letters, and with them those of their classes. */
export function kernPair(project: FontProject, left: string, right: string, value: number, masterId?: string): FontProject {
  const pair = kernedPair(project, left, right, masterId);
  return setKerningPair(project, pair.left, pair.right, value, masterId, pair.isException);
}

/** Gives two letters a value of their own, apart from their classes, or takes it away again. */
export function setKerningException(project: FontProject, left: string, right: string, isException: boolean, masterId?: string): FontProject {
  if (kernedPair(project, left, right, masterId).isException === isException) return project;
  return isException
    ? setKerningPair(project, left, right, getKerningValue(project, left, right, masterId).value, masterId, true)
    : setKerningPair(project, left, right, 0, masterId);
}

/** Takes a class away, with the pairs that name it. */
export function removeKerningClass(project: FontProject, side: "left" | "right", className: string): FontProject {
  const { [className]: _gone, ...classes } = project.kerningClasses[side];
  return { ...withoutKerningOf(project, [className]), kerningClasses: { ...project.kerningClasses, [side]: classes } };
}

/** Leaves out the pairs of glyphs that are gone, in every master. */
export function withoutKerningOf(project: FontProject, glyphNames: Iterable<string>): FontProject {
  const gone = new Set(glyphNames);
  const remaining = (kerning: KerningPair[]) => (kerning.some(({ left, right }) => gone.has(left) || gone.has(right)) ? kerning.filter(({ left, right }) => !gone.has(left) && !gone.has(right)) : kerning);
  return {
    ...project,
    kerning: remaining(project.kerning),
    masters: project.masters.map((master) => (master.kerning ? { ...master, kerning: remaining(master.kerning) } : master)),
  };
}

/**
 * Expands class-based and glyph-based kerning into flat glyph-level pairs.
 * Resolution priority: glyph-glyph > glyph-class > class-glyph > class-class.
 * Returns non-zero pairs only.
 */
export function flattenKerning({ kerning, kerningClasses }: FontProject): { left: string; right: string; value: number }[] {
  const resolved = new Map<string, { left: string; right: string; value: number; priority: number }>();
  for (const pair of kerning) {
    const leftClass = isLeftClass(pair.left);
    const rightClass = isRightClass(pair.right);
    const priority = (leftClass ? 0 : 2) + (rightClass ? 0 : 1);
    const lefts = leftClass ? (kerningClasses.left[pair.left] ?? []) : [pair.left];
    const rights = rightClass ? (kerningClasses.right[pair.right] ?? []) : [pair.right];
    for (const left of lefts) {
      for (const right of rights) {
        const key = `${left}\0${right}`;
        if (priority >= (resolved.get(key)?.priority ?? 0)) resolved.set(key, { left, right, value: pair.value, priority });
      }
    }
  }
  return [...resolved.values()].filter(({ value }) => value !== 0).map(({ left, right, value }) => ({ left, right, value }));
}

/** Makes `glyphNames` the members of a class, and takes them out of the other classes on that side. */
export function setGlyphClass(project: FontProject, side: "left" | "right", className: string, glyphNames: string[]): FontProject {
  const members = new Set(glyphNames);
  const classes = Object.entries(project.kerningClasses[side])
    .filter(([name]) => name !== className)
    .map(([name, others]) => [name, others.filter((glyph) => !members.has(glyph))] as const);
  const nonEmpty = [...classes, [className, [...members]] as const].filter(([, glyphs]) => glyphs.length > 0);
  return { ...project, kerningClasses: { ...project.kerningClasses, [side]: Object.fromEntries(nonEmpty) } };
}
