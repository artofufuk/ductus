/** How much each master contributes at a location. */
import { VariationModel } from "@ductus/compiler";

type Location = Record<string, number>;

/**
 * Weights of the masters, by which their values add up to the value at
 * `target`, with the model the variable font compiler uses, so that a preview
 * looks like the font. Locations are normalized, and `defaultIndex` is the
 * default master.
 *
 * While a design space is being set up two masters can share a location, or
 * none may be at the default yet. The first master at a location then counts,
 * and without a default one there is nothing to interpolate from.
 */
export function masterWeights(locations: Location[], defaultIndex: number, target: Location): number[] {
  const weights = locations.map(() => 0);
  if (locations.length === 0 || defaultIndex < 0 || defaultIndex >= locations.length) return weights;
  const axes = [...new Set(locations.flatMap((location) => Object.keys(location)))];
  const keyOf = (location: Location) => axes.map((axis) => location[axis] ?? 0).join();
  const first = new Map<string, number>([[keyOf(locations[defaultIndex]), defaultIndex]]);
  locations.forEach((location, i) => {
    if (!first.has(keyOf(location))) first.set(keyOf(location), i);
  });
  if (!axes.every((axis) => (locations[defaultIndex][axis] ?? 0) === 0)) {
    weights[defaultIndex] = 1;
    return weights;
  }
  const used = [...first.values()];
  const scalars = new VariationModel(used.map((i) => locations[i]), axes).masterScalars(target);
  used.forEach((master, i) => {
    weights[master] = scalars[i];
  });
  return weights;
}
