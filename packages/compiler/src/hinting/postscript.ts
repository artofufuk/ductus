/**
 * Stem hints of a glyph for Type 2 charstrings, as Adobe's autohinter gives
 * them: every stroke, the ends of letters in an alignment zone, and a change of
 * hints where strokes would be hinted over each other.
 */
import type { GlyphContour } from "@ductus/shared";
import { findEdges, findStems, type Edge } from "./edges.js";
import { controlRing, isFootZone, shortestEdge, widestStem, type Hinting } from "./zones.js";

export interface StemHint {
  /** As it is written: the lower edge and the width, or a ghost with a width of -20 or -21. */
  at: number;
  width: number;
}

/** A point on the lower and on the upper edge of a stem, as [contour, control point]. */
export interface StemEdges {
  lower: [number, number];
  upper: [number, number];
}

export interface CharstringHints {
  horizontal: StemHint[];
  vertical: StemHint[];
  /** The hints to use from a point on, by contour and node: numbers of horizontal ones, then of vertical ones. Null when all are used throughout. */
  masks: Map<string, ReadonlySet<number>> | null;
  /** Where the stems were found, in the same order. */
  edges: { horizontal: StemEdges[]; vertical: StemEdges[] };
}

/** Widths that say that only one edge is meant. */
const GHOST = { top: -20, bottom: -21 };
/** As many as fit the stack of the interpreter, with the width of the glyph. */
const MOST_HINTS = 22;

interface Candidate extends StemHint {
  /** What it covers. */
  low: number;
  high: number;
  /** How much of the outline runs along it. */
  weight: number;
  nodes: Set<string>;
  edges: StemEdges;
}

export const nodeKey = (contour: number, node: number) => `${contour} ${node}`;

const conflicts = (a: Candidate, b: Candidate) => a.low <= b.high && b.low <= a.high;

export function charstringHints(contours: readonly GlyphContour[], { zones }: Hinting, unitsPerEm: number): CharstringHints | null {
  const used = contours.flatMap((contour, c) => (contour.closed && contour.nodes.length >= 2 ? [{ contour, c }] : []));
  const rings = used.map(({ contour }) => controlRing(contour));
  if (rings.length === 0) return null;
  // Which node each control point belongs to
  const owners = used.map(({ contour, c }) => contour.nodes.flatMap(({ degree }, i) => {
    const next = (i + 1) % contour.nodes.length;
    return degree === 3 ? [nodeKey(c, i), nodeKey(c, i), nodeKey(c, next)] : degree === 2 ? [nodeKey(c, i), nodeKey(c, i)] : [nodeKey(c, i)];
  }));
  const nodesOf = (edge: Edge) => edge.points.map(([r, p]) => owners[r][p]);
  const pointOf = ({ points: [[r, p]] }: Edge): [number, number] => [used[r].c, p];
  const weightOf = ({ from, to }: Edge) => to - from;

  const candidatesOf = (axis: 0 | 1): Candidate[] => {
    const edges = findEdges(rings, axis, true, shortestEdge(unitsPerEm));
    const byRange = new Map<string, Candidate>();
    const add = (at: number, width: number, own: Edge[]) => {
      const key = `${at} ${width}`;
      const isGhost = width < 0;
      const edge = width === GHOST.bottom ? at + GHOST.bottom : at;
      const candidate = byRange.get(key) ?? { at, width, low: isGhost ? edge : at, high: isGhost ? edge : at + width, weight: 0, nodes: new Set<string>(), edges: { lower: pointOf(own[0]), upper: pointOf(own[own.length - 1]) } };
      for (const one of own) {
        candidate.weight += weightOf(one);
        for (const node of nodesOf(one)) candidate.nodes.add(node);
      }
      byRange.set(key, candidate);
    };
    const paired = new Set<Edge>();
    for (const { lower, upper, width } of findStems(edges, widestStem(unitsPerEm))) {
      add(lower.at, width, [lower, upper]);
      paired.add(lower).add(upper);
    }
    if (axis === 0) {
      // Ends of letters without a stroke behind them, like the foot of an l
      for (const edge of edges) {
        if (paired.has(edge)) continue;
        const inZone = zones.some(({ position, overshoot }) => edge.isLower === isFootZone({ position, overshoot }) && edge.at >= Math.min(position, position + overshoot) - 1 && edge.at <= Math.max(position, position + overshoot) + 1);
        if (inZone) add(edge.isLower ? edge.at - GHOST.bottom : edge.at, edge.isLower ? GHOST.bottom : GHOST.top, [edge]);
      }
    }
    return [...byRange.values()].sort((a, b) => b.weight - a.weight).slice(0, MOST_HINTS).sort((a, b) => a.low - b.low || a.high - b.high);
  };

  const horizontal = candidatesOf(0);
  const vertical = candidatesOf(1);
  if (horizontal.length + vertical.length === 0) return null;
  const all = [...horizontal, ...vertical];
  const isLevel = (i: number) => i < horizontal.length;
  const clash = (i: number, k: number) => isLevel(i) === isLevel(k) && conflicts(all[i], all[k]);
  const heaviestFirst = all.map((_, i) => i).sort((a, b) => all[b].weight - all[a].weight);
  const isFree = all.every((_, i) => all.every((__, k) => i === k || !clash(i, k)));
  const plain = ({ at, width }: Candidate): StemHint => ({ at, width });
  const edges = { horizontal: horizontal.map((own) => own.edges), vertical: vertical.map((own) => own.edges) };
  if (isFree) return { horizontal: horizontal.map(plain), vertical: vertical.map(plain), masks: null, edges };

  // Along the outline: hints stay until a point needs one that clashes with them
  const needs = new Map<string, number[]>();
  for (const i of heaviestFirst) {
    for (const node of all[i].nodes) {
      const own = needs.get(node) ?? [];
      if (own.every((k) => !clash(i, k))) needs.set(node, [...own, i]);
    }
  }
  const masks = new Map<string, ReadonlySet<number>>();
  let start = "";
  let current: number[] = [];
  const finish = () => {
    if (start === "") return;
    const mask = [...current];
    for (const i of heaviestFirst) if (!mask.includes(i) && mask.every((k) => !clash(i, k))) mask.push(i);
    masks.set(start, new Set(mask));
  };
  for (const { contour, c } of used) {
    contour.nodes.forEach((_, i) => {
      const node = nodeKey(c, i);
      const own = needs.get(node) ?? [];
      if (start === "" || own.some((k) => current.some((other) => other !== k && clash(k, other)))) {
        finish();
        start = node;
        current = [];
      }
      for (const k of own) if (!current.includes(k)) current.push(k);
    });
  }
  finish();
  return { horizontal: horizontal.map(plain), vertical: vertical.map(plain), masks, edges };
}

/** What the Private DICT says about the zones and the stems of the font. */
export interface PrivateHints {
  blueValues: number[];
  otherBlues: number[];
  blueScale: number;
  /** Undefined for what every program takes, 7. */
  blueShift: number | undefined;
  /** The zones are exact, so nothing around them counts. */
  blueFuzz: number;
  standardHorizontal: number | null;
  standardVertical: number | null;
  snapHorizontal: number[];
  snapVertical: number[];
}

const DEFAULT_BLUE_SCALE = 0.039625;

export function privateHints({ zones, horizontalStems, verticalStems, blueScale, blueShift, blueFuzz }: Hinting): PrivateHints {
  const pairs = zones.map(({ position, overshoot }) => ({ range: [Math.min(position, position + overshoot), Math.max(position, position + overshoot)], isFoot: isFootZone({ position, overshoot }), position }));
  const feet = pairs.filter(({ isFoot }) => isFoot);
  // The zone at the baseline comes first, before the heads
  const baseline = feet.reduce<(typeof feet)[number] | null>((best, own) => (best === null || Math.abs(own.position) < Math.abs(best.position) ? own : best), null);
  const heads = pairs.filter(({ isFoot, range }) => !isFoot && (baseline === null || range[0] > baseline.range[1])).slice(0, baseline ? 6 : 7);
  const tallest = Math.max(1, ...pairs.map(({ range }) => range[1] - range[0]));
  const sorted = (values: number[]) => [...new Set(values)].sort((a, b) => a - b).slice(0, 12);
  return {
    blueValues: [...(baseline ? [baseline] : []), ...heads].flatMap(({ range }) => range),
    otherBlues: feet.filter((zone) => zone !== baseline && baseline !== null && zone.range[1] < baseline.range[0]).slice(0, 5).flatMap(({ range }) => range),
    // Adobe's limit: the tallest zone is less than a pixel at the size where overshoots begin
    blueShift,
    blueFuzz: blueFuzz ?? 0,
    blueScale: Math.min(blueScale ?? DEFAULT_BLUE_SCALE, Math.floor((0.99 / tallest) * 1e6) / 1e6),
    standardHorizontal: horizontalStems[0] ?? null,
    standardVertical: verticalStems[0] ?? null,
    snapHorizontal: sorted(horizontalStems),
    snapVertical: sorted(verticalStems),
  };
}
