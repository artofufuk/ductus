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

const classIndexCache = new WeakMap<Record<string, string[]>, Map<string, string>>();
const pairIndexCache = new WeakMap<readonly KerningPair[], Map<string, number>>();

/** The first class on one side that has each glyph. */
export function classIndexOf(classes: Record<string, string[]>): ReadonlyMap<string, string> {
  const known = classIndexCache.get(classes);
  if (known) return known;
  const index = new Map<string, string>();
  for (const [name, members] of Object.entries(classes)) {
    for (const glyph of members) {
      if (!index.has(glyph)) index.set(glyph, name);
    }
  }
  classIndexCache.set(classes, index);
  return index;
}

function pairIndexOf(kerning: readonly KerningPair[]): Map<string, number> {
  let index = pairIndexCache.get(kerning);
  if (index) return index;
  index = new Map();
  for (const pair of kerning) index.set(`${pair.left}\0${pair.right}`, pair.value);
  pairIndexCache.set(kerning, index);
  return index;
}

export function classOfGlyph(project: FontProject, side: "left" | "right", glyphName: string): string | null {
  return classIndexOf(project.kerningClasses[side]).get(glyphName) ?? null;
}

export type KerningSource = "glyph-glyph" | "glyph-class" | "class-glyph" | "class-class" | "none";

export function getKerningValue(project: FontProject, left: string, right: string, masterId?: string): { value: number; source: KerningSource } {
  const kerning = masterId === undefined ? project.kerning : kerningOfMaster(project, masterId);
  const index = pairIndexOf(kerning);
  const leftGlyph = isLeftClass(left) ? null : left;
  const rightGlyph = isRightClass(right) ? null : right;
  const leftClass = leftGlyph === null ? left : classOfGlyph(project, "left", left);
  const rightClass = rightGlyph === null ? right : classOfGlyph(project, "right", right);
  const lookups: [KerningSource, string | null, string | null][] = [
    ["glyph-glyph", leftGlyph, rightGlyph],
    ["glyph-class", leftGlyph, rightClass],
    ["class-glyph", leftClass, rightGlyph],
    ["class-class", leftClass, rightClass],
  ];
  for (const [source, first, second] of lookups) {
    if (first === null || second === null) continue;
    const value = index.get(`${first}\0${second}`);
    if (value !== undefined) return { value, source };
  }
  return { value: 0, source: "none" };
}

/**
 * Sets a pair, or removes it with a value of 0. For a master other than the
 * default one this starts its own kerning, from the values it had without.
 * With `keepsZero` a value of 0 stays, as an exception to the classes needs it.
 */
export function setKerningPair(project: FontProject, left: string, right: string, value: number, masterId?: string, keepsZero = false): FontProject {
  return setKerningPairs(project, [{ left, right, value }], masterId, keepsZero);
}

/** The same for many pairs in one round. Of two for the same letters the later one counts. */
export function setKerningPairs(project: FontProject, edits: readonly KerningPair[], masterId?: string, keepsZero = false): FontProject {
  if (edits.length === 0) return project;
  const last = new Map(edits.map((edit) => [`${edit.left}\0${edit.right}`, edit]));
  const withPairs = (kerning: readonly KerningPair[]) => {
    const next = kerning.filter(({ left, right }) => !last.has(`${left}\0${right}`));
    // The index goes on to the new list with the pairs that are others: a key that is held down would build it anew each time
    const index = pairIndexCache.get(kerning);
    if (index) {
      pairIndexCache.delete(kerning);
      pairIndexCache.set(next, index);
    }
    for (const edit of edits) {
      const { left, right, value } = edit;
      const key = `${left}\0${right}`;
      if (last.get(key) !== edit) continue;
      if (value === 0 && !keepsZero) index?.delete(key);
      else {
        next.push({ left, right, value, exception: !isLeftClass(left) || !isRightClass(right) });
        index?.set(key, value);
      }
    }
    return next;
  };
  if (masterId === undefined || masterId === defaultMasterId(project)) return { ...project, kerning: withPairs(project.kerning) };
  const masters = project.masters.map((master) => (master.id === masterId ? { ...master, kerning: withPairs(master.kerning ?? kerningOfMaster(project, master.id)) } : master));
  return { ...project, masters };
}

/** The pair that an edit of these two letters is meant for: that of their classes, unless they have one of their own. */
export function kernedPair(project: FontProject, left: string, right: string, masterId?: string): { left: string; right: string; isException: boolean; hasClass: boolean } {
  const leftClass = isLeftClass(left) ? left : classOfGlyph(project, "left", left);
  const rightClass = isRightClass(right) ? right : classOfGlyph(project, "right", right);
  const hasClass = (leftClass !== null && leftClass !== left) || (rightClass !== null && rightClass !== right);
  const { source } = getKerningValue(project, left, right, masterId);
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
    ...(project.verticalKerning && { verticalKerning: remaining(project.verticalKerning) }),
    masters: project.masters.map((master) => {
      if (!master.kerning && !master.verticalKerning) return master;
      return { ...master, ...(master.kerning && { kerning: remaining(master.kerning) }), ...(master.verticalKerning && { verticalKerning: remaining(master.verticalKerning) }) };
    }),
  };
}

/** Reads the resolved vertical kerning value for a glyph/class pair in a master. */
export function getVerticalKerningValue(project: FontProject, left: string, right: string, masterId?: string): { value: number; source: KerningSource } {
  const master = masterId === undefined ? undefined : project.masters.find((m) => m.id === masterId);
  const pairs = master?.verticalKerning ?? project.verticalKerning ?? [];
  const classes = project.verticalKerningClasses ?? { left: {}, right: {} };
  const index = pairIndexOf(pairs);
  const leftGlyph = isLeftClass(left) ? null : left;
  const rightGlyph = isRightClass(right) ? null : right;
  const leftClass = leftGlyph === null ? left : (classIndexOf(classes.left).get(left) ?? null);
  const rightClass = rightGlyph === null ? right : (classIndexOf(classes.right).get(right) ?? null);
  const lookups: [KerningSource, string | null, string | null][] = [
    ["glyph-glyph", leftGlyph, rightGlyph],
    ["glyph-class", leftGlyph, rightClass],
    ["class-glyph", leftClass, rightGlyph],
    ["class-class", leftClass, rightClass],
  ];
  for (const [source, first, second] of lookups) {
    if (first === null || second === null) continue;
    const value = index.get(`${first}\0${second}`);
    if (value !== undefined) return { value, source };
  }
  return { value: 0, source: "none" };
}

/** Sets or removes a vertical kerning pair in the default or specified master. */
export function setVerticalKerningPair(project: FontProject, left: string, right: string, value: number, masterId?: string, keepsZero = false): FontProject {
  return setVerticalKerningPairs(project, [{ left, right, value }], masterId, keepsZero);
}

/** Applies multiple vertical kerning pair edits in one immutable update. */
export function setVerticalKerningPairs(project: FontProject, edits: readonly KerningPair[], masterId?: string, keepsZero = false): FontProject {
  if (edits.length === 0) return project;
  const last = new Map(edits.map((edit) => [`${edit.left}\0${edit.right}`, edit]));
  const withPairs = (pairs: readonly KerningPair[]) => {
    const next = pairs.filter(({ left, right }) => !last.has(`${left}\0${right}`));
    for (const edit of edits) {
      const key = `${edit.left}\0${edit.right}`;
      if (last.get(key) !== edit) continue;
      if (edit.value === 0 && !keepsZero) continue;
      next.push({ left: edit.left, right: edit.right, value: edit.value, exception: !isLeftClass(edit.left) || !isRightClass(edit.right) });
    }
    return next;
  };
  if (masterId === undefined || masterId === defaultMasterId(project)) {
    return { ...project, verticalKerning: withPairs(project.verticalKerning ?? []) };
  }
  const masters = project.masters.map((master) =>
    master.id === masterId
      ? { ...master, verticalKerning: withPairs(master.verticalKerning ?? project.verticalKerning ?? []) }
      : master
  );
  return { ...project, masters };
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
