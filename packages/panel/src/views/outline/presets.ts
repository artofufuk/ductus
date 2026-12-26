/** Values that the menus of the Outline panel offer. */
import type { StepperPreset } from "../../components/StepperField";

export const WEIGHT_PRESETS: StepperPreset[] = [
  { label: "-20 Light", value: -20 },
  { label: "-10 Thin", value: -10 },
  { label: "0", value: 0 },
  { label: "+10 Medium", value: 10 },
  { label: "+20 Bold", value: 20 },
  { label: "+35 Heavy", value: 35 }
];

export const SCALE_PRESETS: StepperPreset[] = [
  { label: "85%", value: 85 },
  { label: "95%", value: 95 },
  { label: "100%", value: 100 },
  { label: "105%", value: 105 },
  { label: "115%", value: 115 }
];

export const SLANT_PRESETS: StepperPreset[] = [
  { label: "-12°", value: -12 },
  { label: "-6°", value: -6 },
  { label: "0°", value: 0 },
  { label: "6°", value: 6 },
  { label: "12°", value: 12 }
];

export const ROTATE_PRESETS: StepperPreset[] = [
  { label: "-15°", value: -15 },
  { label: "-5°", value: -5 },
  { label: "0°", value: 0 },
  { label: "5°", value: 5 },
  { label: "15°", value: 15 }
];

export const SHIFT_PRESETS: StepperPreset[] = [
  { label: "-40", value: -40 },
  { label: "-10", value: -10 },
  { label: "0", value: 0 },
  { label: "+10", value: 10 },
  { label: "+40", value: 40 }
];

export const WIDTH_PRESETS: StepperPreset[] = [
  { label: "400", value: 400 },
  { label: "520", value: 520 },
  { label: "600", value: 600 },
  { label: "720", value: 720 },
  { label: "850", value: 850 }
];

export const HEIGHT_PRESETS: StepperPreset[] = [
  { label: "520 x-H", value: 520 },
  { label: "720 Cap", value: 720 },
  { label: "800 Asc", value: 800 }
];

export const MARK_PRESETS: StepperPreset[] = [
  { label: "-30", value: -30 },
  { label: "-10", value: -10 },
  { label: "0", value: 0 },
  { label: "+10", value: 10 },
  { label: "+30", value: 30 }
];
