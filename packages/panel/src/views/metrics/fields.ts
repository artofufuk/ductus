/** The fields of the Metrics panel. */
import type { FieldIconName } from "../../components/icon-paths";
import type { StepperPreset } from "../../components/StepperField";
import type { OpticalSpacing } from "./optical-spacing";

const percent = (values: readonly number[], sign = ""): StepperPreset[] => values.map((value) => ({ label: `${value > 0 ? sign : ""}${value}%`, value }));

interface OpticalField {
  key: keyof OpticalSpacing;
  icon: FieldIconName;
  title: string;
  min: number;
  max: number;
  suffix?: string;
  presets: StepperPreset[];
}

export const OPTICAL_FIELDS: readonly OpticalField[] = [
  {
    key: "base",
    icon: "spacingStraight",
    title: "Base Sidebearing — straight stems (UPM)",
    min: 0,
    max: 300,
    presets: ([[30, "Tight"], [45, "Compact"], [60, "Standard"], [75, "Open"], [95, "Loose"], [120, "Display"]] as const).map(([value, name]) => ({ label: `${value} ${name}`, value }))
  },
  { key: "round", icon: "spacingRound", title: "Round Optical Factor (O, C, G, o, e, c)", min: 20, max: 120, suffix: "%", presets: percent([55, 65, 68, 80, 100]) },
  { key: "diagonal", icon: "spacingDiagonal", title: "Diagonal Optical Factor (A, V, W, Y, K, v, w)", min: 0, max: 120, suffix: "%", presets: percent([20, 30, 38, 55, 75]) },
  { key: "delta", icon: "delta", title: "Tracking Delta — uniform +/- adjustment", min: -150, max: 250, presets: [-20, -10, 0, 10, 20, 30].map((value) => ({ label: `${value > 0 ? "+" : ""}${value}`, value })) },
  { key: "floor", icon: "floor", title: "Minimum Sidebearing Floor (UPM)", min: -50, max: 150, presets: [0, 10, 20, 30].map((value) => ({ label: String(value), value })) },
  { key: "bias", icon: "bias", title: "Left / Right Sidebearing Optical Bias", min: -40, max: 40, suffix: "%", presets: percent([-15, -5, 0, 5, 15], "+") }
];

export type MetricsKey = "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey";

export const KEY_FIELDS: readonly { key: MetricsKey; icon: FieldIconName; title: string }[] = [
  { key: "leftMetricsKey", icon: "keyLeft", title: "Left Sidebearing Metrics Key (=H, =O*0.95, =|n)" },
  { key: "rightMetricsKey", icon: "keyRight", title: "Right Sidebearing Metrics Key (=H, =O, =|n)" },
  { key: "widthMetricsKey", icon: "keyWidth", title: "Advance Width Metrics Key (=H, =O, =n)" }
];

export const WIDTH_PRESETS: StepperPreset[] = [400, 500, 600, 700, 850].map((value) => ({ label: String(value), value }));
