/**
 * The aalt feature, as feaLib builds it: `feature TAG;` names features whose
 * alternates it gathers, and its own `sub a by b;` and `sub a from [b c];`
 * come first.
 */
import { tag4, type LangSysKey, type LookupBuilder } from "./builder.js";
import type { FeaContext } from "./context.js";
import type { Outcome } from "./diagnostics.js";
import { NO_FLAGS, type Lookup } from "./lookups.js";
import type { Statement } from "./statements.js";

/** Glyph -> alternates, without repeats, in the order they were found. */
type Alternates = Map<number, number[]>;

function addAlternates(into: Alternates, glyph: number, alternates: number[]): void {
  into.set(glyph, [...new Set([...(into.get(glyph) ?? []), ...alternates])]);
}

export class AaltFeature {
  private readonly features: string[] = [];
  private readonly own: Alternates = new Map();

  constructor(private readonly ctx: FeaContext) {}

  /** A statement of `feature aalt { ... }`, which takes feature references and substitutions only. */
  rule(rule: Statement): Outcome {
    const t = rule.tokens;
    const head = t[0]?.text;
    if (rule.block) return "unsupported";
    if (head === "feature" && t.length === 2) {
      this.features.push(tag4(t[1].text));
      return "done";
    }
    if ((head !== "sub" && head !== "substitute") || t.some((x) => x.text === "'")) return "unsupported";
    return this.substitution(rule);
  }

  private substitution(rule: Statement): Outcome {
    const { glyphs } = this.ctx;
    const t = rule.tokens;
    const input = glyphs.names(t, 1);
    const keyword = input && t[input.next]?.text;
    if (keyword !== "by" && keyword !== "from") return "unsupported";
    const output = glyphs.names(t, input!.next + 1);
    if (output?.next !== t.length) return "unsupported";
    let from = input!.value;
    let to = output.value;
    if (keyword === "from" ? from.length !== 1 : to.length !== 1 && to.length !== from.length) return "unsupported";
    if (keyword === "by" && to.length === from.length && glyphs.isSubset) {
      // Glyph-to-glyph pairs: a pair loses both glyphs when a subset left one out.
      const kept = from.map((_, k) => k).filter((k) => !glyphs.isOmitted(from[k]) && !glyphs.isOmitted(to[k]));
      if (kept.length === 0) return "done";
      [from, to] = [kept.map((k) => from[k]), kept.map((k) => to[k])];
    }
    const fromIds = glyphs.ids(from, rule);
    const toIds = glyphs.ids(to, rule);
    if (!fromIds || !toIds) return "done";
    if (keyword === "from") addAlternates(this.own, fromIds[0], toIds);
    else fromIds.forEach((id, k) => addAlternates(this.own, id, [toIds.length === 1 ? toIds[0] : toIds[k]]));
    return "done";
  }

  /**
   * The aalt lookups go first in GSUB: a single substitution for glyphs with
   * one alternate and an alternate substitution for the rest, registered under
   * every declared language system.
   */
  build(languageSystems: LangSysKey[]): void {
    const { builder } = this.ctx;
    const alternates = [...this.gather()];
    const single = alternates.filter(([, choice]) => choice.length === 1);
    const several = alternates.filter(([, choice]) => choice.length > 1);
    const added: Lookup[] = [];
    if (single.length > 0) {
      const rules = new Map(single.map(([glyph, output]) => [String(glyph), { input: [glyph], output }]));
      added.push({ kind: "subst", flags: NO_FLAGS, rules });
    }
    if (several.length > 0) added.push({ kind: "alternate", flags: NO_FLAGS, alternates: new Map(several) });
    builder.features.GSUB.delete("aalt");
    if (added.length === 0) return;
    builder.prependSubstitutions(added);
    builder.features.GSUB.set("aalt", new Map(languageSystems.map((key) => [key, added.map((_, i) => i)])));
  }

  private gather(): Alternates {
    const { builder, diagnostics } = this.ctx;
    const all: Alternates = new Map(this.own);
    for (const tag of this.features) {
      const registrations = builder.features.GSUB.get(tag);
      if (!registrations && !builder.features.GPOS.has(tag)) {
        diagnostics.warnings.push(`aalt names feature '${tag.trim()}', which is not defined`);
        continue;
      }
      for (const index of [...(registrations?.values() ?? [])].flat()) {
        for (const [glyph, alternates] of alternatesOf(builder, index)) addAlternates(all, glyph, alternates);
      }
    }
    return all;
  }
}

/** Alternates a GSUB lookup offers, as feaLib's getAlternateGlyphs gives them. */
function alternatesOf(builder: LookupBuilder, index: number, visiting: ReadonlySet<number> = new Set()): Alternates {
  const lookup = builder.lookups.GSUB[index];
  if (!lookup || visiting.has(index)) return new Map();
  if (lookup.kind === "alternate") return lookup.alternates;
  const out: Alternates = new Map();
  if (lookup.kind === "subst") {
    for (const { input, output } of lookup.rules.values()) if (input.length === 1 && output.length === 1) out.set(input[0], output);
  } else if (lookup.kind === "chainsubst") {
    const inside = new Set([...visiting, index]);
    for (const { lookup: called } of lookup.rules.flatMap((rule) => rule.lookups)) {
      for (const [glyph, alternates] of alternatesOf(builder, called, inside)) addAlternates(out, glyph, alternates);
    }
  }
  return out;
}
