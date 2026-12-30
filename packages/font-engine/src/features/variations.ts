/**
 * Letters that change at a weight, width, or multi-axis combination, from the
 * names of the glyphs: `dollar.wght600` takes the place of `dollar` from 600
 * upwards, and `A.wght600.wdth120` applies when both conditions hold.
 */
import type { DesignAxis } from "@ductus/shared";

const PART = /^([A-Za-z0-9]{4})(\d+)$/;

export interface ConditionalEntry {
  base: string;
  target: string;
  conditions: { axis: DesignAxis; from: number }[];
}

/** Parses alternate glyph names like `A.wght600` or `A.wght600.wdth120`. */
export function parseConditionalForms(glyphs: ReadonlySet<string>, axes: readonly DesignAxis[]): ConditionalEntry[] {
  const axisByTag = new Map(axes.map((axis) => [axis.tag, axis]));
  const entries: ConditionalEntry[] = [];
  for (const name of glyphs) {
    const dot = name.indexOf(".");
    if (dot <= 0) continue;
    const base = name.slice(0, dot);
    if (!glyphs.has(base)) continue;
    const segments = name.slice(dot + 1).split(".");
    const conditions: { axis: DesignAxis; from: number }[] = [];
    const seen = new Set<string>();
    let valid = segments.length > 0;
    for (const seg of segments) {
      const match = PART.exec(seg);
      if (!match) {
        valid = false;
        break;
      }
      const [, tag, rawValue] = match;
      const axis = axisByTag.get(tag);
      const value = Number(rawValue);
      if (!axis || seen.has(tag) || value <= axis.min || value > axis.max) {
        valid = false;
        break;
      }
      seen.add(tag);
      conditions.push({ axis, from: value });
    }
    if (!valid || conditions.length === 0) continue;
    conditions.sort((a, b) => (a.axis.tag < b.axis.tag ? -1 : a.axis.tag > b.axis.tag ? 1 : 0));
    entries.push({ base, target: name, conditions });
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
