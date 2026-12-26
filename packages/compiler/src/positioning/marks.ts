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

/**
 * MarkBasePos subtables, or MarkMarkPos subtables for `target` "mark". An
 * anchor `x` on a glyph without `_` anchors is a base attachment point; on a
 * mark glyph it is where other marks of class x attach.
 */
export function markSubtables(glyphs: CompiledGlyph[], target: "base" | "mark", variations?: LayoutVariations): Uint8Array[] {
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

  const byGid = (a: { gid: number }, b: { gid: number }) => a.gid - b.gid;
  const usable = [...marks.keys()].filter((cls) => bases.has(cls)).sort();
  return groupClasses(usable, marks).flatMap((classes) => {
    const markRows = classes.flatMap((name, cls) => [...marks.get(name)!].map(([gid, anchor]) => ({ gid, cls, anchor })));
    const baseGids = new Set(classes.flatMap((name) => [...bases.get(name)!.keys()]));
    const baseRows = [...baseGids].map((gid) => ({ gid, anchors: classes.map((name) => bases.get(name)!.get(gid) ?? null) }));
    return encodeMarkAttachment(classes.length, markRows.sort(byGid), baseRows.sort(byGid), encodeCoverageList);
  });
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
