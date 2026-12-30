import type { ContextMode, StageAlign } from "./types";
import { showInStage } from "../../lib/stage-mode";
import { Icon } from "../Icons";
import { ToolbarFooter } from "../ToolbarFooter";
import React from "react";

interface StageToolsProps {
  activeLeft: string;
  activeRight: string;
  align: StageAlign;
  bypassKerning: boolean;
  clampedIdx: number;
  contextMode: ContextMode;
  cycleAlign: () => void;
  cycleContext: () => void;
  cycleStep: () => void;
  darkStage: boolean;
  handleAutoKernActive: () => void;
  onClearSequence: (() => void) | undefined;
  onSelectPairIndex: (idx: number) => void;
  onStepGlobalPair: ((dir: -1 | 1) => void) | undefined;
  onToggleTypeMode: (() => void) | undefined;
  opticalBlur: boolean;
  pairCount: number;
  sequence: string[];
  setBypassKerning: React.Dispatch<React.SetStateAction<boolean>>;
  setDarkStage: React.Dispatch<React.SetStateAction<boolean>>;
  setOpticalBlur: React.Dispatch<React.SetStateAction<boolean>>;
  setShowGuides: React.Dispatch<React.SetStateAction<boolean>>;
  setShowSidebearings: React.Dispatch<React.SetStateAction<boolean>>;
  setSwapped: React.Dispatch<React.SetStateAction<boolean>>;
  setUpsideDown: React.Dispatch<React.SetStateAction<boolean>>;
  setZoomScale: React.Dispatch<React.SetStateAction<number>>;
  showGuides: boolean;
  showSidebearings: boolean;
  stepSize: number;
  swapped: boolean;
  typeMode: boolean;
  updateKern: (left: string, right: string, nextVal: number) => void;
  upsideDown: boolean;
}

/** The buttons below the kerning stage. */
export function StageTools({ activeLeft, activeRight, align, bypassKerning, clampedIdx, contextMode, cycleAlign, cycleContext, cycleStep, darkStage, handleAutoKernActive, onClearSequence, onSelectPairIndex, onStepGlobalPair, onToggleTypeMode, opticalBlur, pairCount, sequence, setBypassKerning, setDarkStage, setOpticalBlur, setShowGuides, setShowSidebearings, setSwapped, setUpsideDown, setZoomScale, showGuides, showSidebearings, stepSize, swapped, typeMode, updateKern, upsideDown }: StageToolsProps) {
  return (
    <ToolbarFooter style={{ justifyContent: "space-between" }}>
      {/* Left: Live Type, Pair Navigation & Visual Proofing Modes */}
      <div className="ai-row is-joined">
        <button type="button" className="ai-flat-icon-btn" onClick={() => showInStage("hinting")} title="Hinting of These Letters" aria-label="Show Hinting">
          <Icon name="hinting" />
        </button>
        {onToggleTypeMode && (
          <button
            type="button"
            className={`ai-flat-icon-btn ${typeMode ? "is-active" : ""}`}
            onClick={onToggleTypeMode}
            title="Live Type Directly in Kerning Stage"
            aria-label="Live Type in Stage"
          >
            <Icon name="stageType" />
          </button>
        )}
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => {
            if (pairCount > 1) {
              onSelectPairIndex((clampedIdx - 1 + pairCount) % pairCount);
            } else {
              onStepGlobalPair?.(-1);
            }
          }}
          title="Previous Pair (Shift+Tab)"
          aria-label="Previous Pair"
        >
          <Icon name="previous" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => {
            if (pairCount > 1) {
              onSelectPairIndex((clampedIdx + 1) % pairCount);
            } else {
              onStepGlobalPair?.(1);
            }
          }}
          title="Next Pair (Tab)"
          aria-label="Next Pair"
        >
          <Icon name="next" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${contextMode !== "none" ? "is-active" : ""}`}
          onClick={cycleContext}
          title={`Context String: ${contextMode === "none" ? "Off (click: HH / OO / nn / oo)" : `${contextMode}${contextMode}…${contextMode}${contextMode}`}`}
          aria-label="Context String"
        >
          <span className="ai-mono" style={{ fontSize: 10, fontWeight: 600 }}>
            {contextMode === "none" ? "HH" : `${contextMode}${contextMode}`}
          </span>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${bypassKerning ? "is-active" : ""}`}
          onClick={() => setBypassKerning((v) => !v)}
          title={bypassKerning ? "Kerning Bypassed (comparing raw spacing)" : "Bypass Kerning (A/B compare with 0 kerning)"}
          aria-label="Bypass Kerning"
        >
          <Icon name={bypassKerning ? "eyeOff" : "eye"} />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${upsideDown ? "is-active" : ""}`}
          onClick={() => setUpsideDown((v) => !v)}
          title="Flip 180° Upside-Down (judge spacing objectively)"
          aria-label="Flip Upside-Down"
        >
          <Icon name="flipOver" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${opticalBlur ? "is-active" : ""}`}
          onClick={() => setOpticalBlur((v) => !v)}
          title="Optical Squint Blur (judge typographic color & density)"
          aria-label="Optical Blur"
        >
          <Icon name="blur" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showSidebearings ? "is-active" : ""}`}
          onClick={() => setShowSidebearings((v) => !v)}
          title="Toggle Sidebearing Vertical Bounds"
          aria-label="Sidebearing Overlay"
        >
          <Icon name="sidebearings" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={cycleAlign}
          title={`Stage Alignment: ${align}`}
          aria-label="Stage Alignment"
        >
          <Icon name={align === "left" ? "textLeft" : align === "right" ? "textRight" : "textCenter"} />
        </button>
        {onClearSequence && sequence.length > 2 && (
          <button
            type="button"
            className="ai-flat-icon-btn"
            onClick={onClearSequence}
            title="Clear Multi-Selected Sequence"
            aria-label="Clear Sequence"
          >
            <Icon name="clear" />
          </button>
        )}
      </div>

      {/* Right: Pair Actions, Step Size, Guides, Zoom & Invert */}
      <div className="ai-row is-joined" style={{ justifyContent: "flex-end" }}>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={handleAutoKernActive}
          title="Auto-Kern Active Pair (Optical)"
          aria-label="Auto-Kern Pair"
        >
          <Icon name="autoKern" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${swapped ? "is-active" : ""}`}
          onClick={() => setSwapped((v) => !v)}
          title="Swap Pair Order"
          aria-label="Swap Pair"
        >
          <Icon name="swap" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => updateKern(activeLeft, activeRight, 0)}
          title="Reset Active Pair Kerning to 0"
          aria-label="Reset Pair"
        >
          <Icon name="reset" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={cycleStep}
          title={`Kerning Step Increment: ±${stepSize} UPM (click: 1 / 5 / 10 / 20)`}
          aria-label="Step Increment"
        >
          <span className="ai-mono" style={{ fontSize: 10, fontWeight: 600 }}>
            {stepSize}
          </span>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showGuides ? "is-active" : ""}`}
          onClick={() => setShowGuides((v) => !v)}
          title="Toggle Baseline, Metrics & Overlap Guides"
          aria-label="Toggle Guides"
        >
          <Icon name="guides" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => setZoomScale((z) => Math.max(0.6, +(z - 0.2).toFixed(2)))}
          title="Zoom Out Stage"
          aria-label="Zoom Out"
        >
          <Icon name="zoomOut" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => setZoomScale((z) => Math.min(2.2, +(z + 0.2).toFixed(2)))}
          title="Zoom In Stage"
          aria-label="Zoom In"
        >
          <Icon name="zoomIn" />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${darkStage ? "is-active" : ""}`}
          onClick={() => setDarkStage((v) => !v)}
          title="Invert Stage (Light / Dark)"
          aria-label="Invert Stage"
        >
          <Icon name="invert" />
        </button>
      </div>
    </ToolbarFooter>
  );
}
