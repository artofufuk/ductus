/** Pair positioning from the project's kerning: glyph and class pairs, as UFO kerning groups them. */
import type { FontProject } from "@ductus/shared";
import { encodeCoverageList } from "../otl/coverage.js";
import { encodeClassMatrix, encodeGlyphPairs, type PairValue } from "../otl/pairs.js";
import { X_ADVANCE, X_ADVANCE_DEVICE } from "../otl/values.js";

/** The kerning groups of one side, by name. */
class KerningGroups {
  private readonly members = new Map<string, number[]>();

  constructor(
    groups: Record<string, string[]>,
    private readonly prefixes: string[],
    glyphIds: ReadonlyMap<string, number>
  ) {
    for (const [name, glyphs] of Object.entries(groups)) {
      this.members.set(name, glyphs.flatMap((glyph) => glyphIds.get(glyph) ?? []));
    }
  }

  /** Whether `name` is a group, defined or not. */
  has(name: string): boolean {
    return this.members.has(name) || this.prefixes.some((prefix) => name.startsWith(prefix));
  }

  /** Members the font has. */
  glyphs(name: string): number[] {
    return this.members.get(name) ?? [];
  }

  /** Numbers the groups in `names` from 1, in name order; a glyph is in the first group that has it. */
  classes(names: Set<string>): { ids: Map<string, number>; byGlyph: Map<number, number> } {
    const ids = new Map([...names].sort().map((name, i) => [name, i + 1]));
    const byGlyph = new Map<number, number>();
    for (const [name, id] of ids) {
      for (const gid of this.glyphs(name)) if (!byGlyph.has(gid)) byGlyph.set(gid, id);
    }
    return { ids, byGlyph };
  }
}

/** A pair of glyph or class IDs as one number. */
const idPair = (left: number, right: number) => left * 0x10000 + right;

/** Kerning values as they stand on a pair's first glyph; pairs of the same value share one, as there can be many. */
function advances(): (value: number, vary?: number) => PairValue {
  const known = new Map<number, PairValue>();
  return (value, vary) => {
    if (vary !== undefined) return { format: X_ADVANCE | X_ADVANCE_DEVICE, v: [0, 0, value, 0], vary };
    let made = known.get(value);
    if (!made) known.set(value, (made = { format: X_ADVANCE, v: [0, 0, value, 0] }));
    return made;
  };
}

export interface KerningSubtables {
  subtables: Uint8Array[];
  /** Pairs of glyphs, and pairs of classes that are not zero. */
  pairCount: number;
}

/**
 * PairPos subtables: glyph pairs, which are exceptions to the class kerning
 * that follows them. A pair of glyphs wins over a glyph and a class, and that
 * over a class and a glyph.
 */
export function kerningSubtables(
  project: FontProject,
  glyphIds: ReadonlyMap<string, number>,
  variationIndex?: (left: string, right: string) => number | undefined
): KerningSubtables {
  const left = new KerningGroups(project.kerningClasses?.left ?? {}, ["@MMK_L_", "public.kern1."], glyphIds);
  const right = new KerningGroups(project.kerningClasses?.right ?? {}, ["@MMK_R_", "public.kern2."], glyphIds);
  const pairs = (project.kerning ?? []).map((pair) => ({
    left: pair.left,
    right: pair.right,
    value: Math.round(pair.value),
    vary: variationIndex?.(pair.left, pair.right),
    exception: pair.exception ?? false,
    leftGroup: left.has(pair.left),
    rightGroup: right.has(pair.right),
  }));

  const classPairs = pairs.filter(
    (p) => p.leftGroup && p.rightGroup && (p.value !== 0 || p.vary !== undefined) && left.glyphs(p.left).length > 0 && right.glyphs(p.right).length > 0
  );
  const class1 = left.classes(new Set(classPairs.map((p) => p.left)));
  const class2 = right.classes(new Set(classPairs.map((p) => p.right)));
  const cells = new Map(classPairs.map((p) => [idPair(class1.ids.get(p.left)!, class2.ids.get(p.right)!), p]));

  const explicit = new Map<number, { first: number; second: number; value: number; vary: number | undefined; exception: boolean }>();
  const glyphsOf = (name: string, group: KerningGroups | null) => {
    if (group) return group.glyphs(name);
    const gid = glyphIds.get(name);
    return gid === undefined ? [] : [gid];
  };
  const addExplicit = (leftGroup: boolean, rightGroup: boolean) => {
    for (const pair of pairs) {
      if (pair.leftGroup !== leftGroup || pair.rightGroup !== rightGroup) continue;
      const { value, vary, exception } = pair;
      for (const first of glyphsOf(pair.left, leftGroup ? left : null)) {
        for (const second of glyphsOf(pair.right, rightGroup ? right : null)) {
          explicit.set(idPair(first, second), { first, second, value, vary, exception });
        }
      }
    }
  };
  addExplicit(true, false);
  addExplicit(false, true);
  addExplicit(false, false);
  // A pair of zero matters only as an exception, marked or to a class pair.
  const glyphPairs = [...explicit.values()].filter(
    ({ first, second, value, vary, exception }) =>
      value !== 0 || vary !== undefined || exception || cells.has(idPair(class1.byGlyph.get(first) ?? 0, class2.byGlyph.get(second) ?? 0))
  );

  const advance = advances();
  const subtables = [
    ...encodeGlyphPairs(glyphPairs.map(({ first, second, value, vary }) => ({ first, second, v1: advance(value, vary), v2: null })), encodeCoverageList),
    ...encodeClassMatrix(
      {
        class1: class1.byGlyph,
        class2: class2.byGlyph,
        class2Count: class2.ids.size + 1,
        cell: (c1, c2) => {
          const pair = cells.get(idPair(c1, c2));
          return { v1: advance(pair?.value ?? 0, pair?.vary), v2: null };
        },
        f1: classPairs.some(({ vary }) => vary !== undefined) ? X_ADVANCE | X_ADVANCE_DEVICE : X_ADVANCE,
        f2: 0,
      },
      encodeCoverageList
    ),
  ];
  return { subtables, pairCount: glyphPairs.length + cells.size };
}
