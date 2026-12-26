/**
 * Letters that change at a weight or width, from the names of the glyphs:
 * `dollar.wght600` takes the place of `dollar` from 600 upwards, as the
 * alternate layers of other programs do.
 */
import type { DesignAxis } from "@ductus/shared";

const NAMED = /^(.+)\.(\w{4})(\d+)$/;

export function conditionalForms(glyphs: ReadonlySet<string>, axes: readonly DesignAxis[]): string[] {
  const byPlace = new Map<string, { axis: DesignAxis; from: number; rules: Map<string, string> }>();
  for (const name of glyphs) {
    const [, base, tag, value] = NAMED.exec(name) ?? [];
    const axis = axes.find((own) => own.tag === tag);
    if (!axis || !glyphs.has(base) || Number(value) <= axis.min || Number(value) > axis.max) continue;
    const place = byPlace.get(`${tag}${value}`) ?? { axis, from: Number(value), rules: new Map() };
    place.rules.set(base, name);
    byPlace.set(`${tag}${value}`, place);
  }
  // The first set that holds is the one that counts, so the narrower ranges come first and have all that also holds in them
  const places = [...byPlace.values()].sort((a, b) => (a.axis.tag < b.axis.tag ? -1 : a.axis.tag > b.axis.tag ? 1 : b.from - a.from));
  return places.flatMap(({ axis, from, rules }) => {
    const all = new Map(places.filter((other) => other.axis === axis && other.from < from).sort((a, b) => a.from - b.from).flatMap((other) => [...other.rules]));
    for (const [base, name] of rules) all.set(base, name);
    const where = `from_${axis.tag}_${from}`;
    return [
      `conditionset ${where} {`,
      `  ${axis.tag} ${from} ${axis.max};`,
      `} ${where};`,
      `variation rvrn ${where} {`,
      ...[...all].map(([base, name]) => `  sub ${base} by ${name};`),
      "} rvrn;",
      ""
    ];
  });
}
