/**
 * The lookups a feature source defines and where features use them, built up
 * rule by rule the way feaLib builds them.
 */
import { emptyLookup, isPositioning, NO_FLAGS, sameFlags, type LayoutTable, type Lookup, type LookupFlags, type LookupKind, type LookupOf } from "./lookups.js";

export type LangSysKey = string; // "script/lang" with 4-character tags
/** Lookup indices per language system. */
export type Registrations = Map<LangSysKey, number[]>;

export const LAYOUT_TABLES = ["GSUB", "GPOS"] as const satisfies readonly LayoutTable[];

export function tag4(tag: string): string {
  return (tag + "    ").slice(0, 4);
}

/** A block of rules: a feature block, which registers lookups, or a named lookup block. */
export interface Scope {
  /** Feature tag, or null in a top-level lookup block. */
  feature: string | null;
  registrations: Record<LayoutTable, Registrations>;
  /** Language systems that new lookups are registered under. */
  langsys: LangSysKey[];
  script: string;
  language: string;
  flags: LookupFlags;
  /** The lookup that consecutive rules of one kind and flag share. */
  current: Lookup | null;
  /** Set inside `lookup NAME { }`. */
  lookupName: string | null;
  /** Language systems marked `required` inside the current feature block. */
  requiredKeys: Set<LangSysKey>;
  /** Lines of `ignore` statements in the current lookup/block that could not be compiled. */
  failedIgnores: number[];
}

export function newScope(init: Partial<Scope> = {}): Scope {
  return {
    feature: null,
    registrations: { GSUB: new Map(), GPOS: new Map() },
    langsys: [],
    script: "DFLT",
    language: "dflt",
    flags: NO_FLAGS,
    current: null,
    lookupName: null,
    requiredKeys: new Set(),
    failedIgnores: [],
    ...init,
  };
}

export interface NamedLookup {
  table: LayoutTable;
  index: number;
}

export class LookupBuilder {
  readonly lookups: Record<LayoutTable, Lookup[]> = { GSUB: [], GPOS: [] };
  /** `lookup NAME` blocks; null while a block has no rule. */
  readonly named = new Map<string, NamedLookup | null>();
  /** Feature tag -> language system -> lookup indices. */
  readonly features: Record<LayoutTable, Map<string, Registrations>> = { GSUB: new Map(), GPOS: new Map() };
  /** Language system -> required feature tag, per table. */
  readonly required: Record<LayoutTable, Map<LangSysKey, string>> = { GSUB: new Map(), GPOS: new Map() };

  /** Substitutions that `variation` blocks add, by condition set and feature tag. */
  readonly conditional = new Map<string, Map<string, Registrations>>();

  /**
   * The lookup a rule of `kind` goes into: the current one when kind and flag
   * match and `accepts` agrees, or a new one. Null when a named block would
   * mix kinds or flags, which a named lookup cannot.
   */
  lookupFor<K extends LookupKind>(scope: Scope, kind: K, accepts: (lookup: LookupOf<K>) => boolean = () => true): LookupOf<K> | null {
    const current = scope.current;
    if (current && isKind(current, kind) && sameFlags(current.flags, scope.flags) && accepts(current)) return current;
    if (scope.lookupName !== null && current) return null;
    const lookup = emptyLookup(kind, scope.flags);
    const { table, index } = this.add(lookup);
    if (scope.lookupName !== null) this.named.set(scope.lookupName, { table, index });
    this.register(scope, table, index);
    scope.current = lookup;
    return lookup;
  }

  /** Appends a lookup that no feature uses directly. */
  add(lookup: Lookup): NamedLookup {
    const table = isPositioning(lookup) ? "GPOS" : "GSUB";
    return { table, index: this.lookups[table].push(lookup) - 1 };
  }

  /** Makes the scope's feature use a lookup under the scope's language systems. */
  register(scope: Scope, table: LayoutTable, index: number): void {
    if (scope.feature === null) return;
    for (const key of scope.langsys) append(scope.registrations[table], key, [index]);
  }

  /**
   * `language`: rules that follow apply to one language system, which starts
   * from the script's default lookups so far, or without them.
   */
  setLanguage(scope: Scope, language: string, includeDefault: boolean): void {
    scope.current = null;
    const key = `${scope.script}/${language}`;
    for (const table of LAYOUT_TABLES) {
      const registered = scope.registrations[table];
      const defaults = registered.get(`${scope.script}/dflt`) ?? [];
      const own = registered.get(key) ?? [];
      // Never without what the language system has already: it may be named twice
      registered.set(
        key,
        language === "dflt" || includeDefault ? [...own, ...defaults.filter((i) => !own.includes(i))] : own.filter((i) => !defaults.includes(i))
      );
    }
    scope.langsys = [key];
    scope.language = language;
  }

  /** Ends a feature block: its registrations join those of earlier blocks of the feature. */
  endFeature(tag: string, scope: Scope): void {
    for (const table of LAYOUT_TABLES) {
      const merged: Registrations = this.features[table].get(tag) ?? new Map();
      for (const [key, indices] of scope.registrations[table]) append(merged, key, indices);
      if (merged.size > 0) this.features[table].set(tag, merged);
      for (const key of scope.requiredKeys) {
        if ((scope.registrations[table].get(key)?.length ?? 0) > 0 && !this.required[table].has(key)) {
          this.required[table].set(key, tag);
        }
      }
    }
  }

  /** Ends a `variation` block, whose rules hold only where the condition set does. */
  endVariation(tag: string, conditions: string, scope: Scope): void {
    const features = this.conditional.get(conditions) ?? new Map<string, Registrations>();
    const merged: Registrations = features.get(tag) ?? new Map();
    for (const [key, indices] of scope.registrations.GSUB) append(merged, key, indices);
    this.conditional.set(conditions, features.set(tag, merged));
  }

  /** Puts lookups in front of every other GSUB lookup and renumbers all references. */
  prependSubstitutions(added: Lookup[]): void {
    const shift = added.length;
    for (const lookup of this.lookups.GSUB) {
      if (lookup.kind !== "chainsubst") continue;
      for (const rule of lookup.rules) for (const ref of rule.lookups) ref.lookup += shift;
    }
    for (const registrations of [...this.features.GSUB.values(), ...[...this.conditional.values()].flatMap((features) => [...features.values()])]) {
      for (const [key, indices] of registrations) registrations.set(key, indices.map((i) => i + shift));
    }
    this.lookups.GSUB.unshift(...added);
  }
}

function isKind<K extends LookupKind>(lookup: Lookup, kind: K): lookup is LookupOf<K> {
  return lookup.kind === kind;
}

function append(registrations: Registrations, key: LangSysKey, indices: number[]): void {
  registrations.set(key, [...(registrations.get(key) ?? []), ...indices]);
}
