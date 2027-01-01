/** `pos` rules, attachment excepted, and `ignore` rules. */
import { pairValue, type PairValue } from "../otl/pairs.js";
import { sameValue, sameValueVariation, type ValueRecord, type ValueVariation } from "../otl/values.js";
import { attachmentRule, isAttachment } from "./attachment.js";
import type { Scope } from "./builder.js";
import { calledLookups, ignoreContexts, parseItems, resolveContext, splitContext, valueRecord, type FeaContext } from "./context.js";
import type { Outcome } from "./diagnostics.js";
import type { Parsed } from "./glyphs.js";
import type { Token } from "./lexer.js";
import type { ChainPosLookup, SinglePosLookup } from "./lookups.js";
import type { Statement } from "./statements.js";

/** Features in which a bare positioning value adjusts the vertical advance. */
const VERTICAL_FEATURES = new Set(["vkrn", "vpal", "vhal", "valt"]);

const isPos = (token: Token | undefined) => token?.text === "pos" || token?.text === "position";
const isSub = (token: Token | undefined) => token?.text === "sub" || token?.text === "substitute";
const isClass = (token: Token) => token.text === "[" || token.text.startsWith("@");

/** Whether the caller builds the positioning of the scope's feature from project data. */
function isFromData(ctx: FeaContext, scope: Scope): boolean {
  return scope.feature !== null && ctx.positioningFromData.has(scope.feature);
}

/** `pos ...;` and `enum pos ...;` */
export function positioningRule(ctx: FeaContext, scope: Scope, rule: Statement): Outcome {
  const t = rule.tokens;
  const enumerated = t[0].text === "enum";
  if (enumerated && !isPos(t[1])) return "unsupported";
  if (isFromData(ctx, scope)) {
    ctx.diagnostics.warn(rule, `skipped because '${scope.feature}' is built from project data`, "GPOS");
    return "done";
  }
  const vertical = scope.feature !== null && VERTICAL_FEATURES.has(scope.feature);

  const at = enumerated ? 2 : 1;
  const contextual = t.some((x) => x.text === "'");
  const keyword = t[at]?.text;
  // feaLib refuses `enum` with attachment; contextual attachment goes through `lookup`.
  if (isAttachment(keyword)) return enumerated || contextual ? "unsupported" : attachmentRule(ctx, scope, rule, keyword, at + 1);
  if (contextual) return enumerated ? "unsupported" : contextualRule(ctx, scope, rule, vertical);

  const first = ctx.glyphs.names(t, at);
  if (!first) return "unsupported";
  const value = enumerated ? null : valueRecord(t, first.next, vertical, ctx, rule);
  if (value?.next === t.length) return singleRule(ctx, scope, rule, first.value, value.value, value.vary);
  return pairRule(ctx, scope, rule, at, first, enumerated, vertical);
}

/** `pos a 20;`, `pos [a b] <0 50 0 0>;` */
function singleRule(ctx: FeaContext, scope: Scope, rule: Statement, names: string[], value: ValueRecord, vary?: ValueVariation): Outcome {
  const ids = ctx.glyphs.nonEmptyIds(names, rule);
  if (!ids) return "done";
  const lookup = ctx.builder.lookupFor(scope, "singlepos");
  if (!lookup) return "unsupported";
  addValue(ctx, lookup, ids, value, rule, vary);
  return "done";
}

function addValue(ctx: FeaContext, lookup: SinglePosLookup, ids: number[], value: ValueRecord, rule: Statement, vary?: ValueVariation): void {
  for (const id of ids) {
    const earlier = lookup.values.get(id);
    if (!earlier) {
      lookup.values.set(id, value);
      if (vary) (lookup.variations ??= new Map()).set(id, vary);
    } else if (!sameValue(earlier, value) || !sameValueVariation(lookup.variations?.get(id), vary)) {
      ctx.diagnostics.warn(rule, "positions a glyph twice in one lookup; kept the first value", "GPOS");
    }
  }
}

/** A pair rule's value: a number, named valueRecordDef, <x-placement y-placement x-advance y-advance [devices]> or <NULL>. */
function pairValueAt(tokens: Token[], at: number, vertical = false, ctx?: FeaContext, rule?: Statement): Parsed<PairValue> | null {
  if (tokens[at]?.text === "<" && tokens[at + 1]?.text === "NULL" && tokens[at + 2]?.text === ">") return { value: null, next: at + 3 };
  const value = valueRecord(tokens, at, vertical, ctx, rule);
  if (!value || value.value.some((x) => Math.abs(x) > 32767)) return null;
  return { value: pairValue(value.value, vertical, value.vary), next: value.next };
}

/**
 * `pos L R <v>;`, in which the value is the first glyph's, or
 * `pos L <v1> R <v2>;`. A pair of glyphs, or every pair of an `enum` rule,
 * goes before the pairs of classes.
 */
function pairRule(ctx: FeaContext, scope: Scope, rule: Statement, at: number, left: Parsed<string[]>, enumerated: boolean, vertical: boolean): Outcome {
  const t = rule.tokens;
  const afterLeft = pairValueAt(t, left.next, vertical, ctx, rule);
  const rightAt = afterLeft?.next ?? left.next;
  const right = ctx.glyphs.names(t, rightAt);
  if (!right) return "unsupported";
  const afterRight = pairValueAt(t, right.next, vertical, ctx, rule);
  const values = afterLeft ? { v1: afterLeft.value, v2: afterRight?.value ?? null } : afterRight && { v1: afterRight.value, v2: null };
  if (!values || (afterRight ?? right).next !== t.length) return "unsupported";

  const leftIds = ctx.glyphs.ids(left.value, rule);
  const rightIds = ctx.glyphs.ids(right.value, rule);
  if (!leftIds || !rightIds) return "done";
  if (leftIds.length === 0 || rightIds.length === 0) {
    ctx.diagnostics.warn(rule, "has an empty glyph class; rule skipped");
    return "done";
  }
  const lookup = ctx.builder.lookupFor(scope, "pair");
  if (!lookup) return "unsupported";
  if (!enumerated && (isClass(t[at]) || isClass(t[rightAt]))) {
    const sortedSet = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b);
    lookup.classPairs.push({ left: sortedSet(leftIds), right: sortedSet(rightIds), ...values });
    return "done";
  }
  for (const first of leftIds) {
    for (const second of rightIds) {
      const key = `${first},${second}`;
      const earlier = lookup.glyphPairs.get(key);
      if (!earlier) lookup.glyphPairs.set(key, { first, second, ...values });
      else if (!samePairValue(earlier.v1, values.v1) || !samePairValue(earlier.v2, values.v2)) {
        ctx.diagnostics.warn(rule, "repeats a glyph pair in one lookup; kept the first value", "GPOS");
      }
    }
  }
  return "done";
}

function samePairValue(a: PairValue, b: PairValue): boolean {
  return a === b || (a !== null && b !== null && a.format === b.format && sameValue(a.v, b.v));
}

/**
 * Chaining contextual positioning: values after marked glyphs
 * (`pos a b' 20 c;`), lookup calls (`pos a' lookup L b;`) or neither (context
 * only).
 */
function contextualRule(ctx: FeaContext, scope: Scope, rule: Statement, vertical: boolean): Outcome {
  const items = parseItems(ctx.glyphs, rule.tokens, 1, rule.tokens.length, true, vertical, ctx, rule);
  const context = items && splitContext(items);
  // Contextual pair, cursive and mark positioning is not compiled.
  if (!context || context.input.some((x) => x.value && x.lookups.length > 0)) return "unsupported";
  const resolved = resolveContext(ctx, context, rule);
  if (!resolved) return "done";
  const calls = calledLookups(ctx.builder, context.input, "GPOS");
  const chain = calls && ctx.builder.lookupFor(scope, "chainpos");
  if (!chain) return "unsupported";
  const inlineTargets = chain.rules.flatMap((r) => r.lookups.map((l) => l.lookup));
  context.input.forEach(({ value, vary }, at) => {
    if (!value) return;
    const target = chainedLookup(ctx, chain, inlineTargets, resolved.input[at], value, vary);
    addValue(ctx, target.lookup, resolved.input[at], value, rule, vary);
    calls.push({ at, lookup: target.index });
  });
  calls.sort((a, b) => a.at - b.at);
  chain.rules.push({ ...resolved, lookups: calls });
  return "done";
}

/**
 * The single positioning lookup an inline value goes into: the earliest of
 * `targets` that does not position a glyph differently (feaLib's
 * find_chainable_single_pos), or a new one, which joins `targets`.
 */
function chainedLookup(
  ctx: FeaContext,
  chain: ChainPosLookup,
  targets: number[],
  ids: number[],
  value: ValueRecord,
  vary?: ValueVariation
): { index: number; lookup: SinglePosLookup } {
  for (const index of targets) {
    const lookup = ctx.builder.lookups.GPOS[index];
    if (lookup.kind !== "singlepos" || !lookup.chained) continue;
    const { values, variations } = lookup;
    if (ids.every((id) => sameValue(values.get(id) ?? value, value) && sameValueVariation(variations?.get(id), vary))) return { index, lookup };
  }
  const lookup: SinglePosLookup = { kind: "singlepos", flags: chain.flags, values: new Map(), chained: true };
  const { index } = ctx.builder.add(lookup);
  targets.push(index);
  return { index, lookup };
}

/** `ignore sub ...;` and `ignore pos ...;` */
export function ignoreRule(ctx: FeaContext, scope: Scope, rule: Statement): Outcome {
  const positions = isPos(rule.tokens[1]);
  if (!positions && !isSub(rule.tokens[1])) return "unsupported";
  if (positions && isFromData(ctx, scope)) {
    ctx.diagnostics.warn(rule, `skipped because '${scope.feature}' is built from project data`, "GPOS");
    return "done";
  }
  const contexts = ignoreContexts(ctx, rule, 2);
  if (typeof contexts === "string") return contexts;
  const chain = ctx.builder.lookupFor(scope, positions ? "chainpos" : "chainsubst");
  if (!chain) return "unsupported";
  chain.rules.push(...contexts);
  return "done";
}
