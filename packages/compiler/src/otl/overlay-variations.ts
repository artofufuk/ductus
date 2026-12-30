/** Orthogonal overlay of multi-axis FeatureVariations condition boxes. */
import type { AxisRange } from "./feature-variations.js";
import type { ConditionalFeatures } from "./features.js";

type Box = Map<number, [min: number, max: number]>;
type FeatureLookupMap = Map<string, Map<string, number[]>>;

interface Region {
  box: Box;
  features: FeatureLookupMap;
}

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

function featuresKey(features: FeatureLookupMap): string {
  const parts: string[] = [];
  for (const tag of [...features.keys()].sort()) {
    const langs = features.get(tag)!;
    const langParts: string[] = [];
    for (const key of [...langs.keys()].sort()) {
      langParts.push(`${key}=${langs.get(key)!.join(",")}`);
    }
    parts.push(`${tag}:{${langParts.join(";")}}`);
  }
  return parts.join("|");
}

function sameBoxExcept(a: Box, b: Box): number | null | "same" {
  const axes = new Set([...a.keys(), ...b.keys()]);
  let diffAxis: number | null = null;
  for (const axis of axes) {
    const [aMin, aMax] = a.get(axis) ?? [-1, 1];
    const [bMin, bMax] = b.get(axis) ?? [-1, 1];
    if (Math.abs(aMin - bMin) <= EPS && Math.abs(aMax - bMax) <= EPS) continue;
    if (diffAxis !== null) return null;
    diffAxis = axis;
  }
  return diffAxis === null ? "same" : diffAxis;
}

function mergeAdjacent(regions: Region[]): Region[] {
  const out: Region[] = [];
  for (const region of regions) {
    const key = featuresKey(region.features);
    let merged = false;
    for (const existing of out) {
      if (featuresKey(existing.features) !== key) continue;
      const diff = sameBoxExcept(existing.box, region.box);
      if (diff === "same") {
        merged = true;
        break;
      }
      if (diff === null) continue;
      const [eMin, eMax] = existing.box.get(diff) ?? [-1, 1];
      const [rMin, rMax] = region.box.get(diff) ?? [-1, 1];
      if (Math.max(eMin, rMin) <= Math.min(eMax, rMax) + EPS) {
        const lo = Math.min(eMin, rMin);
        const hi = Math.max(eMax, rMax);
        if (lo <= -1 && hi >= 1) existing.box.delete(diff);
        else existing.box.set(diff, [lo, hi]);
        merged = true;
        break;
      }
    }
    if (!merged) out.push(region);
  }
  return out;
}

/**
 * Overlays FeatureVariations records so overlapping conditions on different
 * axes compose instead of shadowing each other. Single-axis inputs keep their
 * original order so single-axis fonts remain byte-identical.
 */
export function overlayConditionalFeatures(entries: readonly ConditionalFeatures[]): ConditionalFeatures[] {
  const nonEmpty = entries.filter(({ features }) =>
    [...features.values()].some((langs) => [...langs.values()].some((lookups) => lookups.length > 0))
  );
  if (nonEmpty.length <= 1) return nonEmpty;
  const axes = new Set(nonEmpty.flatMap(({ ranges }) => ranges.map(({ axis }) => axis)));
  if (axes.size <= 1) return nonEmpty;

  const regions: Region[] = [];
  for (const entry of nonEmpty) {
    const box = normalizeRanges(entry.ranges);
    const features = cloneFeatures(entry.features);
    if (features.size === 0) continue;
    // Compute intersections with every existing region; intersections inherit both sets of lookups.
    const overlaps: Region[] = [];
    for (const existing of regions) {
      const overlap = intersectBox(existing.box, box);
      if (!overlap) continue;
      overlaps.push({ box: overlap, features: mergeFeatures(existing.features, features) });
    }
    regions.unshift(...overlaps);
    regions.push({ box, features });
  }

  // Deduplicate identical boxes/features and merge touching boxes with identical substitutions.
  const deduped = new Map<string, Region>();
  for (const region of regions) {
    const boxKey = [...region.box].sort(([a], [b]) => a - b).map(([axis, [lo, hi]]) => `${axis}:${lo.toFixed(6)}..${hi.toFixed(6)}`).join(",");
    const prev = deduped.get(boxKey);
    if (!prev) deduped.set(boxKey, region);
    else prev.features = mergeFeatures(prev.features, region.features);
  }

  const ordered = [...deduped.values()].sort((a, b) => {
    if (b.box.size !== a.box.size) return b.box.size - a.box.size;
    // Within equal specificity, tighter lower bounds come first.
    const aAxes = [...a.box.keys()].sort((x, y) => x - y);
    const bAxes = [...b.box.keys()].sort((x, y) => x - y);
    for (let i = 0; i < Math.min(aAxes.length, bAxes.length); i++) {
      if (aAxes[i] !== bAxes[i]) return aAxes[i] - bAxes[i];
      const d = (b.box.get(bAxes[i])![0]) - (a.box.get(aAxes[i])![0]);
      if (Math.abs(d) > EPS) return d;
    }
    return 0;
  });

  const merged = mergeAdjacent(ordered);
  return merged.map(({ box, features }) => ({ ranges: boxToRanges(box), features }));
}
