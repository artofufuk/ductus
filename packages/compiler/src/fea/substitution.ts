/** `sub` and `rsub` rules. */
import type { LookupBuilder, Scope } from "./builder.js";
import { calledLookups, parseItems, resolveContext, splitContext, type FeaContext, type Item, type ItemContext } from "./context.js";
import type { Outcome } from "./diagnostics.js";
import type { GlyphScope } from "./glyphs.js";
import type { Token } from "./lexer.js";
import type { ChainSubstLookup, Substitution, SubstLookup } from "./lookups.js";
import type { Statement } from "./statements.js";
import type { ChainRule } from "../otl/chain.js";

/** Classes in a ligature's components multiply out; an expansion past this is a mistake, not a font. */
const MAX_LIGATURE_EXPANSION = 10_000;

const findWord = (tokens: Token[], word: string) => tokens.findIndex((t) => t.text === word);
const sameSequence = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const keyOf = (input: number[]) => input.join(",");

export function substitutionRule(ctx: FeaContext, scope: Scope, rule: Statement): Outcome {
  const t = rule.tokens;
  const from = findWord(t, "from");
  if (from >= 0) return alternateRule(ctx, scope, rule, from);

  const by = findWord(t, "by");
  const items = parseItems(ctx.glyphs, t, 1, by < 0 ? t.length : by);
  if (!items || items.length === 0) return "unsupported";
  const outputs = by < 0 ? [] : parseOutputs(ctx.glyphs, t, by + 1);
  if (!outputs) return "unsupported";
  if (by >= 0 && outputs.length !== 1) return multipleRule(ctx, scope, rule, items, outputs);

  // Undefined in a rule that only calls lookups.
  const output: string[] | undefined = outputs[0];
  if (items.some((x) => x.marked)) return contextualRule(ctx, scope, rule, items, output);
  if (!output || items.some((x) => x.lookups.length > 0)) return "unsupported";
  const input = items.map((x) => x.glyphs);
  return input.length === 1 ? singleRule(ctx, scope, rule, input[0], output) : ligatureRule(ctx, scope, rule, input, output);
}

/** The glyphs or classes after `by`; none for `by NULL`. */
function parseOutputs(glyphs: GlyphScope, tokens: Token[], at: number): string[][] | null {
  if (at === tokens.length - 1 && tokens[at].text === "NULL") return [];
  const outputs: string[][] = [];
  while (at < tokens.length) {
    const names = glyphs.names(tokens, at);
    if (!names) return null;
    outputs.push(names.value);
    at = names.next;
  }
  return outputs;
}

/**
 * Whether a lookup can take one more rule, as feaLib's
 * AnySubstBuilder.can_add_mapping decides: single substitutions mix with
 * either, but a lookup does not hold both ligatures and multiple
 * substitutions.
 */
function accepts(added: "single" | "ligature" | "multiple") {
  return (lookup: SubstLookup): boolean => {
    if (added === "single") return true;
    for (const { input, output } of lookup.rules.values()) {
      if (added === "ligature" ? output.length !== 1 : input.length > 1) return false;
    }
    return true;
  };
}

/** Adds a rule; the first one stands when two give different outputs. `names` is the input as written. */
function add(ctx: FeaContext, lookup: SubstLookup, { input, output }: Substitution, names: string, rule: Statement): void {
  const key = keyOf(input);
  const earlier = lookup.rules.get(key);
  if (!earlier) lookup.rules.set(key, { input, output });
  else if (!sameSequence(earlier.output, output)) {
    ctx.diagnostics.warn(rule, `substitutes '${names}' twice in one lookup; kept the first rule`, "GSUB");
  }
}

/** `sub a by b;`, `sub [a b] by c;`, `sub [a b] by [c d];` */
function singleRule(ctx: FeaContext, scope: Scope, rule: Statement, from: string[], to: string[]): Outcome {
  if (to.length !== 1 && to.length !== from.length) return "unsupported";
  const pairs: { input: number; output: number; name: string }[] = [];
  from.forEach((name, k) => {
    const input = ctx.glyphs.id(name, rule);
    const output = ctx.glyphs.id(to.length === 1 ? to[0] : to[k], rule);
    if (input !== null && output !== null) pairs.push({ input, output, name });
  });
  if (pairs.length === 0) return "done";
  const lookup = ctx.builder.lookupFor(scope, "subst", accepts("single"));
  if (!lookup) return "unsupported";
  for (const { input, output, name } of pairs) add(ctx, lookup, { input: [input], output: [output] }, name, rule);
  return "done";
}

/** A ligature's input with classes multiplied out: a glyph sequence each, and its names for messages. */
interface Sequence {
  ids: number[];
  names: string[];
}

/** The ligature glyph and its input sequences, or the outcome of a rule that has none. */
function ligature(ctx: FeaContext, rule: Statement, input: string[][], to: string[]): { glyph: number; sequences: Sequence[] } | Outcome {
  if (to.length !== 1) return "unsupported";
  const glyph = ctx.glyphs.id(to[0], rule);
  if (glyph === null) return "done";
  const count = input.reduce((n, options) => n * options.length, 1);
  if (count > MAX_LIGATURE_EXPANSION) {
    ctx.diagnostics.warn(rule, `expands to ${count} ligatures (limit ${MAX_LIGATURE_EXPANSION}); rule not compiled`, "GSUB");
    return "unsupported";
  }
  const sequences = expand(ctx.glyphs, rule, input);
  return sequences ? { glyph, sequences } : "done";
}

/** Null when a glyph is unknown, or a subset left out every option of a component. */
function expand(glyphs: GlyphScope, rule: Statement, input: string[][]): Sequence[] | null {
  let sequences: Sequence[] = [{ ids: [], names: [] }];
  for (const options of input) {
    const present = options.filter((name) => !glyphs.isOmitted(name));
    if (present.length === 0) return null;
    const next: Sequence[] = [];
    for (const name of present) {
      const id = glyphs.id(name, rule);
      if (id === null) return null;
      for (const s of sequences) next.push({ ids: [...s.ids, id], names: [...s.names, name] });
    }
    sequences = next;
  }
  return sequences;
}

/** `sub f i by f_i;` */
function ligatureRule(ctx: FeaContext, scope: Scope, rule: Statement, input: string[][], to: string[]): Outcome {
  const result = ligature(ctx, rule, input, to);
  if (typeof result === "string") return result;
  const lookup = ctx.builder.lookupFor(scope, "subst", accepts("ligature"));
  if (!lookup) return "unsupported";
  for (const { ids, names } of result.sequences) add(ctx, lookup, { input: ids, output: [result.glyph] }, names.join(" "), rule);
  return "done";
}

/** `sub a by b c;`, `sub [a b] by NULL;`, `sub [a b] by [c d] x;` and their contextual forms. */
function multipleRule(ctx: FeaContext, scope: Scope, rule: Statement, items: Item[], outputs: string[][]): Outcome {
  if (items.some((x) => x.lookups.length > 0)) return "unsupported";
  const expandFor = (from: string[], ruleOutputs: string[][]): Substitution[] | null | "done" => {
    if (ruleOutputs.length === 0) {
      const pairs: Substitution[] = [];
      for (const name of from) {
        if (ctx.glyphs.isOmitted(name)) continue;
        const input = ctx.glyphs.id(name, rule);
        if (input === null) return "done";
        pairs.push({ input: [input], output: [] });
      }
      return pairs;
    }
    if (ruleOutputs.some((slot) => slot.length !== 1 && slot.length !== from.length)) return null;
    const pairs: Substitution[] = [];
    for (let k = 0; k < from.length; k++) {
      const name = from[k];
      if (ctx.glyphs.isOmitted(name)) continue;
      const input = ctx.glyphs.id(name, rule);
      if (input === null) return "done";
      const seq: number[] = [];
      let omitted = false;
      for (const slot of ruleOutputs) {
        const outName = slot.length === 1 ? slot[0] : slot[k];
        if (ctx.glyphs.isOmitted(outName)) {
          omitted = true;
          break;
        }
        const outId = ctx.glyphs.id(outName, rule);
        if (outId === null) return "done";
        seq.push(outId);
      }
      if (omitted) continue;
      pairs.push({ input: [input], output: seq });
    }
    return pairs;
  };

  if (!items.some((x) => x.marked)) {
    if (items.length !== 1) return "unsupported";
    const pairs = expandFor(items[0].glyphs, outputs);
    if (pairs === null) return "unsupported";
    if (pairs === "done" || pairs.length === 0) return "done";
    const kind = pairs.some((p) => p.output.length !== 1) ? "multiple" : "single";
    const lookup = ctx.builder.lookupFor(scope, "subst", accepts(kind));
    if (!lookup) return "unsupported";
    pairs.forEach((pair, k) => add(ctx, lookup, pair, items[0].glyphs[k] ?? "", rule));
    return "done";
  }
  const context = splitContext(items);
  if (context?.input.length !== 1) return "unsupported";
  const resolved = resolveContext(ctx, context, rule);
  if (!resolved) return "done";
  const pairs = expandFor(context.input[0].glyphs, outputs);
  if (pairs === null) return "unsupported";
  if (pairs === "done" || pairs.length === 0) return "done";
  const chain = ctx.builder.lookupFor(scope, "chainsubst");
  if (!chain) return "unsupported";
  const target = chainedLookup(ctx.builder, chain, "multiple", pairs);
  pairs.forEach((pair, k) => add(ctx, target.lookup, pair, context.input[0].glyphs[k] ?? "", rule));
  chain.rules.push({ ...resolved, lookups: [{ at: 0, lookup: target.index }] });
  return "done";
}

/** Chaining contextual substitution: an inline one (`sub x a' y by b;`), or lookup calls (`sub a' lookup L b;`). */
function contextualRule(ctx: FeaContext, scope: Scope, rule: Statement, items: Item[], output: string[] | undefined): Outcome {
  const context = splitContext(items);
  if (!context) return "unsupported";
  const resolved = resolveContext(ctx, context, rule);
  if (!resolved) return "done";
  const calls = context.input.some((x) => x.lookups.length > 0);
  if (output && calls) return "unsupported";
  const chain = ctx.builder.lookupFor(scope, "chainsubst");
  if (!chain || (!output && !calls)) return "unsupported";
  if (!output) {
    const lookups = calledLookups(ctx.builder, context.input, "GSUB");
    if (!lookups) return "unsupported";
    chain.rules.push({ ...resolved, lookups });
    return "done";
  }
  const lookup = inlineSubstitution(ctx, chain, rule, context, output);
  if (typeof lookup === "string") return lookup;
  chain.rules.push({ ...resolved, lookups: [{ at: 0, lookup }] });
  return "done";
}

/** The index of the anonymous lookup that holds an inline substitution, or the outcome of a rule that adds none. */
function inlineSubstitution(ctx: FeaContext, chain: ChainSubstLookup, rule: Statement, context: ItemContext, to: string[]): number | Outcome {
  const { glyphs, builder } = ctx;
  if (context.input.length > 1) {
    const result = ligature(ctx, rule, context.input.map((x) => x.glyphs), to);
    if (typeof result === "string") return result;
    const output = [result.glyph];
    const target = chainedLookup(builder, chain, "ligature", result.sequences.map(({ ids }) => ({ input: ids, output })));
    for (const { ids, names } of result.sequences) add(ctx, target.lookup, { input: ids, output }, names.join(" "), rule);
    return target.index;
  }
  const from = context.input[0].glyphs;
  if (to.length !== 1 && to.length !== from.length) return "unsupported";
  const pairs: Substitution[] = [];
  for (const [k, name] of from.entries()) {
    const replacement = to.length === 1 ? to[0] : to[k];
    if (glyphs.isOmitted(name) || glyphs.isOmitted(replacement)) continue;
    const input = glyphs.id(name, rule);
    const output = glyphs.id(replacement, rule);
    if (input === null || output === null) return "done";
    pairs.push({ input: [input], output: [output] });
  }
  const target = chainedLookup(builder, chain, "single", pairs);
  for (const pair of pairs) target.lookup.rules.set(keyOf(pair.input), pair);
  return target.index;
}

/**
 * The lookup an inline contextual substitution goes into. As in feaLib, it
 * reuses the earliest lookup of the same kind that this chain's rules call
 * and that does not map any of the inputs differently, or starts a new one
 * (with the chain's flags) after the lookups so far.
 */
function chainedLookup(
  builder: LookupBuilder,
  chain: ChainSubstLookup,
  kind: NonNullable<SubstLookup["chained"]>,
  added: Substitution[]
): { index: number; lookup: SubstLookup } {
  for (const { lookup: index } of chain.rules.flatMap((r: ChainRule) => r.lookups)) {
    const lookup = builder.lookups.GSUB[index];
    if (lookup.kind !== "subst" || lookup.chained !== kind) continue;
    const { rules } = lookup;
    if (added.every((s) => sameSequence(rules.get(keyOf(s.input))?.output ?? s.output, s.output))) return { index, lookup };
  }
  const lookup: SubstLookup = { kind: "subst", flags: chain.flags, rules: new Map(), chained: kind };
  return { index: builder.add(lookup).index, lookup };
}

/** `sub a from [b c];`, `sub [a b] from [c d];`, and their contextual forms. */
function alternateRule(ctx: FeaContext, scope: Scope, rule: Statement, from: number): Outcome {
  const t = rule.tokens;
  const items = parseItems(ctx.glyphs, t, 1, from);
  const choice = ctx.glyphs.names(t, from + 1);
  if (!items || items.length === 0 || items.some((x) => x.lookups.length > 0) || choice?.next !== t.length) return "unsupported";
  const alternates = ctx.glyphs.ids(choice.value, rule);
  if (!alternates) return "done";
  if (!items.some((x) => x.marked)) {
    if (items.length !== 1) return "unsupported";
    const kept = items[0].glyphs.filter((name) => !ctx.glyphs.isOmitted(name));
    if (kept.length === 0) return "done";
    const lookup = ctx.builder.lookupFor(scope, "alternate");
    if (!lookup) return "unsupported";
    for (const name of kept) {
      const glyph = ctx.glyphs.id(name, rule);
      if (glyph === null) return "done";
      if (lookup.alternates.has(glyph)) {
        ctx.diagnostics.warn(rule, `gives '${name}' alternates twice in one lookup; kept the first rule`, "GSUB");
      } else {
        lookup.alternates.set(glyph, alternates);
      }
    }
    return "done";
  }
  const context = splitContext(items);
  if (!context || context.input.length !== 1) return "unsupported";
  const kept = context.input[0].glyphs.filter((name) => !ctx.glyphs.isOmitted(name));
  if (kept.length === 0) return "done";
  const resolved = resolveContext(ctx, context, rule);
  if (!resolved) return "done";
  const chain = ctx.builder.lookupFor(scope, "chainsubst");
  if (!chain) return "unsupported";
  const mapping = new Map<number, number[]>();
  for (const name of kept) {
    const glyph = ctx.glyphs.id(name, rule);
    if (glyph === null) return "done";
    mapping.set(glyph, alternates);
  }
  const target = ctx.builder.add({ kind: "alternate", flags: chain.flags, alternates: mapping, chained: true });
  chain.rules.push({ ...resolved, lookups: [{ at: 0, lookup: target.index }] });
  return "done";
}

/**
 * `rsub` as feaLib reads it: one replaced glyph or class (the marked one, or
 * the whole input when nothing is marked) and one replacement glyph or class,
 * paired in the order written.
 */
export function reverseRule(ctx: FeaContext, scope: Scope, rule: Statement): Outcome {
  const { glyphs } = ctx;
  const t = rule.tokens;
  const by = findWord(t, "by");
  if (by < 0 || t[by + 1]?.text === "NULL") return "unsupported";
  const items = parseItems(glyphs, t, 1, by);
  if (!items || items.length === 0 || items.some((x) => x.lookups.length > 0)) return "unsupported";
  const context = items.some((x) => x.marked) ? splitContext(items) : { backtrack: [], input: items, lookahead: [] };
  if (context?.input.length !== 1) return "unsupported";
  const output = glyphs.names(t, by + 1);
  if (output?.next !== t.length) return "unsupported";

  const from = context.input[0].glyphs;
  const to = output.value.length === 1 ? from.map(() => output.value[0]) : output.value;
  if (from.length === 0 || from.length !== to.length) return "unsupported";
  const kept = from.map((_, k) => k).filter((k) => !glyphs.isOmitted(from[k]) && !glyphs.isOmitted(to[k]));
  if (kept.length === 0) return "done";
  const fromIds = glyphs.ids(kept.map((k) => from[k]), rule);
  const toIds = glyphs.ids(kept.map((k) => to[k]), rule);
  const around = resolveContext(ctx, { ...context, input: [] }, rule);
  if (!fromIds || !toIds || !around) return "done";
  const lookup = ctx.builder.lookupFor(scope, "reverse");
  if (!lookup) return "unsupported";
  lookup.rules.push({
    backtrack: around.backtrack,
    lookahead: around.lookahead,
    mapping: new Map(fromIds.map((id, k) => [id, toIds[k]])),
  });
  return "done";
}
