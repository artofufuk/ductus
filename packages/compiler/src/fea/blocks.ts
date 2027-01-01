/** Feature and lookup blocks: which rules go under which language systems. */
import { AaltFeature } from "./aalt.js";
import { newScope, tag4, type LangSysKey, type Scope } from "./builder.js";
import type { FeaContext } from "./context.js";
import type { Outcome } from "./diagnostics.js";
import { MarkSets } from "./flags.js";
import { NO_FLAGS } from "./lookups.js";
import { ignoreRule, positioningRule } from "./positioning.js";
import type { Statement } from "./statements.js";
import { reverseRule, substitutionRule } from "./substitution.js";

type RuleCompiler = (ctx: FeaContext, scope: Scope, rule: Statement) => Outcome;

const RULES: ReadonlyMap<string, RuleCompiler> = new Map([
  ["sub", substitutionRule],
  ["substitute", substitutionRule],
  ["rsub", reverseRule],
  ["reversesub", reverseRule],
  ["ignore", ignoreRule],
  ["pos", positioningRule],
  ["position", positioningRule],
  ["enum", positioningRule],
]);

const LANGUAGE_FLAGS = new Set(["include_dflt", "exclude_dflt", "required"]);

/** `HEAD NAME` with an optional `useExtension`, which lookups decide for themselves here. */
function isNamedBlock({ tokens: t }: Statement): boolean {
  return t.length === 2 || (t.length === 3 && t[2].text === "useExtension");
}

export class BlockCompiler {
  readonly markSets: MarkSets;
  private aalt: AaltFeature | null = null;

  constructor(
    private readonly ctx: FeaContext,
    private readonly languageSystems: LangSysKey[]
  ) {
    this.markSets = new MarkSets(ctx.glyphs);
  }

  /** `feature TAG { ... } TAG;` */
  featureBlock(statement: Statement): Outcome {
    const [, tagToken] = statement.tokens;
    const extension = statement.tokens.length === 3 && tagToken.text === "aalt" && isNamedBlock(statement);
    if ((statement.tokens.length !== 2 && !extension) || statement.trailer?.[0]?.text !== tagToken.text) return "unsupported";
    const tag = tag4(tagToken.text);
    if (tag === "aalt") this.aalt ??= new AaltFeature(this.ctx);
    // As in feaLib, a feature block registers its lookups on its own (so
    // `language` only inherits default lookups of the same block), and starts
    // at the first declared language system in tag order.
    const [script, language] = [...this.languageSystems].sort()[0].split("/");
    const scope = newScope({ feature: tag, langsys: [...this.languageSystems], script, language });
    this.rules(scope, statement.block ?? []);
    this.ctx.builder.endFeature(tag, scope);
    return "done";
  }

  /** `variation TAG CONDITIONS { ... } TAG;` */
  variationBlock(statement: Statement, known: ReadonlySet<string>): Outcome {
    const [, tagToken, conditions] = statement.tokens;
    if (statement.tokens.length !== 3 || !known.has(conditions.text) || statement.trailer?.[0]?.text !== tagToken.text) return "unsupported";
    const tag = tag4(tagToken.text);
    const [script, language] = [...this.languageSystems].sort()[0].split("/");
    const scope = newScope({ feature: tag, langsys: [...this.languageSystems], script, language });
    const gposBefore = this.ctx.builder.lookups.GPOS.length;
    this.rules(scope, statement.block ?? []);
    if ([...scope.registrations.GPOS.values()].some((lookups) => lookups.length > 0)) {
      this.ctx.builder.lookups.GPOS.length = gposBefore;
      return "unsupported";
    }
    this.ctx.builder.endVariation(tag, conditions.text, scope);
    return "done";
  }

  /** `lookup NAME { ... } NAME;`, at the top level (`outer` null) or inside a feature block. */
  lookupBlock(outer: Scope | null, statement: Statement): Outcome {
    const { named } = this.ctx.builder;
    const name = statement.tokens[1]?.text;
    if (!isNamedBlock(statement) || named.has(name) || statement.trailer?.[0]?.text !== name) return "unsupported";
    named.set(name, null); // empty until its first rule
    const scope: Scope = { ...(outer ?? newScope()), current: null, lookupName: name, failedIgnores: [] };
    this.rules(scope, statement.block ?? []);
    if (outer) {
      outer.current = null;
      outer.flags = scope.flags; // a lookupflag inside a feature's lookup block stays in force
      outer.script = scope.script;
      outer.language = scope.language;
      outer.langsys = scope.langsys;
    }
    return "done";
  }

  /** Adds the aalt lookups, once every feature it may name is compiled. */
  finish(): void {
    this.aalt?.build(this.languageSystems);
  }

  private rules(scope: Scope, statements: Statement[]): void {
    for (const statement of statements) this.ctx.diagnostics.record(statement, this.rule(scope, statement));
  }

  private rule(scope: Scope, statement: Statement): Outcome {
    if (scope.feature === "aalt" && scope.lookupName === null) return this.aalt!.rule(statement);
    const t = statement.tokens;
    const head = t[0]?.text;
    if (statement.block) return head === "lookup" && scope.lookupName === null ? this.lookupBlock(scope, statement) : "unsupported";
    if (head?.startsWith("@") && t[1]?.text === "=") return this.ctx.glyphs.defineClass(statement);
    if (head === "markClass") return this.ctx.glyphs.defineMarkClass(statement);
    if (head === "anchorDef") return this.ctx.glyphs.defineAnchor(statement);
    if (head === "valueRecordDef") return this.ctx.glyphs.defineValueRecord(statement);
    if (head === "subtable" && t.length === 1) {
      if (scope.current?.kind === "pair" || scope.current?.kind === "cursive") {
        const breaks = scope.current.subtableBreaks ?? (scope.current.subtableBreaks = []);
        breaks.push(scope.current.kind === "pair" ? scope.current.classPairs.length : scope.current.attachments.size);
      } else {
        this.ctx.diagnostics.warn(statement, "has no effect outside a lookup of pairs or cursive joining; kept surrounding rules");
      }
      return "done";
    }
    if (head === "lookupflag") return this.markSets.flagRule(scope, statement);
    if (scope.feature !== null) {
      if (head === "script") return this.scriptRule(scope, statement);
      if (head === "language") return this.languageRule(scope, statement);
      if (head === "lookup" && scope.lookupName === null) return this.lookupReference(scope, statement);
    }
    const outcome = RULES.get(head)?.(this.ctx, scope, statement) ?? "unsupported";
    if (head === "ignore" && outcome === "unsupported") {
      scope.failedIgnores.push(statement.line);
    } else if (
      scope.failedIgnores.length > 0 &&
      (head === "sub" || head === "substitute" || head === "rsub" || head === "reversesub" || head === "pos" || head === "position" || head === "enum")
    ) {
      const lines = scope.failedIgnores.map((l) => `line ${l}`).join(", ");
      this.ctx.diagnostics.warn(statement, `depends on an unsupported ignore rule (${lines}) that was skipped`);
    }
    return outcome;
  }

  /** `script TAG;` selects the script's default language and resets the lookup flag. */
  private scriptRule(scope: Scope, { tokens }: Statement): Outcome {
    if (tokens.length !== 2) return "unsupported";
    const script = tag4(tokens[1].text);
    // Said again, it starts a new lookup too, as in fontTools since 4.65, but leaves the lookup flag alone
    if (scope.script !== script || scope.language !== "dflt") scope.flags = NO_FLAGS;
    scope.script = script;
    this.ctx.builder.setLanguage(scope, "dflt", true);
    return "done";
  }

  /** `language TAG;` with optional `include_dflt`, `exclude_dflt`, or `required`. */
  private languageRule(scope: Scope, { tokens }: Statement): Outcome {
    const flags = tokens.slice(2).map((t) => t.text);
    if (tokens.length < 2 || flags.some((flag) => !LANGUAGE_FLAGS.has(flag))) return "unsupported";
    const lang = tag4(tokens[1].text);
    this.ctx.builder.setLanguage(scope, lang, !flags.includes("exclude_dflt"));
    if (flags.includes("required") && scope.feature !== null) {
      scope.requiredKeys.add(`${scope.script}/${lang}`);
    }
    return "done";
  }

  /** `lookup NAME;` uses a lookup defined before. */
  private lookupReference(scope: Scope, { tokens }: Statement): Outcome {
    if (tokens.length !== 2) return "unsupported";
    const target = this.ctx.builder.named.get(tokens[1].text);
    if (target === undefined) return "unsupported";
    scope.current = null;
    if (target) this.ctx.builder.register(scope, target.table, target.index);
    return "done";
  }
}
