/** The parts of a rule: glyph items, marked glyphs and the context around them. */
import type { ChainRule, Context } from "../otl/chain.js";
import type { ValueRecord, ValueVariation } from "../otl/values.js";
import type { RegionDelta } from "../variable/model.js";
import type { LookupBuilder } from "./builder.js";
import type { Diagnostics, Outcome } from "./diagnostics.js";
import { skipDeviceTable, valueRecordNamed, type GlyphScope, type Parsed } from "./glyphs.js";
import type { LayoutAxis } from "./index.js";
import { type Token } from "./lexer.js";
import type { LayoutTable } from "./lookups.js";
import type { Statement } from "./statements.js";
import { parseNumberOrScalar } from "./variable-scalar.js";

/** What rule compilers share. */
export interface FeaContext {
  readonly glyphs: GlyphScope;
  readonly builder: LookupBuilder;
  readonly diagnostics: Diagnostics;
  /** Features whose positioning the caller builds from project data. */
  readonly positioningFromData: ReadonlySet<string>;
  readonly axes?: readonly LayoutAxis[] | undefined;
  readonly addScalarDeltas?: ((deltas: RegionDelta[]) => number) | undefined;
}

/** One position of a rule: a glyph or class, marked with `'` or not. */
export interface Item {
  glyphs: string[];
  marked: boolean;
  /** Lookups called at a marked position. */
  lookups: string[];
  /** Value record after a marked glyph in contextual positioning. */
  value?: ValueRecord;
  vary?: ValueVariation;
}

export interface ItemContext {
  backtrack: Item[];
  input: Item[];
  lookahead: Item[];
}

/** A value record: a number (the x or y advance), variable scalar, named valueRecordDef (`NAME` or `<NAME>`), <NULL>, or <x y xAdv yAdv [4 device tables]>. */
export function valueRecord(
  tokens: Token[],
  at: number,
  vertical = false,
  ctx?: FeaContext,
  rule?: Statement
): (Parsed<ValueRecord> & { vary?: ValueVariation }) | null {
  const token = tokens[at];
  if (!token) return null;
  const scalarAdv = parseNumberOrScalar(tokens, at, ctx?.axes, ctx?.diagnostics, rule);
  if (scalarAdv) {
    const fieldIdx = vertical ? 3 : 2;
    const vary: ValueVariation | undefined =
      scalarAdv.scalar?.deltas.length && ctx?.addScalarDeltas ? { [fieldIdx]: ctx.addScalarDeltas(scalarAdv.scalar.deltas) } : undefined;
    return {
      value: vertical ? [0, 0, 0, scalarAdv.num] : [0, 0, scalarAdv.num, 0],
      ...(vary && { vary }),
      next: scalarAdv.next,
    };
  }
  const named = valueRecordNamed(token.text, at + 1, ctx?.glyphs);
  if (named) return named;
  if (token.text !== "<") return null;
  if (tokens[at + 1]?.text === "NULL" && tokens[at + 2]?.text === ">") return { value: [0, 0, 0, 0], next: at + 3 };
  const inBrackets = tokens[at + 2]?.text === ">" ? valueRecordNamed(tokens[at + 1]?.text, at + 3, ctx?.glyphs) : null;
  if (inBrackets) return inBrackets;
  const fields: ValueRecord = [0, 0, 0, 0];
  let vary: ValueVariation | undefined;
  let next = at + 1;
  for (const fieldIdx of [0, 1, 2, 3] as const) {
    const parsed = parseNumberOrScalar(tokens, next, ctx?.axes, ctx?.diagnostics, rule);
    if (!parsed) return null;
    fields[fieldIdx] = parsed.num;
    if (parsed.scalar?.deltas.length && ctx?.addScalarDeltas) {
      vary = { ...vary, [fieldIdx]: ctx.addScalarDeltas(parsed.scalar.deltas) };
    }
    next = parsed.next;
  }
  if (tokens[next]?.text === "<" && tokens[next + 1]?.text === "device") {
    for (let k = 0; k < 4; k++) {
      const after = skipDeviceTable(tokens, next);
      if (after === null) return null;
      next = after;
    }
    if (ctx && rule) {
      ctx.diagnostics.warn(rule, "omitted device table pixel adjustments and kept design-unit values", "GPOS");
    }
  }
  if (tokens[next]?.text !== ">") return null;
  return { value: fields, ...(vary && { vary }), next: next + 1 };
}

/** The glyph items between `at` and `stop`; null on anything else. `values` allows value records after marked glyphs. */
export function parseItems(glyphs: GlyphScope, tokens: Token[], at: number, stop: number, values = false, vertical = false, ctx?: FeaContext, rule?: Statement): Item[] | null {
  const items: Item[] = [];
  let i = at;
  while (i < stop) {
    const names = glyphs.names(tokens, i);
    if (!names || names.next > stop) return null;
    const item: Item = { glyphs: names.value, marked: false, lookups: [] };
    i = names.next;
    if (i < stop && tokens[i].text === "'") {
      item.marked = true;
      i++;
      const value = values && i < stop ? valueRecord(tokens, i, vertical, ctx, rule) : null;
      if (value && value.next <= stop) {
        item.value = value.value;
        if (value.vary) item.vary = value.vary;
        i = value.next;
      }
    }
    while (i < stop && tokens[i].text === "lookup") {
      if (!item.marked || i + 1 >= stop) return null;
      item.lookups.push(tokens[i + 1].text);
      i += 2;
    }
    items.push(item);
  }
  return items;
}

/** Splits items around their one run of marked glyphs; null when there is none or more than one. */
export function splitContext(items: Item[]): ItemContext | null {
  const first = items.findIndex((x) => x.marked);
  if (first < 0) return null;
  let end = first + 1;
  while (end < items.length && items[end].marked) end++;
  if (items.slice(end).some((x) => x.marked)) return null;
  return { backtrack: items.slice(0, first), input: items.slice(first, end), lookahead: items.slice(end) };
}

function glyphSets(ctx: FeaContext, items: Item[], rule: Statement): number[][] | null {
  const out: number[][] = [];
  for (const item of items) {
    const ids = ctx.glyphs.nonEmptyIds(item.glyphs, rule);
    if (!ids) return null;
    out.push(ids);
  }
  return out;
}

/** The context as glyph IDs; null when the rule was dropped with a warning. */
export function resolveContext(ctx: FeaContext, context: ItemContext, rule: Statement): Context | null {
  // Every part is resolved before giving up, so that each one's problem is reported.
  const backtrack = glyphSets(ctx, context.backtrack, rule);
  const input = glyphSets(ctx, context.input, rule);
  const lookahead = glyphSets(ctx, context.lookahead, rule);
  return backtrack && input && lookahead ? { backtrack, input, lookahead } : null;
}

/** The lookups `lookup NAME` calls at the marked positions; null when one is not a lookup of `table`. */
export function calledLookups(builder: LookupBuilder, input: Item[], table: LayoutTable): ChainRule["lookups"] | null {
  const calls: ChainRule["lookups"] = [];
  for (const [at, item] of input.entries()) {
    for (const name of item.lookups) {
      const target = builder.named.get(name);
      if (target?.table !== table) return null;
      calls.push({ at, lookup: target.index });
    }
  }
  return calls;
}

/** `ignore sub ...;` and `ignore pos ...;`: contexts, separated by commas, in which later rules do not apply. */
export function ignoreContexts(ctx: FeaContext, rule: Statement, start: number): ChainRule[] | Outcome {
  const t = rule.tokens;
  const rules: ChainRule[] = [];
  let from = start;
  for (let i = start; i <= t.length; i++) {
    if (i < t.length && t[i].text !== ",") continue;
    const items = parseItems(ctx.glyphs, t, from, i);
    if (items && items.length > 0 && !items.some((x) => x.marked)) items[0].marked = true;
    const context = items && splitContext(items);
    if (!context || items.some((x) => x.lookups.length > 0)) return "unsupported";
    const resolved = resolveContext(ctx, context, rule);
    if (!resolved) return "done";
    rules.push({ ...resolved, lookups: [] });
    from = i + 1;
  }
  return rules;
}

