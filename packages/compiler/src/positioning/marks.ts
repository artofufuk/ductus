/** Mark attachment from glyph anchors, as generateFeatures() writes the mark and mkmk features. */
import type { GlyphAnchor } from "@ductus/shared";
import type { CompiledGlyph } from "../glyphs/extents.js";
import type { Anchor, AnchorVariation } from "../otl/anchors.js";
import { encodeMarkAttachment } from "../otl/attachment.js";
import { encodeCoverageList } from "../otl/coverage.js";
import { GLYPH_CLASS } from "../otl/gdef.js";

/**
 * Anchor coordinates and kerning that vary between the masters of a variable
 * font. Each varying value points at a row (a VariationIndex) of the
 * ItemVariationStore that GDEF carries, as fontTools varLib writes them.
 */
export interface LayoutVariations {
  anchorIndices?: ((glyph: string, anchor: string) => AnchorVariation | undefined) | undefined;
  /** For a pair as the project's kerning names it. */
  kerningIndex?: ((left: string, right: string) => number | undefined) | undefined;
  /** The ItemVariationStore for GDEF. */
  varStore: Uint8Array;
}

/** An anchor named `_x` makes its glyph a mark of class x. */
const isMarkAnchor = (anchor: GlyphAnchor) => anchor.name.startsWith("_");

/** Class -> glyph -> anchor. */
type AnchorsByClass = Map<string, Map<number, Anchor>>;

function record(into: AnchorsByClass, cls: string, gid: number, anchor: Anchor): void {
  const glyphs = into.get(cls) ?? new Map<number, Anchor>();
  into.set(cls, glyphs.set(gid, anchor));
}

/** Puts each class in the first group in which none of its marks has another class. */
function groupClasses(classes: string[], marks: AnchorsByClass): string[][] {
  const groups: { classes: string[]; marks: Set<number> }[] = [];
  for (const cls of classes) {
    const gids = [...marks.get(cls)!.keys()];
    let group = groups.find((g) => !gids.some((gid) => g.marks.has(gid)));
    if (!group) groups.push((group = { classes: [], marks: new Set() }));
    group.classes.push(cls);
    for (const gid of gids) group.marks.add(gid);
  }
  return groups.map((g) => g.classes);
}

/** The anchors that marks attach with, and those of the bases, or of the marks that other marks go on. */
function anchorsOf(glyphs: CompiledGlyph[], target: "base" | "mark", variations?: LayoutVariations): { marks: AnchorsByClass; bases: AnchorsByClass; usable: string[] } {
  const marks: AnchorsByClass = new Map();
  const bases: AnchorsByClass = new Map();
  for (const { gid, name, glyph } of glyphs) {
    const anchors = glyph.anchors ?? [];
    const isMark = anchors.some(isMarkAnchor);
    for (const source of anchors) {
      const vary = variations?.anchorIndices?.(name, source.name);
      const anchor: Anchor = { x: source.x, y: source.y, ...(vary && { vary }) };
      if (isMarkAnchor(source)) {
        if (source.name !== "_") record(marks, source.name.slice(1), gid, anchor);
      } else if (isMark === (target === "mark")) {
        record(bases, source.name, gid, anchor);
      }
    }
  }
  return { marks, bases, usable: [...marks.keys()].filter((cls) => bases.has(cls)).sort() };
}

function subtablesOf(classes: string[], marks: AnchorsByClass, bases: AnchorsByClass): Uint8Array[] {
  const byGid = (a: { gid: number }, b: { gid: number }) => a.gid - b.gid;
  const markRows = classes.flatMap((name, cls) => [...marks.get(name)!].map(([gid, anchor]) => ({ gid, cls, anchor })));
  const baseGids = new Set(classes.flatMap((name) => [...bases.get(name)!.keys()]));
  const baseRows = [...baseGids].map((gid) => ({ gid, anchors: classes.map((name) => bases.get(name)!.get(gid) ?? null) }));
  return encodeMarkAttachment(classes.length, markRows.sort(byGid), baseRows.sort(byGid), encodeCoverageList);
}

/** MarkBasePos subtables: an anchor `x` on a glyph without `_` anchors is where marks of class x attach. */
export function markSubtables(glyphs: CompiledGlyph[], variations?: LayoutVariations): Uint8Array[] {
  const { marks, bases, usable } = anchorsOf(glyphs, "base", variations);
  return groupClasses(usable, marks).flatMap((classes) => subtablesOf(classes, marks, bases));
}

/**
 * MarkMarkPos lookups, one for each class. They see no marks but those of the
 * class and those that it goes on, so that a dot below does not keep an accent
 * from the one that it belongs on. `known` are filtering sets that the font has.
 */
export function markLookups(glyphs: CompiledGlyph[], known: number[][], variations?: LayoutVariations): { lookups: { subtables: Uint8Array[]; filterSet: number }[]; filterSets: number[][] } {
  const { marks, bases, usable } = anchorsOf(glyphs, "mark", variations);
  const filterSets = [...known];
  const lookups = usable.map((cls) => {
    const seen = [...new Set([...marks.get(cls)!.keys(), ...bases.get(cls)!.keys()])].sort((a, b) => a - b);
    let filterSet = filterSets.findIndex((set) => set.join() === seen.join());
    if (filterSet < 0) filterSet = filterSets.push(seen) - 1;
    return { subtables: subtablesOf([cls], marks, bases), filterSet };
  });
  return { lookups, filterSets };
}

/** GDEF glyph classes that anchors imply: marks, ligatures (`f_i`, or anchors such as `top_2`) and bases. */
export function glyphClassesFromAnchors(glyphs: CompiledGlyph[]): Map<number, number> {
  const classes = new Map<number, number>();
  for (const { gid, name, glyph } of glyphs) {
    const anchors = glyph.anchors ?? [];
    if (anchors.length === 0) continue;
    const isLigature = anchors.some((a) => /_\d+$/.test(a.name)) || (name.includes("_") && !name.startsWith("_"));
    classes.set(gid, anchors.some(isMarkAnchor) ? GLYPH_CLASS.mark : isLigature ? GLYPH_CLASS.ligature : GLYPH_CLASS.base);
  }
  return classes;
}
