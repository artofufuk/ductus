/** Where masters and styles stand, and what the menus and fields for that offer. */
import { ITALIC_ANGLE, WEIGHTS, WIDTHS } from "@ductus/font-engine";
import type { DesignAxis, FontVerticalMetrics } from "@ductus/shared";
import type { FieldIconName } from "../../components/icon-paths";
import type { MenuOption } from "../../components/MenuSelect";
import type { StepperPreset } from "../../components/StepperField";

export type Place = { wght: number; wdth: number; slnt: number };

export const WEIGHT_PRESETS: StepperPreset[] = WEIGHTS.map(({ value, name }) => ({ label: `${value} ${name}`, value }));
export const WIDTH_PRESETS: StepperPreset[] = WIDTHS.map(({ value, name }) => ({ label: `${value}% ${name}`, value }));
export const ANGLE_PRESETS: StepperPreset[] = [0, 6, 8, 10, 12, 14, 16].map((value) => ({ label: `${value}°`, value }));

export const METRIC_FIELDS: readonly [Exclude<keyof FontVerticalMetrics, "lines">, FieldIconName, title: string, min: number, max: number, step: number, presets: number[]][] = [
  ["capHeight", "capHeight", "Cap Height", 0, 2000, 10, [680, 700, 720, 750]],
  ["xHeight", "xHeight", "x-Height", 0, 2000, 10, [480, 500, 520, 540]],
  ["ascender", "ascender", "Ascender", 0, 2000, 10, [750, 800, 850]],
  ["descender", "descender", "Descender", -1000, 0, 10, [-150, -200, -250]]
];

/** What a new master may be, beside a weight. */
const SLOPES_AND_WIDTHS: readonly [name: string, place: Partial<Place>][] = [
  ["Italic", { slnt: -ITALIC_ANGLE }],
  ["Bold Italic", { wght: 700, slnt: -ITALIC_ANGLE }],
  ["Condensed", { wdth: 75 }],
  ["Expanded", { wdth: 125 }]
];
const CUSTOM = "custom";

export const NEW_MASTER_OPTIONS: MenuOption[] = [
  ...WEIGHTS.map(({ value, name }) => ({ value: String(value), label: name })),
  ...SLOPES_AND_WIDTHS.map(([name], i) => ({ value: name, label: name, dividerBefore: i % 2 === 0 })),
  { value: CUSTOM, label: "Custom", dividerBefore: true }
];

/** The place that an option of the menu stands for, from that of the default master. Null for a place of one's own. */
export function placeOf(option: string, standard: Place): Place | null {
  const weight = WEIGHTS.find(({ value }) => String(value) === option);
  if (weight) return { ...standard, wght: weight.value };
  const other = SLOPES_AND_WIDTHS.find(([name]) => name === option);
  return other ? { ...standard, ...other[1] } : null;
}

/** The option of the menu that stands for a place. */
export function optionAt({ wght, wdth, slnt }: Place, standard: Place): string {
  const isThere = ({ value }: MenuOption) => {
    const own = placeOf(value, standard);
    return own !== null && own.wght === wght && own.wdth === wdth && own.slnt === slnt;
  };
  return NEW_MASTER_OPTIONS.find(isThere)?.value ?? CUSTOM;
}

/** The values of a place that are not the default ones; the weight always. */
export function shortPlace(location: Record<string, number>, axes: readonly DesignAxis[]): string {
  return axes
    .filter(({ tag, default: at }) => tag === "wght" || (location[tag] ?? at) !== at)
    .map(({ tag, default: at }) => {
      const value = location[tag] ?? at;
      return tag === "wdth" ? `${value}%` : tag === "slnt" ? `${-value}°` : String(value);
    })
    .join("  ");
}
