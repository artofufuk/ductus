/** Axes whose sources are placed by another scale than the one that the user of the font sees. */
import { mapValue, normalizeValue } from "@ductus/compiler";
import type { DesignAxis } from "@ductus/shared";

/** An axis, and what turns a place in the design into an axis value. */
export interface MappedAxis {
  axis: DesignAxis;
  userValue(design: number): number;
}

/** An axis value from its place on the scale of -1 to 1. */
export const denormalize = ({ min, default: def, max }: DesignAxis, v: number) => def + (v < 0 ? v * (def - min) : v * (max - def));

/** Where the design is on an axis when the user of the font asks for `value`. */
export function designValue(axis: DesignAxis, value: number): number {
  if (!axis.map) return value;
  return denormalize(axis, mapValue(axis.map, normalizeValue(value, axis.min, axis.default, axis.max)));
}

/** `axis`, whose range is in user values, with pairs of a user value and the place in the design that it stands for. */
export function mappedAxis(axis: DesignAxis, unsorted: readonly (readonly [user: number, design: number])[]): MappedAxis {
  if (unsorted.length === 0) return { axis, userValue: (design) => design };
  const pairs = [...unsorted].sort(([a], [b]) => a - b);
  const swapped = pairs.map(([user, design]) => [design, user] as const).sort(([a], [b]) => a - b);
  const [min, def, max] = [axis.min, axis.default, axis.max].map((value) => mapValue(pairs, value));
  const map = pairs.map(([user, design]): [number, number] => [
    normalizeValue(user, axis.min, axis.default, axis.max),
    normalizeValue(design, min, def, max),
  ]);
  const bends = map.some(([from, to]) => Math.abs(from - to) > 1e-4);
  return {
    axis: bends ? { ...axis, map } : axis,
    userValue: (design) => Math.round(mapValue(swapped, design) * 1000) / 1000,
  };
}
