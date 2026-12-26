import type { GlyphContour } from "@ductus/shared";
import type { PathCommand } from "../../lib/cep";
import { Icon } from "../../components/Icons";
import { ToolbarFooter } from "../../components/ToolbarFooter";
import { addExtremes, contoursBounds, correctDirection, reverseContour, roundContours, transformContours } from "@ductus/font-engine";
import React from "react";

interface OutlineActionsProps {
  adv: number;
  applyOp: (label: string, fn: (contours: GlyphContour[]) => GlyphContour[]) => void;
  canRunPathCommands: boolean;
  cap: number;
  runPathCommand: (label: string, command: PathCommand) => Promise<void>;
  targetNames: string[];
}

/** Commands for the outline: Illustrator's own, alignment, direction, points and flips. */
export function OutlineActions({ adv, applyOp, canRunPathCommands, cap, runPathCommand, targetNames }: OutlineActionsProps) {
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
        onClick={() =>
          applyOp("Aligned Left", (cs) => {
            const b = contoursBounds(cs);
            if (!b) return cs;
            return roundContours(transformContours(cs, [1, 0, 0, 1, 60 - b.xMin, 0]));
          })
        }
      >
        <Icon name="alignLeft" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Center Glyph Horizontally in Advance Width"
        aria-label="Align Center Horizontal"
        disabled={targetNames.length === 0}
        onClick={() =>
          applyOp("Centered Horizontally", (cs) => {
            const b = contoursBounds(cs);
            if (!b) return cs;
            const cx = (b.xMin + b.xMax) / 2;
            return roundContours(transformContours(cs, [1, 0, 0, 1, adv / 2 - cx, 0]));
          })
        }
      >
        <Icon name="alignCenter" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Align Glyph Right (RSB = 60)"
        aria-label="Align Right"
        disabled={targetNames.length === 0}
        onClick={() =>
          applyOp("Aligned Right", (cs) => {
            const b = contoursBounds(cs);
            if (!b) return cs;
            return roundContours(transformContours(cs, [1, 0, 0, 1, adv - 60 - b.xMax, 0]));
          })
        }
      >
        <Icon name="alignRight" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Align Glyph Bottom to Baseline (Y = 0)"
        aria-label="Align Baseline"
        disabled={targetNames.length === 0}
        onClick={() =>
          applyOp("Aligned to Baseline", (cs) => {
            const b = contoursBounds(cs);
            if (!b) return cs;
            return roundContours(transformContours(cs, [1, 0, 0, 1, 0, -b.yMin]));
          })
        }
      >
        <Icon name="alignBaseline" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Correct Path Direction (Winding)"
        aria-label="Correct Direction"
        disabled={targetNames.length === 0}
        onClick={() => applyOp("Corrected Direction", correctDirection)}
      >
        <Icon name="direction" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Add Extrema Points"
        aria-label="Add Extrema"
        disabled={targetNames.length === 0}
        onClick={() => applyOp("Added Extrema", addExtremes)}
      >
        <Icon name="extremes" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Round Coordinates to Integer Grid"
        aria-label="Round Grid"
        disabled={targetNames.length === 0}
        onClick={() => applyOp("Rounded Grid", roundContours)}
      >
        <Icon name="grid" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Reverse Contour Direction"
        aria-label="Reverse Path"
        disabled={targetNames.length === 0}
        onClick={() => applyOp("Reversed Path", (cs) => cs.map(reverseContour))}
      >
        <Icon name="reverse" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Flip Horizontal"
        aria-label="Flip Horizontal"
        disabled={targetNames.length === 0}
        onClick={() =>
          applyOp("Flipped Horizontal", (cs) => {
            const b = contoursBounds(cs);
            const cx = b ? (b.xMin + b.xMax) / 2 : adv / 2;
            return roundContours(correctDirection(transformContours(cs, [-1, 0, 0, 1, cx * 2, 0])));
          })
        }
      >
        <Icon name="flipHorizontal" />
      </button>
      <button
        type="button"
        className="ai-flat-icon-btn"
        title="Flip Vertical"
        aria-label="Flip Vertical"
        disabled={targetNames.length === 0}
        onClick={() =>
          applyOp("Flipped Vertical", (cs) => {
            const b = contoursBounds(cs);
            const cy = b ? (b.yMin + b.yMax) / 2 : cap / 2;
            return roundContours(correctDirection(transformContours(cs, [1, 0, 0, -1, 0, cy * 2])));
          })
        }
      >
        <Icon name="flipVertical" />
      </button>
    </ToolbarFooter>
  );
}
