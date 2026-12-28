/** Metrics keys: sidebearings and widths that follow those of other glyphs. */
import type { FontProject, GlyphData } from "@ductus/shared";
import { defaultMasterId } from "../interpolation/index.js";
import { getSidebearings, partsFirst, partUsers, setAdvanceWidth, setSidebearings } from "./sidebearings.js";

type Side = "left" | "right" | "width";

const KEY_FIELDS = [
  ["left", "leftMetricsKey"],
  ["right", "rightMetricsKey"],
  ["width", "widthMetricsKey"],
] as const;

/** A number, or the metric of another glyph with a change to it. */
type MetricsKey =
  | { literal: number }
  | { glyph: string; opposite: boolean; operator?: string; operand: number };

export interface MetricsKeyError {
  glyph: string;
  message: string;
}

/**
 * Parses metric key expressions such as:
 *   =H, =|H, =H+10, =O*0.95, =O-5, =|n+10, =50
 * Null when `raw` is none.
 */
function parseMetricsKey(raw: string): MetricsKey | null {
  const body = raw.trim().replace(/^={1,2}/, "").trim();
  if (/^[+-]?\d+(\.\d+)?$/.test(body)) return { literal: Number(body) };
  const match = /^(\|)?([A-Za-z0-9._]+)\s*(?:([+\-*/])\s*([+-]?\d+(?:\.\d+)?))?$/.exec(body);
  if (!match) return null;
  const [, opposite, glyph, operator, operand] = match;
  return { glyph, opposite: opposite !== undefined, operator, operand: Number(operand) };
}

/** The keys of a glyph for an em with `factor` times as many units: what is added to another letter goes along, what it is multiplied by stays. */
export function scaleMetricsKeys(glyph: GlyphData, factor: number): Partial<GlyphData> {
  const scaled: Partial<GlyphData> = {};
  for (const [, field] of KEY_FIELDS) {
    const raw = glyph[field];
    const key = raw === undefined ? null : parseMetricsKey(raw);
    if (!key) continue;
    if ("literal" in key) scaled[field] = `=${Math.round(key.literal * factor)}`;
    else if (key.operator === "+" || key.operator === "-") scaled[field] = `=${key.opposite ? "|" : ""}${key.glyph}${key.operator}${Math.round(key.operand * factor)}`;
  }
  return scaled;
}

/** The value a key gives, in whole units, or a message that says why it gives none. */
function evaluate(project: FontProject, key: MetricsKey, side: Side, masterId?: string): number | string {
  if ("literal" in key) return Math.round(key.literal);
  if (!project.glyphs[key.glyph]) return `Referenced glyph '${key.glyph}' does not exist.`;
  const { lsb, rsb, advanceWidth } = getSidebearings(project, key.glyph, masterId);
  const value = side === "width" ? advanceWidth : (side === "left") !== key.opposite ? lsb : rsb;
  switch (key.operator) {
    case "+":
      return Math.round(value + key.operand);
    case "-":
      return Math.round(value - key.operand);
    case "*":
      return Math.round(value * key.operand);
    case "/":
      return key.operand === 0 ? "Division by zero in metrics key." : Math.round(value / key.operand);
    default:
      return Math.round(value);
  }
}

type GlyphKeys = Map<Side, MetricsKey>;

/** The keys of each glyph in `names` that has any. */
function parseKeys(project: FontProject, names: readonly string[], errors: MetricsKeyError[]): Map<string, GlyphKeys> {
  const parsed = new Map<string, GlyphKeys>();
  for (const name of names) {
    const glyph = project.glyphs[name];
    if (!glyph) {
      errors.push({ glyph: name, message: `Glyph '${name}' not found.` });
      continue;
    }
    const keys: GlyphKeys = new Map();
    for (const [side, field] of KEY_FIELDS) {
      const raw = glyph[field] ?? "";
      if (raw.trim() === "") continue;
      const key = parseMetricsKey(raw);
      if (key) keys.set(side, key);
      else errors.push({ glyph: name, message: `Invalid ${side} metrics key '${raw}'.` });
    }
    if (keys.size > 0) parsed.set(name, keys);
  }
  return parsed;
}

/** Glyphs after the ones their keys refer to. Those that depend on themselves are reported and left out. */
function dependencyOrder(parsed: Map<string, GlyphKeys>, errors: MetricsKeyError[]): string[] {
  const order: string[] = [];
  const cyclic = new Set<string>();
  const done = new Set<string>();
  const path: string[] = [];
  const reject = (glyph: string, message: string) => {
    if (!cyclic.has(glyph)) errors.push({ glyph, message });
    cyclic.add(glyph);
  };
  const visit = (name: string) => {
    if (done.has(name)) return;
    if (path.includes(name)) {
      const cycle = path.slice(path.indexOf(name));
      for (const glyph of cycle) reject(glyph, `Cyclic metrics key dependency involving '${[...cycle, name].join(" -> ")}'.`);
      return;
    }
    path.push(name);
    const references = new Set([...parsed.get(name)!.values()].flatMap((key) => ("glyph" in key ? [key.glyph] : [])));
    for (const reference of references) {
      if (reference === name) reject(name, `Self-referential metrics key on '${name}'.`);
      else if (parsed.has(reference)) visit(reference);
    }
    path.pop();
    done.add(name);
    if (!cyclic.has(name)) order.push(name);
  };
  for (const name of parsed.keys()) visit(name);
  return order;
}

/**
 * Applies leftMetricsKey, rightMetricsKey, and widthMetricsKey across the specified
 * glyphs (or all glyphs in the project) in topological dependency order, with cycle detection.
 */
export function applyMetricsKeys(
  project: FontProject,
  glyphNames: readonly string[] = Object.keys(project.glyphs),
  masterId = defaultMasterId(project)
): { project: FontProject; changed: string[]; errors: MetricsKeyError[] } {
  const errors: MetricsKeyError[] = [];
  const parsed = parseKeys(project, partsFirst(project, glyphNames, masterId), errors);
  if (parsed.size === 0) return { project, changed: [], errors };
  const users = partUsers(project, masterId);
  const changed: string[] = [];
  let current = project;
  for (const name of dependencyOrder(parsed, errors)) {
    const values: Partial<Record<Side, number>> = {};
    for (const [side, key] of parsed.get(name)!) {
      const value = evaluate(current, key, side, masterId);
      if (typeof value === "number") values[side] = value;
      else errors.push({ glyph: name, message: value });
    }
    const before = getSidebearings(current, name, masterId);
    current = setSidebearings(current, name, { lsb: values.left, rsb: values.right }, masterId, users);
    if (values.width !== undefined) current = setAdvanceWidth(current, name, values.width, masterId, users);
    const after = getSidebearings(current, name, masterId);
    if ((["lsb", "rsb", "advanceWidth"] as const).some((field) => Math.abs(after[field] - before[field]) > 1e-6)) changed.push(name);
  }
  return { project: current, changed, errors };
}
