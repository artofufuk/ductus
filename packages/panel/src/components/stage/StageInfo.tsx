import type { FontProject } from "@ductus/shared";
import type { StudioAction } from "../../state/project-store";
import { Icon } from "../Icons";
import { KernMasterSelect } from "../KernMasterSelect";
import { setKerningException } from "@ductus/font-engine";
import React from "react";

interface StageInfoProps {
  activeKern: { left: string; right: string; isException: boolean; hasClass: boolean; };
  activeKernVal: number;
  activeLeft: string;
  activeRight: string;
  commitInspectedSpacing: (kind: "lsb" | "rsb" | "width", raw: string) => void;
  commitInspectedUnicode: (raw: string) => void;
  dispatch: React.Dispatch<StudioAction>;
  focusedInfoRef: React.RefObject<string | null>;
  inspectedInfo: { name: string; unicode: number | null; hasOutline: boolean; lsb: number; rsb: number; width: number; };
  lsbDraft: string;
  masterId: string;
  project: FontProject;
  rsbDraft: string;
  setLsbDraft: React.Dispatch<React.SetStateAction<string>>;
  setRsbDraft: React.Dispatch<React.SetStateAction<string>>;
  setUniDraft: React.Dispatch<React.SetStateAction<string>>;
  setWidthDraft: React.Dispatch<React.SetStateAction<string>>;
  stepSize: number;
  uniDraft: string;
  updateKern: (left: string, right: string, nextVal: number) => void;
  widthDraft: string;
}

/** The letter that is looked at with its metrics, and the value of the pair. */
export function StageInfo({ activeKern, activeKernVal, activeLeft, activeRight, commitInspectedSpacing, commitInspectedUnicode, dispatch, focusedInfoRef, inspectedInfo, lsbDraft, masterId, project, rsbDraft, setLsbDraft, setRsbDraft, setUniDraft, setWidthDraft, stepSize, uniDraft, updateKern, widthDraft }: StageInfoProps) {
  return (
    <div className="ai-glyph-infobox ai-mono">
      <div className="ai-infobox-side">
        <KernMasterSelect className="ai-stage-master" direction="up" />
      </div>

      <div className="ai-infobox-center">
        <span className="ai-infobox-name" title="Technical glyph name">
          {inspectedInfo.name}
        </span>
        <input
          className="ai-infobox-input ai-infobox-uni"
          title="Unicode codepoint (editable)"
          value={uniDraft}
          onFocus={() => {
            focusedInfoRef.current = "uni";
          }}
          onChange={(e) => setUniDraft(e.target.value)}
          onBlur={() => {
            focusedInfoRef.current = null;
            commitInspectedUnicode(uniDraft);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // Leaving the field commits it
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <span className="ai-infobox-sep" />
        <label className="ai-infobox-field" title="Left Sidebearing (UPM)">
          <span>LSB</span>
          <input
            type="text"
            className="ai-infobox-input"
            value={lsbDraft}
            onFocus={(e) => {
              focusedInfoRef.current = "lsb";
              e.target.select();
            }}
            onChange={(e) => setLsbDraft(e.target.value)}
            onBlur={() => {
              focusedInfoRef.current = null;
              commitInspectedSpacing("lsb", lsbDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                // Leaving the field commits it
                (e.target as HTMLInputElement).blur();
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                commitInspectedSpacing("lsb", String(inspectedInfo.lsb + (e.shiftKey ? 10 : 1)));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                commitInspectedSpacing("lsb", String(inspectedInfo.lsb - (e.shiftKey ? 10 : 1)));
              }
            }}
          />
        </label>
        <label className="ai-infobox-field" title="Advance Width (UPM)">
          <span>W</span>
          <input
            type="text"
            className="ai-infobox-input"
            value={widthDraft}
            onFocus={(e) => {
              focusedInfoRef.current = "width";
              e.target.select();
            }}
            onChange={(e) => setWidthDraft(e.target.value)}
            onBlur={() => {
              focusedInfoRef.current = null;
              commitInspectedSpacing("width", widthDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                // Leaving the field commits it
                (e.target as HTMLInputElement).blur();
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                commitInspectedSpacing("width", String(inspectedInfo.width + (e.shiftKey ? 10 : 1)));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                commitInspectedSpacing("width", String(inspectedInfo.width - (e.shiftKey ? 10 : 1)));
              }
            }}
          />
        </label>
        <label className="ai-infobox-field" title="Right Sidebearing (UPM)">
          <span>RSB</span>
          <input
            type="text"
            className="ai-infobox-input"
            value={rsbDraft}
            onFocus={(e) => {
              focusedInfoRef.current = "rsb";
              e.target.select();
            }}
            onChange={(e) => setRsbDraft(e.target.value)}
            onBlur={() => {
              focusedInfoRef.current = null;
              commitInspectedSpacing("rsb", rsbDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                // Leaving the field commits it
                (e.target as HTMLInputElement).blur();
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                commitInspectedSpacing("rsb", String(inspectedInfo.rsb + (e.shiftKey ? 10 : 1)));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                commitInspectedSpacing("rsb", String(inspectedInfo.rsb - (e.shiftKey ? 10 : 1)));
              }
            }}
          />
        </label>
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
