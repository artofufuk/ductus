/** Mark attachment from glyph anchors, as generateFeatures() writes the mark and mkmk features. */
import type { GlyphAnchor, GlyphData } from "@ductus/shared";
import type { CompiledGlyph } from "../glyphs/extents.js";
import type { Anchor, AnchorVariation } from "../otl/anchors.js";
import { encodeCursive, encodeMarkAttachment, encodeMarkLigature } from "../otl/attachment.js";
import { encodeCoverageList } from "../otl/coverage.js";
import { GLYPH_CLASS } from "../otl/gdef.js";
import type { RegionDelta } from "../variable/model.js";
import { GLYPH_CATEGORY_CLASS } from "./kerning-parts.js";

/**
 * Anchor coordinates and kerning that vary between the masters of a variable
 * font. Each varying value points at a row (a VariationIndex) of the
 * ItemVariationStore that GDEF carries, as fontTools varLib writes them.
 */
export interface LayoutVariations {
  anchorIndices?: ((glyph: string, anchor: string) => AnchorVariation | undefined) | undefined;
  /** For a pair as the project's kerning names it. */
  kerningIndex?: ((left: string, right: string) => number | undefined) | undefined;
  /** For a pair as the project's vertical kerning names it. */
  verticalKerningIndex?: ((left: string, right: string) => number | undefined) | undefined;
  /** The ItemVariationStore for GDEF, or encoded lazily via `encodeVarStore`. */
  varStore?: Uint8Array | undefined;
  /** Encodes the shared ItemVariationStore after FEA variable scalars have registered rows. */
  encodeVarStore?: (() => Uint8Array | undefined) | undefined;
  /** Registers FEA variable scalar deltas into the shared ItemVariationStore. */
  addScalarDeltas?: ((deltas: RegionDelta[]) => number) | undefined;
}

/** An anchor named `_x` makes its glyph a mark of class x. */
const isMarkAnchor = (anchor: GlyphAnchor) => anchor.name.startsWith("_");
const isMarkForAttachment = (glyph: Pick<GlyphData, "anchors" | "category">): boolean =>
  glyph.category !== undefined ? glyph.category === "mark" : (glyph.anchors ?? []).some(isMarkAnchor);
const LIGATURE_ANCHOR = /^([^_].*)_(\d+)$/;

/** Parses `top_2` into `["top", 1]` (0-based component index), or null for non-ligature anchors. */
export function ligatureAnchorPart(name: string): [base: string, component: number] | null {
  const match = LIGATURE_ANCHOR.exec(name);
  if (!match) return null;
  const index = Number(match[2]);
  return index >= 1 ? [match[1], index - 1] : null;
}

/** Number of components implied by a glyph name such as `f_i`, `lam_alef-ar` or `lam-ar_alef-ar.fina`. */
export function ligatureComponentCount(name: string, maxAnchorIndex: number): number {
  const stem = name.split(".")[0];
  const parts = stem.startsWith("_") ? 1 : stem.split("_").filter(Boolean).length;
  return Math.max(parts, maxAnchorIndex);
}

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
    const isMark = isMarkForAttachment(glyph);
    for (const source of anchors) {
      const vary = variations?.anchorIndices?.(name, source.name);
      const anchor: Anchor = { x: source.x, y: source.y, ...(vary && { vary }) };
      if (isMarkAnchor(source)) {
        if (source.name !== "_") record(marks, source.name.slice(1), gid, anchor);
      } else if (isMark === (target === "mark") && ligatureAnchorPart(source.name) === null && source.name !== "entry" && source.name !== "exit") {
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
 * MarkLigPos subtables for glyphs with numbered ligature anchors such as
 * `top_1`, `top_2`. `letters` says how many the rules of the font turn into a
 * ligature: a mark on one without an anchor must not go to another letter.
 */
export function ligatureSubtables(glyphs: CompiledGlyph[], letters: ReadonlyMap<number, number>, variations?: LayoutVariations): Uint8Array[] {
  const marks: AnchorsByClass = new Map();
  const ligatures = new Map<number, { name: string; count: number; byClass: Map<string, Map<number, Anchor>> }>();
  const usedClasses = new Set<string>();
  for (const { gid, name, glyph } of glyphs) {
    const anchors = glyph.anchors ?? [];
    if (isMarkForAttachment(glyph)) {
      for (const source of anchors) {
        if (!isMarkAnchor(source) || source.name === "_") continue;
        const vary = variations?.anchorIndices?.(name, source.name);
        record(marks, source.name.slice(1), gid, { x: source.x, y: source.y, ...(vary && { vary }) });
      }
      continue;
    }
    let maxIdx = 0;
    const parts: { cls: string; component: number; anchor: Anchor }[] = [];
    for (const source of anchors) {
      const part = ligatureAnchorPart(source.name);
      if (!part) continue;
      const [cls, component] = part;
      maxIdx = Math.max(maxIdx, component + 1);
      const vary = variations?.anchorIndices?.(name, source.name);
      parts.push({ cls, component, anchor: { x: source.x, y: source.y, ...(vary && { vary }) } });
    }
    if (parts.length === 0) continue;
    const byClass = new Map<string, Map<number, Anchor>>();
    for (const { cls, component, anchor } of parts) {
      usedClasses.add(cls);
      let compMap = byClass.get(cls);
      if (!compMap) {
        compMap = new Map();
        byClass.set(cls, compMap);
      }
      compMap.set(component, anchor);
    }
    ligatures.set(gid, { name, count: Math.max(ligatureComponentCount(name, maxIdx), letters.get(gid) ?? 0), byClass });
  }
  const usable = [...marks.keys()].filter((cls) => usedClasses.has(cls)).sort();
  if (usable.length === 0 || ligatures.size === 0) return [];
  const byGid = (a: { gid: number }, b: { gid: number }) => a.gid - b.gid;
  return groupClasses(usable, marks).flatMap((classes) => {
    const markRows = classes.flatMap((clsName, cls) => [...marks.get(clsName)!].map(([gid, anchor]) => ({ gid, cls, anchor }))).sort(byGid);
    const ligRows = [...ligatures]
      .filter(([, entry]) => classes.some((clsName) => entry.byClass.has(clsName)))
      .map(([gid, { count, byClass }]) => ({
        gid,
        components: Array.from({ length: count }, (_, component) => classes.map((clsName) => byClass.get(clsName)?.get(component) ?? null)),
      }))
      .sort(byGid);
    return encodeMarkLigature(classes.length, markRows, ligRows);
  });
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

const RTL_CURSIVE_RE = /\p{Script=Arabic}|\p{Script=Syriac}|\p{Script=Hebrew}|\p{Script=Nko}|\p{Script=Adlam}|\p{Script=Hanifi_Rohingya}|\p{Script=Thaana}/u;

/**
 * CursivePos subtables from `entry` and `exit` anchors on non-mark glyphs, for
 * each direction of writing: it says which of two letters moves to the other.
 */
export function cursiveSubtables(glyphs: CompiledGlyph[], variations?: LayoutVariations): { subtables: Uint8Array[]; isRtl: boolean }[] {
  const rows: { gid: number; entry: Anchor | null; exit: Anchor | null; isRtl: boolean }[] = [];
  for (const { gid, name, glyph } of glyphs) {
    const anchors = glyph.anchors ?? [];
    if (isMarkForAttachment(glyph)) continue;
    const entrySrc = anchors.find((a) => a.name === "entry");
    const exitSrc = anchors.find((a) => a.name === "exit");
    if (!entrySrc && !exitSrc) continue;
    const toAnchor = (src: GlyphAnchor | undefined): Anchor | null => {
      if (!src) return null;
      const vary = variations?.anchorIndices?.(name, src.name);
      return { x: src.x, y: src.y, ...(vary && { vary }) };
    };
    const cp = glyph.unicode;
    const isRtl = /-(?:ar|syr|syrc|he|heb|nko|adlm|rohg)(?:\.|$)/i.test(name) || /^uni(?:06|07[0-7]|05[9A-Fa-f])/i.test(name) || (typeof cp === "number" && RTL_CURSIVE_RE.test(String.fromCodePoint(cp)));
    rows.push({ gid, entry: toAnchor(entrySrc), exit: toAnchor(exitSrc), isRtl });
  }
  rows.sort((a, b) => a.gid - b.gid);
  return [true, false].flatMap((isRtl) => {
    const own = rows.filter((row) => row.isRtl === isRtl);
    return own.length > 0 ? [{ subtables: encodeCursive(own), isRtl }] : [];
  });
}

/** GDEF glyph classes that anchors imply: marks, ligatures (`f_i`, or anchors such as `top_2`) and bases. */
export function glyphClassesFromAnchors(glyphs: CompiledGlyph[]): Map<number, number> {
  const classes = new Map<number, number>();
  for (const { gid, name, glyph } of glyphs) {
    const anchors = glyph.anchors ?? [];
    if (glyph.category !== undefined) {
      classes.set(gid, GLYPH_CATEGORY_CLASS[glyph.category]);
      continue;
    }
    if (anchors.length === 0) continue;
    const isLigature = anchors.some((a) => /_\d+$/.test(a.name)) || (name.includes("_") && !name.startsWith("_"));
    classes.set(gid, anchors.some(isMarkAnchor) ? GLYPH_CLASS.mark : isLigature ? GLYPH_CLASS.ligature : GLYPH_CLASS.base);
  }
  return classes;
}
