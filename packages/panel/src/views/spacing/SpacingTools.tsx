import { Icon } from "../../components/Icons";
import { ToolbarFooter } from "../../components/ToolbarFooter";
import React from "react";

interface SpacingToolsProps {
  currentLsb: number | null;
  currentRsb: number | null;
  handleAutoKernAll: () => void;
  handleCopyReport: () => void;
  handleEqualizeSb: () => void;
  isWide: boolean;
  narrowTab: "glyphs" | "kerning" | "telemetry";
  setFilter: React.Dispatch<React.SetStateAction<string>>;
  setNarrowTab: React.Dispatch<React.SetStateAction<"glyphs" | "kerning" | "telemetry">>;
  setShowFilter: React.Dispatch<React.SetStateAction<boolean>>;
  setShowTelemetry: React.Dispatch<React.SetStateAction<boolean>>;
  showFilter: boolean;
  showTelemetry: boolean;
}

/** The buttons below the tables. */
export function SpacingTools({ currentLsb, currentRsb, handleAutoKernAll, handleCopyReport, handleEqualizeSb, isWide, narrowTab, setFilter, setNarrowTab, setShowFilter, setShowTelemetry, showFilter, showTelemetry }: SpacingToolsProps) {
  return (
    <ToolbarFooter style={{ justifyContent: "space-between" }}>
      <div className="ai-row" style={{ gap: 2 }}>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Filter Glyphs & Kerning Pairs"
          aria-label="Filter"
          onClick={() =>
            setShowFilter((v) => {
              if (v) setFilter("");
              return !v;
            })
          }
        >
          <Icon name="search" />
        </button>
        {!isWide ? (
          <>
            <button
              type="button"
              className={`ai-flat-icon-btn ${narrowTab === "glyphs" ? "is-active" : ""}`}
              title="All Glyphs Metrics Matrix"
              aria-label="Glyphs Matrix"
              onClick={() => setNarrowTab("glyphs")}
            >
              <Icon name="rows" />
            </button>
            <button
              type="button"
              className={`ai-flat-icon-btn ${narrowTab === "kerning" ? "is-active" : ""}`}
              title="Active Glyph Kerning Pairs"
              aria-label="Kerning Pairs"
              onClick={() => setNarrowTab("kerning")}
            >
              <Icon name="kerning" />
            </button>
            <button
              type="button"
              className={`ai-flat-icon-btn ${narrowTab === "telemetry" ? "is-active" : ""}`}
              title="Active Glyph Technical Telemetry"
              aria-label="Telemetry"
              onClick={() => setNarrowTab("telemetry")}
            >
              <Icon name="info" />
            </button>
          </>
        ) : (
          <button
            type="button"
            className={`ai-flat-icon-btn ${showTelemetry ? "is-active" : ""}`}
            title="Toggle 3rd Telemetry Column"
            aria-label="Toggle Telemetry Column"
            onClick={() => setShowTelemetry((v) => !v)}
          >
            <Icon name="columns" />
          </button>
        )}
      </div>

      <div className="ai-row" style={{ gap: 2 }}>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Equalize LSB & RSB (Center Glyph)"
          aria-label="Equalize Sidebearings"
          disabled={currentLsb === null || currentRsb === null}
          onClick={handleEqualizeSb}
        >
          <Icon name="equalize" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Optical Auto-Kern All Open Glyphs"
          aria-label="Auto-Kern"
          onClick={handleAutoKernAll}
        >
          <Icon name="autoKern" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Metrics & Kerning Table"
          aria-label="Copy Report"
          onClick={handleCopyReport}
        >
          <Icon name="copy" />
        </button>
      </div>
    </ToolbarFooter>
  );
}
