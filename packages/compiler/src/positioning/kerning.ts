/** Pair positioning from the project's kerning: glyph and class pairs, as UFO kerning groups them. */
import type { FontProject, KerningPair } from "@ductus/shared";
import { encodeCoverageList } from "../otl/coverage.js";
import { encodeClassMatrix, encodeGlyphPairs, pairValue, type PairValues } from "../otl/pairs.js";
import { X_ADVANCE } from "../otl/values.js";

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

const advance = (value: number): PairValues => ({ v1: pairValue([0, 0, value, 0]), v2: null });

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
export function kerningSubtables(project: FontProject, glyphIds: ReadonlyMap<string, number>): KerningSubtables {
  const left = new KerningGroups(project.kerningClasses?.left ?? {}, ["@MMK_L_", "public.kern1."], glyphIds);
  const right = new KerningGroups(project.kerningClasses?.right ?? {}, ["@MMK_R_", "public.kern2."], glyphIds);
  const pairs = (project.kerning ?? []).map((pair) => ({
    ...pair,
    value: Math.round(pair.value),
    leftGroup: left.has(pair.left),
    rightGroup: right.has(pair.right),
  }));

  const classPairs = pairs.filter(
    (p) => p.leftGroup && p.rightGroup && p.value !== 0 && left.glyphs(p.left).length > 0 && right.glyphs(p.right).length > 0
  );
  const class1 = left.classes(new Set(classPairs.map((p) => p.left)));
  const class2 = right.classes(new Set(classPairs.map((p) => p.right)));
  const cellKey = (c1: number | undefined, c2: number | undefined) => `${c1},${c2}`;
  const cells = new Map(classPairs.map((p) => [cellKey(class1.ids.get(p.left), class2.ids.get(p.right)), p.value]));

  const explicit = new Map<string, { first: number; second: number; pair: KerningPair }>();
  const single = (name: string) => glyphIds.get(name) ?? [];
  const addExplicit = (leftGroup: boolean, rightGroup: boolean) => {
    for (const pair of pairs) {
      if (pair.leftGroup !== leftGroup || pair.rightGroup !== rightGroup) continue;
      const firsts = [leftGroup ? left.glyphs(pair.left) : single(pair.left)].flat();
      const seconds = [rightGroup ? right.glyphs(pair.right) : single(pair.right)].flat();
      for (const first of firsts) for (const second of seconds) explicit.set(`${first},${second}`, { first, second, pair });
    }
  };
  addExplicit(true, false);
  addExplicit(false, true);
  addExplicit(false, false);
  // A pair of zero matters only as an exception, marked or to a class pair.
  const glyphPairs = [...explicit.values()].filter(
    ({ first, second, pair }) => pair.value !== 0 || pair.exception || cells.has(cellKey(class1.byGlyph.get(first), class2.byGlyph.get(second)))
  );

  const subtables = [
    ...encodeGlyphPairs(glyphPairs.map(({ first, second, pair }) => ({ first, second, ...advance(pair.value) })), encodeCoverageList),
    ...encodeClassMatrix(
      {
        class1: class1.byGlyph,
        class2: class2.byGlyph,
        class2Count: class2.ids.size + 1,
        cell: (c1, c2) => advance(cells.get(cellKey(c1, c2)) ?? 0),
        f1: X_ADVANCE,
        f2: 0,
      },
      encodeCoverageList
    ),
  ];
  return { subtables, pairCount: glyphPairs.length + cells.size };
}
