/**
 * Cursive, mark-to-base, mark-to-ligature and mark-to-mark attachment, as
 * feaLib's add_cursive_pos and add_mark_*_pos build them: every mark of a
 * class the rule names joins the lookup with its markClass anchor, and a later
 * rule replaces a base's anchor for a class (or a ligature's anchors, or a
 * glyph's entry and exit).
 */
import type { Anchor } from "../otl/anchors.js";
import type { Scope } from "./builder.js";
import type { FeaContext } from "./context.js";
import type { Outcome } from "./diagnostics.js";
import type { GlyphScope } from "./glyphs.js";
import type { Token } from "./lexer.js";
import type { AnchorsByClass, MarkRecords } from "./lookups.js";
import type { Statement } from "./statements.js";

const LOOKUP_KINDS = { base: "markbase", mark: "markmark", ligature: "marklig" } as const;
type MarkTarget = keyof typeof LOOKUP_KINDS;

/** `pos KEYWORD ...` rules this module compiles. */
export function isAttachment(keyword: string | undefined): keyword is MarkTarget | "cursive" {
  return keyword === "base" || keyword === "mark" || keyword === "ligature" || keyword === "cursive";
}

export function attachmentRule(ctx: FeaContext, scope: Scope, rule: Statement, keyword: MarkTarget | "cursive", at: number): Outcome {
  const target = ctx.glyphs.names(rule.tokens, at);
  if (!target) return "unsupported";
  return keyword === "cursive"
    ? cursiveRule(ctx, scope, rule, target.value, target.next)
    : markRule(ctx, scope, rule, keyword, target.value, target.next);
}

/** `pos cursive a <anchor 0 0> <anchor 500 0>;` */
function cursiveRule(ctx: FeaContext, scope: Scope, rule: Statement, names: string[], at: number): Outcome {
  const entry = ctx.glyphs.anchor(rule.tokens, at, rule);
  if (!entry) return "unsupported";
  const exit = ctx.glyphs.anchor(rule.tokens, entry.next, rule);
  if (exit?.next !== rule.tokens.length) return "unsupported";
  const ids = ctx.glyphs.nonEmptyIds(names, rule);
  if (!ids) return "done";
  const lookup = ctx.builder.lookupFor(scope, "cursive");
  if (!lookup) return "unsupported";
  for (const id of ids) lookup.attachments.set(id, [entry.value, exit.value]);
  return "done";
}

/**
 * `[<anchor> mark @CLASS]*` from `at` on, and for a ligature more of them
 * after each `ligComponent`. As in feaLib, one list names a mark class once.
 */
function parseComponents(glyphs: GlyphScope, t: Token[], at: number, ligature: boolean, rule?: Statement): AnchorsByClass[] | null {
  const components: AnchorsByClass[] = [new Map()];
  let i = at;
  while (i < t.length) {
    if (ligature && t[i].text === "ligComponent") {
      components.push(new Map());
      i++;
      continue;
    }
    const anchor = glyphs.anchor(t, i, rule);
    if (!anchor) return null;
    i = anchor.next;
    if (t[i]?.text !== "mark") {
      if (ligature && anchor.value === null) continue; // a component with no anchor
      return null;
    }
    const cls = t[i + 1]?.text;
    const component = components[components.length - 1];
    if (cls === undefined || !glyphs.markClasses.has(cls) || component.has(cls)) return null;
    component.set(cls, anchor.value);
    i += 2;
  }
  return ligature || components[0].size > 0 ? components : null;
}

/** `pos base a <anchor 250 500> mark @TOP;`, `pos mark ...` and `pos ligature ...` */
function markRule(ctx: FeaContext, scope: Scope, rule: Statement, keyword: MarkTarget, names: string[], at: number): Outcome {
  const components = parseComponents(ctx.glyphs, rule.tokens, at, keyword === "ligature", rule);
  if (!components) return "unsupported";
  const ids = ctx.glyphs.nonEmptyIds(names, rule);
  if (!ids) return "done";
  const classes = new Set(components.flatMap((component) => [...component.keys()]));
  const marks = marksOf(ctx, [...classes], rule);
  if (!marks) return "done";
  const lookup = ctx.builder.lookupFor(scope, LOOKUP_KINDS[keyword]);
  if (!lookup) return "unsupported";

  // feaLib: a glyph cannot be in two mark classes of one lookup.
  for (const { id, cls } of marks) {
    const other = lookup.marks.get(id)?.cls ?? cls;
    if (other === cls) continue;
    ctx.diagnostics.warn(rule, `puts a mark in two mark classes of one lookup (${other} and ${cls}); rule skipped`, "GPOS");
    return "unsupported";
  }
  addMarks(lookup.marks, marks);
  for (const id of ids) {
    if (lookup.kind === "marklig") {
      lookup.ligatures.set(id, components);
      continue;
    }
    const anchors: AnchorsByClass = lookup.bases.get(id) ?? new Map();
    for (const [cls, anchor] of components[0]) anchors.set(cls, anchor);
    lookup.bases.set(id, anchors);
  }
  return "done";
}

interface Mark {
  id: number;
  cls: string;
  anchor: Anchor;
}

/** The marks of `classes`; null when the rule was dropped with a warning. */
function marksOf(ctx: FeaContext, classes: string[], rule: Statement): Mark[] | null {
  const marks: Mark[] = [];
  for (const cls of classes) {
    const { glyphs, anchors } = ctx.glyphs.markClasses.get(cls)!;
    const kept = glyphs.filter((name) => !ctx.glyphs.isOmitted(name));
    const ids = ctx.glyphs.ids(kept, rule);
    if (!ids) return null;
    ids.forEach((id, k) => marks.push({ id, cls, anchor: anchors.get(kept[k])! }));
  }
  return marks;
}

function addMarks(into: MarkRecords, marks: Mark[]): void {
  for (const { id, cls, anchor } of marks) if (!into.has(id)) into.set(id, { cls, anchor });
}
