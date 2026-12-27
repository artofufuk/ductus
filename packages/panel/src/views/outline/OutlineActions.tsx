import type { PathCommand } from "../../lib/illustrator";
import { Icon } from "../../components/Icons";
import { ToolbarFooter } from "../../components/ToolbarFooter";
import { addExtremes, correctDirection, reverseContour, roundContours, type GlyphChange } from "@ductus/font-engine";
import React from "react";

interface OutlineActionsProps {
  applyChange: (label: string, change: GlyphChange) => void;
  canRunPathCommands: boolean;
  runPathCommand: (label: string, command: PathCommand) => Promise<void>;
  targetNames: string[];
}

/** The sidebearing that a letter gets when it is aligned to a side, in units. */
const SIDE = 60;

/** Flipped outlines run the wrong way round. */
const reversed: GlyphChange["reshape"] = (contours) => correctDirection(contours).map(reverseContour);

/** Commands for the outline: Illustrator's own, alignment, direction, points and flips. */
export function OutlineActions({ applyChange, canRunPathCommands, runPathCommand, targetNames }: OutlineActionsProps) {
  return (
    <ToolbarFooter>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Remove Overlap (Pathfinder &gt; Add)"
        aria-label="Remove Overlap"
        disabled={!canRunPathCommands}
        onClick={() => runPathCommand("Removed overlap", "unite")}
      >
        <Icon name="unite" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Outline Stroke (Object &gt; Path)"
        aria-label="Outline Stroke"
        disabled={!canRunPathCommands}
        onClick={() => runPathCommand("Outlined strokes", "outlineStroke")}
      >
        <Icon name="outlineStroke" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Simplify… (Object &gt; Path)"
        aria-label="Simplify"
        disabled={!canRunPathCommands}
        onClick={() => runPathCommand("Simplify", "simplify")}
      >
        <Icon name="simplify" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Align Glyph Left (LSB = 60)"
        aria-label="Align Left"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Aligned Left", { matrix: ({ xMin }) => [1, 0, 0, 1, SIDE - xMin, 0] })}
      >
        <Icon name="alignLeft" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Center Glyph Horizontally in Advance Width"
        aria-label="Align Center Horizontal"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Centered Horizontally", { matrix: ({ xMin, xMax }, width) => [1, 0, 0, 1, (width - xMin - xMax) / 2, 0] })}
      >
        <Icon name="alignCenter" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Align Glyph Right (RSB = 60)"
        aria-label="Align Right"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Aligned Right", { matrix: ({ xMax }, width) => [1, 0, 0, 1, width - SIDE - xMax, 0] })}
      >
        <Icon name="alignRight" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Align Glyph Bottom to Baseline (Y = 0)"
        aria-label="Align Baseline"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Aligned to Baseline", { matrix: ({ yMin }) => [1, 0, 0, 1, 0, -yMin] })}
      >
        <Icon name="alignBaseline" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Correct Path Direction (Winding)"
        aria-label="Correct Direction"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Corrected Direction", { reshape: correctDirection })}
      >
        <Icon name="direction" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Add Extrema Points"
        aria-label="Add Extrema"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Added Extrema", { reshape: addExtremes })}
      >
        <Icon name="extremes" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Round Coordinates to Integer Grid"
        aria-label="Round Grid"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Rounded Grid", { reshape: roundContours })}
      >
        <Icon name="grid" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Reverse Contour Direction"
        aria-label="Reverse Path"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Reversed Path", { reshape: (contours) => contours.map(reverseContour) })}
      >
        <Icon name="reverse" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Flip Horizontal"
        aria-label="Flip Horizontal"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Flipped Horizontal", { matrix: ({ xMin, xMax }) => [-1, 0, 0, 1, xMin + xMax, 0], reshape: reversed })}
      >
        <Icon name="flipHorizontal" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Flip Vertical"
        aria-label="Flip Vertical"
        disabled={targetNames.length === 0}
        onClick={() => applyChange("Flipped Vertical", { matrix: ({ yMin, yMax }) => [1, 0, 0, -1, 0, yMin + yMax], reshape: reversed })}
      >
        <Icon name="flipVertical" />
      </button>
    </ToolbarFooter>
  );
}
