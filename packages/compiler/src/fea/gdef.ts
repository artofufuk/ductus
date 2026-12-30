/** GDEF glyph classes: declared by a `table GDEF` block, or inferred from the rules. */
import { GLYPH_CLASS } from "../otl/gdef.js";
import type { Outcome } from "./diagnostics.js";
import type { GlyphScope } from "./glyphs.js";
import type { Lookup } from "./lookups.js";
import type { Statement } from "./statements.js";

/** Glyph -> glyph class. */
export type GlyphClasses = Map<number, number>;

/** Glyph -> contour attachment point indices. */
export type AttachPoints = Map<number, number[]>;

/** `Attach <glyph|class> <pointIndex> [<pointIndex> ...];`. Adds to `attach`. */
export function attachDef(glyphs: GlyphScope, statement: Statement, attach: AttachPoints): Outcome {
  const t = statement.tokens;
  if (statement.block || t[0]?.text !== "Attach" || t.length < 3) return "unsupported";
  const target = glyphs.idSet(t, 1);
  if (!target || target.next >= t.length) return "unsupported";
  const points: number[] = [];
  for (let i = target.next; i < t.length; i++) {
    const pt = Number(t[i].text);
    if (!Number.isInteger(pt) || pt < 0 || pt > 0xffff) return "unsupported";
    points.push(pt);
  }
  for (const gid of target.value) {
    const merged = new Set([...(attach.get(gid) ?? []), ...points]);
    attach.set(gid, [...merged].sort((a, b) => a - b));
  }
  return "done";
}

/**
 * `GlyphClassDef [bases], [ligatures], [marks], [components];`, each of which
 * may be left empty. Adds to `classes`.
 */
export function glyphClassDef(glyphs: GlyphScope, statement: Statement, classes: GlyphClasses): Outcome {
  const t = statement.tokens;
  if (statement.block || t[0]?.text !== "GlyphClassDef") return "unsupported"; // LigatureCaretByPos and the like
  const assigned: GlyphClasses = new Map();
  let i = 1;
  for (const cls of Object.values(GLYPH_CLASS)) {
    if (cls > 1 && t[i++]?.text !== ",") return "unsupported";
    if (!t[i] || t[i].text === ",") continue;
    if (t[i].text !== "[" && !t[i].text.startsWith("@")) return "unsupported"; // a class, not a glyph name
    const set = glyphs.idSet(t, i);
    if (!set) return "unsupported";
    for (const gid of set.value) {
      // feaLib refuses a glyph in two classes.
      if ((assigned.get(gid) ?? classes.get(gid) ?? cls) !== cls) return "unsupported";
      assigned.set(gid, cls);
    }
    i = set.next;
  }
  if (i !== t.length) return "unsupported";
  for (const [gid, cls] of assigned) classes.set(gid, cls);
  return "done";
}

/**
 * Glyph classes as feaLib infers them without a GlyphClassDef: from the
 * attachment lookups in order, then every glyph of a mark class is a mark.
 */
export function inferGlyphClasses(positioning: Lookup[], markGlyphs: Iterable<number>): GlyphClasses {
  const classes: GlyphClasses = new Map();
  const assign = (glyphs: Iterable<number>, cls: number) => {
    for (const gid of glyphs) classes.set(gid, cls);
  };
  for (const lookup of positioning) {
    switch (lookup.kind) {
      case "markbase":
        assign(lookup.bases.keys(), GLYPH_CLASS.base);
        break;
      case "marklig":
        assign(lookup.ligatures.keys(), GLYPH_CLASS.ligature);
        break;
      case "markmark":
        assign(lookup.bases.keys(), GLYPH_CLASS.mark);
        break;
      default:
        continue;
    }
    assign(lookup.marks.keys(), GLYPH_CLASS.mark);
  }
  assign(markGlyphs, GLYPH_CLASS.mark);
  return classes;
}
