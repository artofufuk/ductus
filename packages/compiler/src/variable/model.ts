/**
 * Interpolation between masters: a port of fontTools.varLib.models, so that
 * deltas are the ones varLib writes with IUP optimization off.
 */

/** Normalized axis positions; an axis left out is at its default, 0. */
export type Location = Record<string, number>;
/** Where along an axis a region starts, peaks and ends. */
export type Tent = [lower: number, peak: number, upper: number];
/** The region of the design space in which a set of deltas applies, by axis. */
export type Support = Record<string, Tent>;

/** A delta of one value, and the region it applies in. */
export interface RegionDelta {
  support: Support;
  delta: number;
}

/** Python's round(): halves go to the even neighbour. */
function roundHalfEven(x: number): number {
  return Math.abs(x - Math.trunc(x)) === 0.5 ? 2 * Math.round(x / 2) : Math.round(x);
}

/** A position between `min` and `max` on a scale of -1 to 1 around `def`. */
export function normalizeValue(value: number, min: number, def: number, max: number): number {
  const v = Math.max(min, Math.min(max, value));
  if (v === def || min === max) return 0;
  if ((v < def && min !== def) || (v > def && max === def)) return (v - def) / (def - min);
  return (v - def) / (max - def);
}

/** `value` where the map of an axis puts it; without a map it stays. */
export function mapValue(map: readonly (readonly [from: number, to: number])[] | undefined, value: number): number {
  if (!map || map.length === 0) return value;
  if (value <= map[0][0]) return value + map[0][1] - map[0][0];
  for (let i = 1; i < map.length; i++) {
    const [[fromA, toA], [fromB, toB]] = [map[i - 1], map[i]];
    if (value <= fromB) return fromB === fromA ? toB : toA + ((value - fromA) / (fromB - fromA)) * (toB - toA);
  }
  const [from, to] = map[map.length - 1];
  return value + to - from;
}

/** Rounded to F2Dot14, halves up, as varLib quantizes master locations. */
export function quantize(v: number): number {
  return Math.floor(v * 16384 + 0.5) / 16384;
}

/** How much of a region's deltas applies at `location`, 0 to 1. */
function supportScalar(location: Location, support: Support): number {
  let scalar = 1;
  for (const [axis, [lower, peak, upper]] of Object.entries(support)) {
    if (peak === 0 || lower > peak || peak > upper || (lower < 0 && upper > 0)) continue;
    const v = location[axis] ?? 0;
    if (v === peak) continue;
    if (v <= lower || upper <= v) return 0;
    scalar *= v < peak ? (v - lower) / (peak - lower) : (v - upper) / (peak - upper);
  }
  return scalar;
}

type SortKey = (number | string)[][];

function compareKeys(a: SortKey, b: SortKey): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    for (let k = 0; k < Math.min(x.length, y.length); k++) {
      if (x[k] < y[k]) return -1;
      if (x[k] > y[k]) return 1;
    }
    if (x.length !== y.length) return x.length - y.length;
  }
  return a.length - b.length;
}

/** The order varLib puts masters in (getMasterLocationsSortKeyFunc): simplest locations first. */
function sortKeyFor(locations: Location[], axisOrder: string[]): (location: Location) => SortKey {
  const onAxis = new Map<string, Set<number>>();
  for (const location of locations) {
    const [entry, ...others] = Object.entries(location);
    if (!entry || others.length > 0) continue;
    onAxis.set(entry[0], (onAxis.get(entry[0]) ?? new Set([0])).add(entry[1]));
  }
  return (location) => {
    const axes = Object.keys(location);
    const known = axisOrder.filter((axis) => axis in location);
    const ordered = [...known, ...axes.filter((axis) => !axisOrder.includes(axis)).sort()];
    return [
      [axes.length],
      [-axes.filter((axis) => onAxis.get(axis)?.has(location[axis])).length],
      ordered.map((axis) => (known.includes(axis) ? axisOrder.indexOf(axis) : 0x10000)),
      ordered,
      ordered.map((axis) => Math.sign(location[axis])),
      ordered.map((axis) => Math.abs(location[axis])),
    ];
  };
}

const axesOf = (record: object) => Object.keys(record).sort().join(",");

/**
 * The region of each master (_computeMasterSupports): from the default to the
 * end of each axis, cut back where an earlier master on the same axes lies
 * inside it.
 */
function masterSupports(locations: Location[]): Support[] {
  const supports: Support[] = locations.map((location) =>
    Object.fromEntries(Object.entries(location).map(([axis, v]): [string, Tent] => [axis, v > 0 ? [0, v, 1] : [-1, v, 0]]))
  );
  supports.forEach((support, i) => {
    for (const earlier of supports.slice(0, i)) {
      if (axesOf(earlier) !== axesOf(support)) continue;
      const inside = Object.entries(support).every(([axis, [lower, peak, upper]]) => {
        const p = earlier[axis][1];
        return p === peak || (lower < p && p < upper);
      });
      if (inside) Object.assign(support, narrowed(support, earlier));
    }
  });
  return supports;
}

/** The axes on which cutting `support` back to the peak of `earlier` keeps most of it, with their new tents. */
function narrowed(support: Support, earlier: Support): Support {
  let best: Support = {};
  let bestRatio = -1;
  for (const [axis, [, value]] of Object.entries(earlier)) {
    const [lower, peak, upper] = support[axis];
    if (value === peak) continue;
    const below = value < peak;
    const ratio = (value - peak) / ((below ? lower : upper) - peak);
    if (ratio > bestRatio) best = {};
    if (ratio < bestRatio) continue;
    bestRatio = ratio;
    best[axis] = below ? [value, peak, upper] : [lower, peak, value];
  }
  return best;
}

export class VariationModel {
  /** Master locations in the model's order, the default first; zero axes left out. */
  readonly locations: Location[];
  /** The region of each master's deltas, in the same order. */
  readonly supports: Support[];
  /** For each master, the earlier ones that contribute at its location, and how much. */
  private readonly weights: { index: number; scalar: number }[][];
  /** Index of each location among the masters given. */
  private readonly masterIndex: number[];
  private readonly subModels = new Map<string, VariationModel>();

  constructor(
    readonly origLocations: Location[],
    readonly axisOrder: string[]
  ) {
    const masters = origLocations.map((location) => Object.fromEntries(Object.entries(location).filter(([, v]) => v !== 0)));
    const keyOf = (location: Location) => JSON.stringify(Object.entries(location).sort(([a], [b]) => (a < b ? -1 : 1)));
    if (new Set(masters.map(keyOf)).size !== masters.length) throw new Error("Master locations must be unique");
    if (!masters.some((location) => Object.keys(location).length === 0)) throw new Error("No master at the default location");

    const sortKey = sortKeyFor(masters, axisOrder);
    const order = masters.map((location, index) => ({ location, index, key: sortKey(location) }));
    order.sort((a, b) => compareKeys(a.key, b.key));
    this.locations = order.map(({ location }) => location);
    this.masterIndex = order.map(({ index }) => index);
    this.supports = masterSupports(this.locations);
    this.weights = this.locations.map((location, i) =>
      this.supports
        .slice(0, i)
        .map((support, index) => ({ index, scalar: supportScalar(location, support) }))
        .filter(({ scalar }) => scalar !== 0)
    );
  }

  /** The model over the masters whose items are not null, and those items. */
  subModel<T>(items: (T | null)[]): { model: VariationModel; items: T[] } {
    const present = items.filter((item): item is T => item !== null);
    if (present.length === items.length) return { model: this, items: present };
    const key = items.map((item) => (item === null ? "0" : "1")).join("");
    let model = this.subModels.get(key);
    if (!model) {
      model = new VariationModel(this.origLocations.filter((_, i) => items[i] !== null), this.axisOrder);
      this.subModels.set(key, model);
    }
    return { model, items: present };
  }

  /**
   * Deltas per support for one list of values per master, rounded as varLib
   * rounds them. The first list holds the default master's values.
   */
  getDeltas(masterValues: number[][]): number[][] {
    const deltas: number[][] = [];
    this.weights.forEach((weights, i) => {
      const own = masterValues[this.masterIndex[i]].slice();
      for (const { index, scalar } of weights) {
        const other = deltas[index];
        for (let k = 0; k < own.length; k++) own[k] -= other[k] * scalar;
      }
      deltas.push(own.map(roundHalfEven));
    });
    return deltas;
  }

  /**
   * How much each master given contributes at `location`: the sum of their
   * values by these weights is what a renderer computes from the deltas, up to
   * their rounding (getMasterScalars in fontTools).
   */
  masterScalars(location: Location): number[] {
    const scalars = this.supports.map((support) => supportScalar(location, support));
    for (let i = scalars.length - 1; i >= 0; i--) {
      for (const { index, scalar } of this.weights[i]) scalars[index] -= scalars[i] * scalar;
    }
    const byMaster = scalars.map(() => 0);
    this.masterIndex.forEach((master, i) => {
      byMaster[master] = scalars[i];
    });
    return byMaster;
  }

  /** The deltas of one value per master that are not zero, with their regions. */
  regionDeltas(values: number[]): RegionDelta[] {
    const deltas = this.getDeltas(values.map((value) => [value]));
    return deltas.flatMap(([delta], i) => (i > 0 && delta !== 0 ? { support: this.supports[i], delta } : []));
  }
}
