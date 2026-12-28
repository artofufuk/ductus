import type { GlyphData } from "@ductus/shared";
import { Icon } from "../../components/Icons";
import { stepNumber, ValueField } from "../../components/ValueField";

interface SpacingStripProps {
  activeGlyph: GlyphData | undefined;
  activeGlyphName: string;
  autoFitArtboard: boolean;
  commitMetricsKeyOrNumber: (field: "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey", raw: string) => void;
  handleAutoSpaceAll: () => void;
  isExpanded: boolean;
  /** Null for a letter without an outline. */
  lsb: number | null;
  panelSize: { w: number; h: number; };
  rsb: number | null;
  toggleAutoFit: () => void;
  /** Shown for a letter without an outline. */
  usual: { lsb: number; rsb: number };
  width: number;
}

/** The sidebearings and the width of the letter that is worked on, in one line. */
export function SpacingStrip({ activeGlyph, activeGlyphName, autoFitArtboard, commitMetricsKeyOrNumber, handleAutoSpaceAll, isExpanded, lsb, panelSize, rsb, toggleAutoFit, usual, width }: SpacingStripProps) {
  // The key that gives a metric, or the number. A letter without an outline has no sides
  const { leftMetricsKey, rightMetricsKey, widthMetricsKey } = activeGlyph ?? {};
  const fields = [
    { field: "leftMetricsKey", label: "LSB", title: "Left Sidebearing (number or =H, =O*0.95, =|n)", value: leftMetricsKey || String(lsb ?? usual.lsb), isDisabled: lsb === null && !leftMetricsKey },
    { field: "rightMetricsKey", label: "RSB", title: "Right Sidebearing (number or =H, =O, =|n)", value: rightMetricsKey || String(rsb ?? usual.rsb), isDisabled: rsb === null && !rightMetricsKey },
    { field: "widthMetricsKey", label: "W", title: "Advance Width (number or =H)", value: widthMetricsKey || String(width), isDisabled: !activeGlyphName },
  ] as const;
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
      {fields.map(({ field, label, title, value, isDisabled }) => (
        <label key={`${activeGlyphName} ${field}`} className="ai-metric-cell" title={`${activeGlyphName || "Glyph"} — ${title}`}>
          <span>{label}</span>
          <ValueField className="ai-metric-input ai-mono" aria-label={title} disabled={isDisabled} placeholder="–" value={value} step={stepNumber} onCommit={(text) => commitMetricsKeyOrNumber(field, text)} />
        </label>
      ))}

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
