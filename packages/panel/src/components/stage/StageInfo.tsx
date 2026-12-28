import type { FontProject } from "@ductus/shared";
import type { StudioAction } from "../../state/project-store";
import { Icon } from "../Icons";
import { KernMasterSelect } from "../KernMasterSelect";
import { setKerningException } from "@ductus/font-engine";
import React from "react";
import { codepointText } from "../../lib/codepoints";
import { stepNumber, ValueField } from "../ValueField";

interface StageInfoProps {
  activeKern: { left: string; right: string; isException: boolean; hasClass: boolean; };
  activeKernVal: number;
  activeLeft: string;
  activeRight: string;
  commitInspectedSpacing: (kind: "lsb" | "rsb" | "width", raw: string) => void;
  commitInspectedUnicode: (raw: string) => void;
  dispatch: React.Dispatch<StudioAction>;
  inspectedInfo: { name: string; unicode: number | null; hasOutline: boolean; lsb: number; rsb: number; width: number; };
  masterId: string;
  project: FontProject;
  stepSize: number;
  updateKern: (left: string, right: string, nextVal: number) => void;
}

const SPACES = [
  ["lsb", "LSB", "Left Sidebearing (UPM)"],
  ["width", "W", "Advance Width (UPM)"],
  ["rsb", "RSB", "Right Sidebearing (UPM)"],
] as const;

/** The letter that is looked at with its metrics, and the value of the pair. */
export function StageInfo({ activeKern, activeKernVal, activeLeft, activeRight, commitInspectedSpacing, commitInspectedUnicode, dispatch, inspectedInfo, masterId, project, stepSize, updateKern }: StageInfoProps) {
  return (
    <div className="ai-glyph-infobox ai-mono">
      <div className="ai-infobox-side">
        <KernMasterSelect className="ai-stage-master" direction="up" />
      </div>

      <div className="ai-infobox-center">
        <span className="ai-infobox-name" title="Technical glyph name">
          {inspectedInfo.name}
        </span>
        <ValueField className="ai-infobox-input ai-infobox-uni" title="Unicode codepoint (editable)" value={codepointText(inspectedInfo.unicode)} onCommit={commitInspectedUnicode} />
        <span className="ai-infobox-sep" />
        {SPACES.map(([kind, label, title]) => (
          <label key={kind} className="ai-infobox-field" title={title}>
            <span>{label}</span>
            <ValueField className="ai-infobox-input" aria-label={title} value={String(inspectedInfo[kind])} step={stepNumber} onCommit={(text) => commitInspectedSpacing(kind, text)} />
          </label>
        ))}
      </div>

      <div className="ai-infobox-side ai-infobox-side--right">
        {activeKern.hasClass && (
          <button
            type="button"
            className={`ai-flat-icon-btn ai-kern-exception ${activeKern.isException ? "is-active" : ""}`}
            title={activeKern.isException ? "Kern These Two with Their Classes Again" : "Kern These Two Apart from Their Classes"}
            aria-label="Kerning Exception in the Stage"
            aria-pressed={activeKern.isException}
            onClick={() => dispatch({ type: "COMMIT_PROJECT", project: setKerningException(project, activeLeft, activeRight, !activeKern.isException, masterId), message: activeKern.isException ? "With their classes" : "Apart from their classes" })}
          >
            <Icon name={activeKern.isException ? "unlock" : "lock"} />
          </button>
        )}
        <div className="ai-bottom-kern-stepper" style={{ height: 18 }}>
          <button
            type="button"
            className="ai-bottom-kern-step-btn"
            onClick={() => updateKern(activeLeft, activeRight, activeKernVal - stepSize)}
            title={`Tighten (-${stepSize})`}
          >
            −
          </button>
          <input
            type="number"
            className="ai-bottom-kern-input ai-mono"
            style={{ width: 38 }}
            value={activeKernVal}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isNaN(v)) updateKern(activeLeft, activeRight, v);
            }}
          />
          <button
            type="button"
            className="ai-bottom-kern-step-btn"
            onClick={() => updateKern(activeLeft, activeRight, activeKernVal + stepSize)}
            title={`Loosen (+${stepSize})`}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
