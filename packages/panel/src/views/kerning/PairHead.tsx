import type { kernedPair } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useMemo } from "react";
import { stageLayout } from "../../components/stage/layout";
import { FieldIcon } from "../../components/Icons";
import { StepperField } from "../../components/StepperField";
import type { DisplayPair } from "./pairs";

interface PairHeadProps {
  /** The font as the master has it that is kerned. */
  view: FontProject;
  pair: DisplayPair;
  kerned: ReturnType<typeof kernedPair> | null;
  onKern: (value: number) => void;
}

const FAINT = "#d6d6d6";

/** The pair that is worked on, as it looks now, with its value and whom that is for. */
export function PairHead({ view, pair, kerned, onKern }: PairHeadProps) {
  const { left, right, leftChar, rightChar, value } = pair;
  const { items, totalWidth } = useMemo(() => stageLayout(view, [left, right], { context: 0, hasKerning: true }), [view, left, right]);
  const { ascender, descender, unitsPerEm } = view.metrics;
  const pad = unitsPerEm * 0.12;
  // As wide as without kerning, so that the letters move and not the picture
  const width = Math.max(totalWidth, items.reduce((sum, { advance }) => sum + advance, 0));
  const scope = !kerned?.hasClass ? "These two letters" : kerned.isException ? "These two letters only, apart from their classes" : "All letters of their classes";
  return (
    <div className="ai-pair-head">
      <svg viewBox={`${-pad} ${-pad} ${width + 2 * pad} ${ascender - descender + 2 * pad}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${leftChar} ${rightChar} with ${value} units`}>
        {items.map(({ index, x, advance, pathD, char, hasOutline }) =>
          hasOutline ? (
            <path key={index} d={pathD} transform={`translate(${x} 0)`} />
          ) : (
            // Not drawn yet: a letter of the system, for the pair to be known
            <text key={index} x={x + advance / 2} y={ascender} fontSize={unitsPerEm * 0.9} textAnchor="middle" fill={FAINT}>{char}</text>
          )
        )}
      </svg>
      <div className="ai-pair-head-fields">
        <StepperField icon={<FieldIcon name="kerning" />} title={`Kerning of ${leftChar} ${rightChar} (UPM)`} value={value} step={5} presets={[-80, -40, -20, 0, 20].map((own) => ({ label: String(own), value: own }))} onChange={onKern} />
        <span className="ai-pair-scope" title={scope}>{scope}</span>
      </div>
    </div>
  );
}
