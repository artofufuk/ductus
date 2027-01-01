/** Variable positioning scalars: `(wght=400:5 wght=700:20)` and multi-axis `(wght=400,wdth=100:5 wght=700:20)`. */
import type { RegionDelta } from "../variable/model.js";
import { VariationModel } from "../variable/model.js";
import type { VariationRows } from "../variable/variation-rows.js";
import type { Diagnostics } from "./diagnostics.js";
import type { LayoutAxis } from "./index.js";
import { integer, type Token } from "./lexer.js";
import type { Statement } from "./statements.js";

export interface VariableScalarEntry {
  location: Record<string, number>;
  value: number;
}

export interface VariableScalar {
  defaultValue: number;
  entries: VariableScalarEntry[];
  /** Non-zero region deltas relative to `defaultValue`; empty when constant. */
  deltas: RegionDelta[];
}

/** Parses a number token (integer or decimal). */
function numberOf(token: Token | undefined): number | null {
  if (!token || !/^-?\d+(?:\.\d+)?$/.test(token.text)) return null;
  const n = Number(token.text);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parses a parenthesized variable scalar starting at `(`:
 *   `(axis=val[,axis=val]:num ...)`
 * Returns the parsed scalar and next token index, or null if malformed/invalid.
 */
export function parseVariableScalar(
  tokens: Token[],
  at: number,
  axes: readonly LayoutAxis[] | undefined,
  diagnostics?: Diagnostics,
  rule?: Statement
): { value: VariableScalar; next: number } | null {
  if (tokens[at]?.text !== "(") return null;
  let i = at + 1;
  const entries: VariableScalarEntry[] = [];
  while (i < tokens.length && tokens[i].text !== ")") {
    const location: Record<string, number> = {};
    while (i < tokens.length) {
      const axisTok = tokens[i];
      if (!axisTok || tokens[i + 1]?.text !== "=") return null;
      const coord = numberOf(tokens[i + 2]);
      if (coord === null) return null;
      location[axisTok.text] = coord;
      i += 3;
      if (tokens[i]?.text === ",") {
        i++;
        continue;
      }
      break;
    }
    if (Object.keys(location).length === 0 || tokens[i]?.text !== ":") return null;
    const val = numberOf(tokens[i + 1]);
    if (val === null) return null;
    entries.push({ location, value: Math.round(val) });
    i += 2;
  }
  if (tokens[i]?.text !== ")" || entries.length === 0) return null;
  const next = i + 1;

  // Static font without axes: pick the first value and warn.
  if (!axes || axes.length === 0) {
    if (diagnostics && rule) {
      diagnostics.warn(rule, "used the first value of a variable scalar in a font without axes", "GPOS");
    }
    const defaultValue = entries[0].value;
    return { value: { defaultValue, entries, deltas: [] }, next };
  }

  const byTag = new Map(axes.map((a) => [a.tag, a]));
  const normLocations: Record<string, number>[] = [];
  const values: number[] = [];
  for (const entry of entries) {
    const loc: Record<string, number> = {};
    for (const [tag, coord] of Object.entries(entry.location)) {
      const axis = byTag.get(tag);
      if (!axis) {
        if (diagnostics && rule) diagnostics.warn(rule, `unknown axis '${tag}' in variable scalar`, "GPOS");
        return null;
      }
      if (coord < axis.min || coord > axis.max) {
        if (diagnostics && rule) diagnostics.warn(rule, `coordinate ${tag}=${coord} is outside [${axis.min}, ${axis.max}]`, "GPOS");
        return null;
      }
      const n = axis.normalize(coord);
      if (n !== 0) loc[tag] = n;
    }
    normLocations.push(loc);
    values.push(entry.value);
  }

  let originIdx = normLocations.findIndex((loc) => Object.keys(loc).length === 0);
  if (originIdx < 0) {
    // Allow linear interpolation across a single axis when entries bracket the origin.
    const axisKeys = new Set(normLocations.flatMap((loc) => Object.keys(loc)));
    if (axisKeys.size === 1) {
      const [onlyAxis] = axisKeys;
      const sorted = normLocations.map((loc, idx) => ({ n: loc[onlyAxis] ?? 0, v: values[idx] })).sort((a, b) => a.n - b.n);
      const below = [...sorted].reverse().find((p) => p.n < 0);
      const above = sorted.find((p) => p.n > 0);
      if (below && above) {
        const t = -below.n / (above.n - below.n);
        originIdx = normLocations.length;
        normLocations.push({});
        values.push(Math.round(below.v + (above.v - below.v) * t));
      } else {
        if (diagnostics && rule) diagnostics.warn(rule, "variable scalar must include the default axis location or bracket it", "GPOS");
        return null;
      }
    } else {
      if (diagnostics && rule) diagnostics.warn(rule, "variable scalar must include the default axis location", "GPOS");
      return null;
    }
  }

  // Deduplicate identical normalized locations (first value wins if identical; reject conflicts).
  const seen = new Map<string, number>();
  const uniqLocs: Record<string, number>[] = [];
  const uniqVals: number[] = [];
  for (let k = 0; k < normLocations.length; k++) {
    const key = Object.entries(normLocations[k]).sort(([a], [b]) => a.localeCompare(b)).map(([a, v]) => `${a}=${v}`).join(",");
    const prev = seen.get(key);
    if (prev !== undefined) {
      if (uniqVals[prev] !== values[k]) {
        if (diagnostics && rule) diagnostics.warn(rule, "conflicting values at the same location in variable scalar", "GPOS");
        return null;
      }
      continue;
    }
    seen.set(key, uniqLocs.length);
    uniqLocs.push(normLocations[k]);
    uniqVals.push(values[k]);
  }

  const defaultValue = uniqVals[seen.get("")!];
  const model = new VariationModel(uniqLocs, axes.map((a) => a.tag));
  const rawDeltas = model.regionDeltas(uniqVals);
  const deltas = rawDeltas.filter((d) => d.delta !== 0);
  return { value: { defaultValue, entries, deltas }, next };
}

/** Registers a scalar's deltas in `rows`, returning its VariationIndex or undefined when constant. */
export function registerScalarDelta(scalar: VariableScalar | undefined, rows: VariationRows | undefined): number | undefined {
  if (!scalar || scalar.deltas.length === 0 || !rows) return undefined;
  return rows.add(scalar.deltas);
}

/** Formats a value across master places as `(wght=400:5 wght=700:20)` or a plain integer when constant. */
export function formatVariableValue(defaultValue: number, samples: readonly { location: string; value: number }[]): string {
  if (samples.length <= 1 || samples.every((s) => s.value === defaultValue)) return String(Math.round(defaultValue));
  return `(${samples.map((s) => `${s.location}:${Math.round(s.value)}`).join(" ")})`;
}

/** Parses either a plain integer or a variable scalar token sequence. */
export function parseNumberOrScalar(
  tokens: Token[],
  at: number,
  axes: readonly LayoutAxis[] | undefined,
  diagnostics?: Diagnostics,
  rule?: Statement
): { num: number; scalar?: VariableScalar; next: number } | null {
  const plain = integer(tokens[at]);
  if (plain !== null) return { num: plain, next: at + 1 };
  const scalar = parseVariableScalar(tokens, at, axes, diagnostics, rule);
  if (!scalar) return null;
  return { num: scalar.value.defaultValue, scalar: scalar.value, next: scalar.next };
}
