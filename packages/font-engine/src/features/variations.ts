/**
 * Letters that change at a weight, width, or multi-axis combination, from the
 * names of the glyphs: `dollar.wght600` takes the place of `dollar` from 600
 * upwards, and `A.wght600.wdth120` applies when both conditions hold.
 */
import type { DesignAxis, FontProject } from "@ductus/shared";

const PART = /^([A-Za-z0-9]{4})(\d+)$/;

export interface ConditionalEntry {
  base: string;
  target: string;
  conditions: { axis: DesignAxis; from: number }[];
}

/**
 * Parses alternate glyph names like `A.wght600`, `A.wght600.wdth120` or
 * `a.sc.wght600`: the conditions are the last parts of the name, as many as
 * leave the name of a glyph in front of them.
 */
export function parseConditionalForms(glyphs: ReadonlySet<string>, axes: readonly DesignAxis[]): ConditionalEntry[] {
  const axisByTag = new Map(axes.map((axis) => [axis.tag, axis]));
  const entries: ConditionalEntry[] = [];
  for (const name of glyphs) {
    const conditions: ConditionalEntry["conditions"] = [];
    let base = name;
    let found: ConditionalEntry | undefined;
    for (;;) {
      const dot = base.lastIndexOf(".");
      const [, tag, rawValue] = (dot > 0 && PART.exec(base.slice(dot + 1))) || [];
      const axis = tag === undefined ? undefined : axisByTag.get(tag);
      const from = Number(rawValue);
      if (!axis || conditions.some((own) => own.axis === axis) || from <= axis.min || from > axis.max) break;
      conditions.push({ axis, from });
      base = base.slice(0, dot);
      if (glyphs.has(base)) found = { base, target: name, conditions: [...conditions] };
    }
    if (!found) continue;
    found.conditions.sort((a, b) => (a.axis.tag < b.axis.tag ? -1 : a.axis.tag > b.axis.tag ? 1 : 0));
    entries.push(found);
  }
  return entries;
}

export function conditionalForms(glyphs: ReadonlySet<string>, axes: readonly DesignAxis[]): string[] {
  const parsed = parseConditionalForms(glyphs, axes);
  const byPlace = new Map<string, { conditions: { axis: DesignAxis; from: number }[]; rules: Map<string, string> }>();
  for (const { base, target, conditions } of parsed) {
    const key = conditions.map(({ axis, from }) => `${axis.tag}_${from}`).join("_");
    let place = byPlace.get(key);
    if (!place) {
      place = { conditions, rules: new Map() };
      byPlace.set(key, place);
    }
    place.rules.set(base, target);
  }
  // Multi-axis sets first (most specific), then single-axis by tag and descending threshold.
  const places = [...byPlace.entries()]
    .map(([key, place]) => ({ key, ...place }))
    .sort((a, b) => {
      if (b.conditions.length !== a.conditions.length) return b.conditions.length - a.conditions.length;
      const len = Math.min(a.conditions.length, b.conditions.length);
      for (let i = 0; i < len; i++) {
        const at = a.conditions[i].axis.tag;
        const bt = b.conditions[i].axis.tag;
        if (at !== bt) return at < bt ? -1 : 1;
        if (b.conditions[i].from !== a.conditions[i].from) return b.conditions[i].from - a.conditions[i].from;
      }
      return 0;
    });
  return places.flatMap(({ key, conditions, rules }) => {
    const all = new Map<string, string>();
    // Include lower-threshold entries on the same axis set so single-axis fonts stay byte-identical.
    if (conditions.length === 1) {
      const [{ axis, from }] = conditions;
      const lower = places
        .filter((other) => other.conditions.length === 1 && other.conditions[0].axis === axis && other.conditions[0].from < from)
        .sort((a, b) => a.conditions[0].from - b.conditions[0].from);
      for (const other of lower) for (const [base, target] of other.rules) all.set(base, target);
    }
    for (const [base, target] of rules) all.set(base, target);
    const where = `from_${key}`;
    return [
      `conditionset ${where} {`,
      ...conditions.map(({ axis, from }) => `  ${axis.tag} ${from} ${axis.max};`),
      `} ${where};`,
      `variation rvrn ${where} {`,
      ...[...all].map(([base, target]) => `  sub ${base} by ${target};`),
      "} rvrn;",
      "",
    ];
  });
}

/** Whether a project leaves a feature to its generator: no code of its own for it, and not switched off. */
export function isLeftToGenerator(project: FontProject, tag: string): boolean {
  const spec = project.features.find((feature) => feature.tag === tag);
  return !spec || (spec.enabled && spec.autoGenerate);
}

export const hasConditionalForms = (project: FontProject) => isLeftToGenerator(project, "rvrn") && !/\bvariation\s+rvrn\b/.test(project.rawFeaHeader ?? "");

/** The forms that the generated features of a variable font put in at a place of its axes. */
export const conditionalEntries = (project: FontProject): ConditionalEntry[] =>
  hasConditionalForms(project) ? parseConditionalForms(exportedGlyphs(project), project.axes) : [];

export const exportedGlyphs = ({ glyphs }: FontProject): ReadonlySet<string> => new Set(Object.keys(glyphs).filter((name) => glyphs[name].export !== false));
