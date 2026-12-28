import { FieldIcon } from "../../components/Icons";
import { StepperField } from "../../components/StepperField";
import { ANGLE_PRESETS, WEIGHT_PRESETS, WIDTH_PRESETS, type Place } from "./places";

interface PlaceFieldsProps {
  place: Place;
  /** Tags of the axes that have a field; all without it. */
  only?: ReadonlySet<string>;
  onChange: (tag: keyof Place, value: number) => void;
}

/** Weight, width and slant of a master or a style. The slant reads as in Illustrator: positive to the right. */
export function PlaceFields({ place, only, onChange }: PlaceFieldsProps) {
  const has = (tag: string) => !only || only.has(tag);
  return (
    <>
      {has("wght") && <StepperField icon={<FieldIcon name="weight" width={21} height={19} />} title="Weight" value={place.wght} min={1} max={1000} step={10} presets={WEIGHT_PRESETS} onChange={(v) => onChange("wght", v)} />}
      {has("wdth") && <StepperField icon={<FieldIcon name="scaleHorizontal" width={21} height={19} />} title="Width" value={place.wdth} min={25} max={200} step={1} suffix="%" presets={WIDTH_PRESETS} onChange={(v) => onChange("wdth", v)} />}
      {has("slnt") && <StepperField icon={<FieldIcon name="italicAngle" width={21} height={19} />} title="Italic Angle" value={-place.slnt} min={-30} max={30} step={1} suffix="°" presets={ANGLE_PRESETS} onChange={(v) => onChange("slnt", v === 0 ? 0 : -v)} />}
    </>
  );
}
