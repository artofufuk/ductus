/** The parts of a rule: glyph items, marked glyphs and the context around them. */
import type { ChainRule, Context } from "../otl/chain.js";
import type { ValueRecord } from "../otl/values.js";
import type { LookupBuilder } from "./builder.js";
import type { Diagnostics, Outcome } from "./diagnostics.js";
import { skipDeviceTable, type GlyphScope, type Parsed } from "./glyphs.js";
import { integer, type Token } from "./lexer.js";
import type { LayoutTable } from "./lookups.js";
import type { Statement } from "./statements.js";

/** What rule compilers share. */
export interface FeaContext {
  readonly glyphs: GlyphScope;
  readonly builder: LookupBuilder;
  readonly diagnostics: Diagnostics;
  /** Features whose positioning the caller builds from project data. */
  readonly positioningFromData: ReadonlySet<string>;
}

/** One position of a rule: a glyph or class, marked with `'` or not. */
export interface Item {
  glyphs: string[];
  marked: boolean;
  /** Lookups called at a marked position. */
  lookups: string[];
  /** Value record after a marked glyph in contextual positioning. */
  value?: ValueRecord;
}

export interface ItemContext {
  backtrack: Item[];
  input: Item[];
  lookahead: Item[];
}

/** A value record: a number (the x or y advance), named valueRecordDef, <NULL>, or <x-placement y-placement x-advance y-advance [4 device tables]>. */
export function valueRecord(tokens: Token[], at: number, vertical = false, ctx?: FeaContext, rule?: Statement): Parsed<ValueRecord> | null {
  const token = tokens[at];
  if (!token) return null;
  const advance = integer(token);
  if (advance !== null) return { value: vertical ? [0, 0, 0, advance] : [0, 0, advance, 0], next: at + 1 };
  const named = ctx?.glyphs.valueRecordDefs.get(token.text);
  if (named) return { value: [...named], next: at + 1 };
  if (token.text !== "<") return null;
  if (tokens[at + 1]?.text === "NULL" && tokens[at + 2]?.text === ">") return { value: [0, 0, 0, 0], next: at + 3 };
  const fields = tokens.slice(at + 1, at + 5).map(integer);
  if (fields.length < 4 || fields.includes(null)) return null;
  let next = at + 5;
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
  return { value: fields as ValueRecord, next: next + 1 };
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

