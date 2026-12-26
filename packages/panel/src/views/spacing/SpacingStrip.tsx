import type { GlyphData } from "@ductus/shared";
import { Icon } from "../../components/Icons";
import React from "react";

interface SpacingStripProps {
  activeGlyph: GlyphData | undefined;
  activeGlyphName: string;
  autoFitArtboard: boolean;
  commitMetricsKeyOrNumber: (field: "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey", raw: string) => void;
  currentLsb: number | null;
  currentRsb: number | null;
  currentWidth: number;
  focusedFieldRef: React.RefObject<string | null>;
  handleAutoSpaceAll: () => void;
  handleChangeLsb: (nextLsb: number) => void;
  handleChangeRsb: (nextRsb: number) => void;
  handleChangeWidth: (nextWidth: number) => void;
  isExpanded: boolean;
  lsbDraft: string;
  panelSize: { w: number; h: number; };
  rsbDraft: string;
  setLsbDraft: React.Dispatch<React.SetStateAction<string>>;
  setRsbDraft: React.Dispatch<React.SetStateAction<string>>;
  setWidthDraft: React.Dispatch<React.SetStateAction<string>>;
  toggleAutoFit: () => void;
  widthDraft: string;
}

/** The sidebearings and the width of the letter that is worked on, in one line. */
export function SpacingStrip({ activeGlyph, activeGlyphName, autoFitArtboard, commitMetricsKeyOrNumber, currentLsb, currentRsb, currentWidth, focusedFieldRef, handleAutoSpaceAll, handleChangeLsb, handleChangeRsb, handleChangeWidth, isExpanded, lsbDraft, panelSize, rsbDraft, setLsbDraft, setRsbDraft, setWidthDraft, toggleAutoFit, widthDraft }: SpacingStripProps) {
  return (
    <div
      className="ai-metrics-strip"
      style={{
        borderTop: "none",
        borderBottom: isExpanded ? "1px solid var(--ai-border)" : "none",
        height: isExpanded ? 34 : (panelSize.h - 1) | 1,
        flexShrink: 0
      }}
      aria-label="Glyph Spacing"
    >
      <label
        className="ai-metric-cell"
        title={`${activeGlyphName || "Glyph"} — Left Sidebearing (number or =H, =O*0.95, =|n)`}
      >
        <span>LSB</span>
        <input
          type="text"
          className="ai-metric-input ai-mono"
          disabled={currentLsb === null && !activeGlyph?.leftMetricsKey}
          value={lsbDraft}
          placeholder="–"
          onFocus={() => {
            focusedFieldRef.current = "lsb";
          }}
          onChange={(e) => setLsbDraft(e.target.value)}
          onBlur={() => {
            focusedFieldRef.current = null;
            commitMetricsKeyOrNumber("leftMetricsKey", lsbDraft);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitMetricsKeyOrNumber("leftMetricsKey", lsbDraft);
              return;
            }
            if (currentLsb === null || lsbDraft.trim().startsWith("=")) return;
            if (e.key === "ArrowUp") {
              e.preventDefault();
              handleChangeLsb(currentLsb + (e.shiftKey ? 10 : 1));
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              handleChangeLsb(currentLsb - (e.shiftKey ? 10 : 1));
            }
          }}
        />
      </label>

      <label
        className="ai-metric-cell"
        title={`${activeGlyphName || "Glyph"} — Right Sidebearing (number or =H, =O, =|n)`}
      >
        <span>RSB</span>
        <input
          type="text"
          className="ai-metric-input ai-mono"
          disabled={currentRsb === null && !activeGlyph?.rightMetricsKey}
          value={rsbDraft}
          placeholder="–"
          onFocus={() => {
            focusedFieldRef.current = "rsb";
          }}
          onChange={(e) => setRsbDraft(e.target.value)}
          onBlur={() => {
            focusedFieldRef.current = null;
            commitMetricsKeyOrNumber("rightMetricsKey", rsbDraft);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitMetricsKeyOrNumber("rightMetricsKey", rsbDraft);
              return;
            }
            if (currentRsb === null || rsbDraft.trim().startsWith("=")) return;
            if (e.key === "ArrowUp") {
              e.preventDefault();
              handleChangeRsb(currentRsb + (e.shiftKey ? 10 : 1));
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              handleChangeRsb(currentRsb - (e.shiftKey ? 10 : 1));
            }
          }}
        />
      </label>

      <label
        className="ai-metric-cell"
        title={`${activeGlyphName || "Glyph"} — Advance Width (number or =H)`}
      >
        <span>W</span>
        <input
          type="text"
          className="ai-metric-input ai-mono"
          disabled={!activeGlyphName}
          value={widthDraft}
          onFocus={() => {
            focusedFieldRef.current = "width";
          }}
          onChange={(e) => setWidthDraft(e.target.value)}
          onBlur={() => {
            focusedFieldRef.current = null;
            commitMetricsKeyOrNumber("widthMetricsKey", widthDraft);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitMetricsKeyOrNumber("widthMetricsKey", widthDraft);
              return;
            }
            if (widthDraft.trim().startsWith("=")) return;
            if (e.key === "ArrowUp") {
              e.preventDefault();
              handleChangeWidth(currentWidth + (e.shiftKey ? 10 : 1));
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              handleChangeWidth(currentWidth - (e.shiftKey ? 10 : 1));
            }
          }}
        />
      </label>

      <button
        className="ai-flat-icon-btn"
        onClick={handleAutoSpaceAll}
        title="Smart Optical Auto-Space all drawn glyphs"
        aria-label="Auto-Space"
      >
        <Icon name="autoSpace" width={12} />
      </button>

      <button
        className={`ai-flat-icon-btn ${autoFitArtboard ? "is-active" : ""}`}
        onClick={toggleAutoFit}
        title={
          autoFitArtboard
            ? "Auto-fit artboard ON (expands with glyph, click to lock)"
            : "Artboard width LOCKED (click to enable auto-fit)"
        }
        aria-label={autoFitArtboard ? "Lock Artboard Width" : "Enable Auto-Fit Artboard"}
      >
        {autoFitArtboard ? (
          <Icon name="unlock" width={12} />
        ) : (
          <Icon name="lock" width={12} />
        )}
      </button>
    </div>
  );
}
