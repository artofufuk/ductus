/** Orthogonal overlay of multi-axis FeatureVariations condition boxes. */
import type { AxisRange } from "./feature-variations.js";
import type { ConditionalFeatures } from "./features.js";

type Box = Map<number, [min: number, max: number]>;
type FeatureLookupMap = Map<string, Map<string, number[]>>;

const EPS = 1e-6;

function normalizeRanges(ranges: readonly AxisRange[]): Box {
  const box: Box = new Map();
  for (const { axis, min, max } of ranges) {
    if (min <= -1 && max >= 1) continue;
    const prev = box.get(axis);
    if (prev) box.set(axis, [Math.max(prev[0], min), Math.min(prev[1], max)]);
    else box.set(axis, [min, max]);
  }
  return box;
}

function boxToRanges(box: Box): AxisRange[] {
  return [...box]
    .sort(([a], [b]) => a - b)
    .map(([axis, [min, max]]) => ({ axis, min, max }));
}

function intersectBox(a: Box, b: Box): Box | null {
  const out: Box = new Map();
  const axes = new Set([...a.keys(), ...b.keys()]);
  for (const axis of axes) {
    const [aMin, aMax] = a.get(axis) ?? [-1, 1];
    const [bMin, bMax] = b.get(axis) ?? [-1, 1];
    const lo = Math.max(aMin, bMin);
    const hi = Math.min(aMax, bMax);
    if (lo > hi + EPS) return null;
    if (lo > -1 || hi < 1) out.set(axis, [lo, hi]);
  }
  return out;
}

function cloneFeatures(source: ReadonlyMap<string, ReadonlyMap<string, number[]>>): FeatureLookupMap {
  const out: FeatureLookupMap = new Map();
  for (const [tag, langs] of source) {
    const copy = new Map<string, number[]>();
    for (const [key, lookups] of langs) {
      if (lookups.length > 0) copy.set(key, [...new Set(lookups)].sort((a, b) => a - b));
    }
    if (copy.size > 0) out.set(tag, copy);
  }
  return out;
}

function mergeFeatures(a: FeatureLookupMap, b: ReadonlyMap<string, ReadonlyMap<string, number[]>>): FeatureLookupMap {
  const out = cloneFeatures(a);
  for (const [tag, langs] of b) {
    let target = out.get(tag);
    if (!target) {
      target = new Map();
      out.set(tag, target);
    }
    for (const [key, lookups] of langs) {
      if (lookups.length === 0) continue;
      const merged = new Set([...(target.get(key) ?? []), ...lookups]);
      target.set(key, [...merged].sort((x, y) => x - y));
    }
  }
  return out;
}

const boxKey = (box: Box): string =>
  [...box]
    .sort(([a], [b]) => a - b)
    .map(([axis, [lo, hi]]) => `${axis}:${lo.toFixed(6)}..${hi.toFixed(6)}`)
    .join(",");

function contains(outer: Box, inner: Box): boolean {
  for (const [axis, [min, max]] of outer) {
    const [lo, hi] = inner.get(axis) ?? [-1, 1];
    if (lo < min - EPS || hi > max + EPS) return false;
  }
  return true;
}

/**
 * Overlays FeatureVariations records: a font shows its features by the first
 * record that fits and ignores the rest, so entries that hold at the same time
 * get a record for the place that they share, with the lookups of all of them.
 *
 * `covers` tells whether the lookups of an entry leave nothing to do for those
 * of a later one. Where that is so for all that overlap, as in the records
 * generated for a single axis, the entries are right as they stand.
 */
export function overlayConditionalFeatures(
  entries: readonly ConditionalFeatures[],
  covers: (first: ConditionalFeatures, later: ConditionalFeatures) => boolean = () => false
): ConditionalFeatures[] {
  const nonEmpty = entries.filter(({ features }) => [...features.values()].some((langs) => [...langs.values()].some((lookups) => lookups.length > 0)));
  const own = nonEmpty.map((entry) => ({ box: normalizeRanges(entry.ranges), features: entry.features }));
  const isRightAsItStands = own.every(({ box }, i) => own.slice(i + 1).every((later, k) => !intersectBox(box, later.box) || covers(nonEmpty[i], nonEmpty[i + 1 + k])));
  if (isRightAsItStands) return nonEmpty;

  // Every box in which some of the entries hold together. Kept once each: the ways to get to one double with every entry.
  const boxes = new Map<string, Box>();
  for (const { box } of own) {
    for (const other of [box, ...[...boxes.values()].flatMap((existing) => intersectBox(existing, box) ?? [])]) {
      const key = boxKey(other);
      if (!boxes.has(key)) boxes.set(key, other);
    }
  }

  // The first record that fits is the one that counts. The entries that hold at a place all hold in the box they
  // have in common, and in no box around it do more of them hold: so the boxes with the most entries come first.
  return [...boxes.values()]
    .map((box) => ({ box, holding: own.filter((entry) => contains(entry.box, box)) }))
    .sort((a, b) => b.holding.length - a.holding.length)
    .map(({ box, holding }) => ({
      ranges: boxToRanges(box),
      features: holding.reduce<FeatureLookupMap>((all, { features }) => mergeFeatures(all, features), new Map()),
    }));
}
