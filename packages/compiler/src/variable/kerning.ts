/** Kerning that differs between masters. */
import type { FontMaster, FontProject, KerningClasses, KerningPair } from "@ductus/shared";
import type { VariationModel } from "./model.js";
import type { VariationRows } from "./variation-rows.js";

const keyOf = (left: string, right: string) => `${left}\0${right}`;

/** The kerning of a master: that of the project for the default one, else its own, or null for one that has none. */
export function masterKerning(project: FontProject, master: FontMaster, isDefault: boolean): KerningPair[] | null {
  return isDefault ? (project.kerning ?? []) : (master.kerning ?? null);
}

/**
 * What a pair is kerned by in `kerning`, which may not have it itself: a pair
 * of glyphs then has the value of their classes.
 */
export function resolvedKerning(kerning: readonly KerningPair[], { left, right }: KerningClasses): (first: string, second: string) => number {
  const values = new Map(kerning.map((pair) => [keyOf(pair.left, pair.right), pair.value]));
  const classesOf = (groups: Record<string, string[]>) => {
    const byGlyph = new Map<string, string>();
    for (const [name, members] of Object.entries(groups)) for (const glyph of members) if (!byGlyph.has(glyph)) byGlyph.set(glyph, name);
    return byGlyph;
  };
  const [leftClass, rightClass] = [classesOf(left), classesOf(right)];
  return (first, second) => {
    const [firstClass, secondClass] = [leftClass.get(first), rightClass.get(second)];
    for (const [a, b] of [[first, second], [first, secondClass], [firstClass, second], [firstClass, secondClass]]) {
      const value = a !== undefined && b !== undefined ? values.get(keyOf(a, b)) : undefined;
      if (value !== undefined) return value;
    }
    return 0;
  };
}

export interface VaryingKerning {
  /** Every pair that some master has, with the values of the default master. */
  kerning: KerningPair[];
  /** The VariationIndex of a pair that varies. */
  indexOf(left: string, right: string): number | undefined;
}

/** Undefined when all masters have the same kerning. Values are rounded as the static compiler rounds them. */
export function varyingKerning(project: FontProject, defaultIndex: number, model: VariationModel, rows: VariationRows): VaryingKerning | undefined {
  const { masters } = project;
  if (!masters.some(({ kerning }, i) => i !== defaultIndex && kerning !== undefined)) return undefined;
  const classes = project.kerningClasses ?? { left: {}, right: {} };
  const own = masters.map((master, i) => masterKerning(project, master, i === defaultIndex));
  const resolve = own.map((kerning) => kerning && resolvedKerning(kerning, classes));
  const pairs = new Map<string, KerningPair>();
  for (const kerning of [own[defaultIndex], ...own]) {
    for (const pair of kerning ?? []) if (!pairs.has(keyOf(pair.left, pair.right))) pairs.set(keyOf(pair.left, pair.right), pair);
  }
  const indexes = new Map<string, number>();
  const kerning = [...pairs].map(([key, pair]): KerningPair => {
    const values = resolve.map((valueOf) => valueOf && { value: Math.round(valueOf(pair.left, pair.right)) });
    const { model: sub, items } = model.subModel(values);
    if (items.some(({ value }) => value !== items[0].value)) indexes.set(key, rows.add(sub.regionDeltas(items.map(({ value }) => value))));
    return { ...pair, value: values[defaultIndex]!.value };
  });
  if (indexes.size === 0) return undefined;
  return { kerning, indexOf: (left, right) => indexes.get(keyOf(left, right)) };
}
