import { returnStageKeys, takeStageKeys } from "../../lib/stage-keys";
import type { StageLayout } from "./layout";
import { Icon } from "../Icons";
import React, { useEffect } from "react";

interface StageCanvasProps {
  activeDisplayPairIdx: number;
  asc: number;
  cap: number;
  clampedGlyphIdx: number;
  darkStage: boolean;
  desc: number;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  layout: StageLayout;
  onClose: (() => void) | undefined;
  onDetach: (() => void) | undefined;
  onSelectPairIndex: (idx: number) => void;
  opticalBlur: boolean;
  preserveAspect: "xMinYMid meet" | "xMaxYMid meet" | "xMidYMid meet";
  setSelectedGlyphPos: React.Dispatch<React.SetStateAction<number>>;
  showGuides: boolean;
  showSidebearings: boolean;
  stageRef: React.RefObject<HTMLDivElement | null>;
  startDragPair: (displayPairIdx: number, e: React.MouseEvent) => void;
  typeMode: boolean;
  upsideDown: boolean;
  vbH: number;
  vbW: number;
  vbX: number;
  vbY: number;
  xh: number;
}

/** The letters, with a band between them to drag. */
export function StageCanvas({ activeDisplayPairIdx, asc, cap, clampedGlyphIdx, darkStage, desc, handleKeyDown, layout, onClose, onDetach, onSelectPairIndex, opticalBlur, preserveAspect, setSelectedGlyphPos, showGuides, showSidebearings, stageRef, startDragPair, typeMode, upsideDown, vbH, vbW, vbX, vbY, xh }: StageCanvasProps) {
  // Another set of keys while somebody types, and none when the stage goes away with the keyboard in it
  useEffect(() => {
    if (document.activeElement === stageRef.current) takeStageKeys(typeMode);
  }, [typeMode, stageRef]);
  useEffect(() => returnStageKeys, []);
  return (
    <div
      ref={stageRef}
      tabIndex={0}
      className={`ai-bottom-kern-stage ${darkStage ? "is-dark" : ""}`}
      style={{ cursor: typeMode ? "text" : undefined }}
      onClick={() => {
        if (typeMode) stageRef.current?.focus();
      }}
      onKeyDown={handleKeyDown}
      onFocus={() => takeStageKeys(typeMode)}
      onBlur={returnStageKeys}
      title={
        typeMode
          ? "Type directly on canvas · Backspace deletes · ←/→ kerns"
          : "Click a glyph to inspect LSB/W/RSB/Unicode · Drag or ←/→ to kern"
      }
    >
      <div className="ai-stage-corner">
        {onDetach && (
          <button type="button" className="ai-flat-icon-btn ai-drawer-close-btn" onClick={onDetach} title="Open as a Panel of Its Own" aria-label="Open Stage as a Panel">
            <Icon name="detach" />
          </button>
        )}
        {onClose && (
          <button type="button" className="ai-flat-icon-btn ai-drawer-close-btn" onClick={onClose} title="Close" aria-label="Close">
            <Icon name="close" width={10} />
          </button>
        )}
      </div>

      <svg
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        width="100%"
        height="100%"
        preserveAspectRatio={preserveAspect}
        style={{
          transform: upsideDown ? "rotate(180deg)" : undefined,
          filter: opticalBlur ? "blur(1.7px)" : undefined,
          transition: "filter 120ms ease"
        }}
      >
        {showGuides && (
          <>
            <line
              x1={vbX - 200}
              y1={asc}
              x2={vbX + vbW + 200}
              y2={asc}
              stroke="var(--stage-baseline)"
              strokeWidth={5}
            />
            <line
              x1={vbX - 200}
              y1={asc - xh}
              x2={vbX + vbW + 200}
              y2={asc - xh}
              stroke="var(--stage-guide)"
              strokeWidth={4}
              strokeDasharray="16 14"
            />
            <line
              x1={vbX - 200}
              y1={asc - cap}
              x2={vbX + vbW + 200}
              y2={asc - cap}
              stroke="var(--stage-guide)"
              strokeWidth={4}
              strokeDasharray="16 14"
            />
          </>
        )}

        {/* Kerning overlap / gap interactive bands */}
        {layout.items.map((item, idx) => {
          if (idx === 0) return null;
          const dPairIdx = idx - 1;
          const isActive = dPairIdx === activeDisplayPairIdx;
          const kv = item.kernBefore;
          const gapW = Math.max(Math.abs(kv), 20);
          // Where the letter meets the one before it
          const meets = layout.isRightToLeft ? item.x + item.advance : item.x;
          const gapX = (kv < 0) !== layout.isRightToLeft ? meets : layout.isRightToLeft ? meets - gapW : meets - kv;
          const isShown = showGuides && (kv !== 0 || isActive);
          const tone = kv < 0 ? "is-tight" : kv > 0 ? "is-loose" : "is-none";
          return (
            <g
              key={`gap-${dPairIdx}`}
              style={{ cursor: "ew-resize" }}
              onMouseDown={(e) => startDragPair(dPairIdx, e)}
            >
              <rect
                x={gapX - (kv === 0 ? 10 : 0)}
                y={-40}
                width={gapW}
                height={asc - desc + 80}
                className={isShown ? `ai-kern-band ${tone} ${isActive ? "is-active" : ""}` : undefined}
                fill="transparent"
              />
              {showGuides && isActive && (
                <line
                  x1={meets}
                  y1={-40}
                  x2={meets}
                  y2={asc - desc + 40}
                  stroke="var(--stage-mark)"
                  strokeWidth={5}
                  strokeDasharray="14 12"
                />
              )}
            </g>
          );
        })}

        {/* Glyphs + Active Glyph Underline Indicator + Optional Sidebearings */}
        {layout.items.map((item, idx) => {
          const dPairIdx = idx > 0 ? idx - 1 : 0;
          const isClickedGlyph = idx === clampedGlyphIdx;
          return (
            <g
              key={`g-${item.name}-${idx}`}
              transform={`translate(${item.x}, 0)`}
              style={{ cursor: idx > 0 ? "ew-resize" : "pointer" }}
              onMouseDown={(e) => {
                setSelectedGlyphPos(idx);
                if (idx > 0) startDragPair(dPairIdx, e);
                else onSelectPairIndex(0);
              }}
            >
              {/* Glyphs/FontLab-style metric grid box around the clicked glyph (no thick black bar) */}
              {isClickedGlyph && (
                <g pointerEvents="none">
                  <rect
                    x={0}
                    y={0}
                    width={item.advance}
                    height={asc - desc}
                    fill="var(--stage-box)"
                    stroke="var(--stage-box-edge)"
                    strokeWidth={3.5}
                    strokeDasharray="16 14"
                  />
                </g>
              )}
              {showSidebearings && (
                <>
                  <line
                    x1={0}
                    y1={-20}
                    x2={0}
                    y2={asc - desc + 20}
                    stroke="var(--stage-side)"
                    strokeWidth={4}
                  />
                  <line
                    x1={item.advance}
                    y1={-20}
                    x2={item.advance}
                    y2={asc - desc + 20}
                    stroke="var(--stage-side)"
                    strokeWidth={4}
                  />
                </>
              )}
              {item.hasOutline ? (
                <path d={item.pathD} fill={item.isContext ? "var(--stage-context)" : "var(--stage-ink)"} fillRule="nonzero" />
              ) : (
                <text
                  x={item.advance / 2}
                  y={asc}
                  textAnchor="middle"
                  fontSize={cap * 1.05}
                  fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
                  fill="var(--stage-ghost)"
                >
                  {item.char}
                </text>
              )}
            </g>
          );
        })}
        {/* Direct-on-canvas live text caret when typing mode is active */}
        {typeMode && (
          <line
            x1={layout.totalWidth + 18}
            y1={Math.max(40, asc - cap - 40)}
            x2={layout.totalWidth + 18}
            y2={asc + 60}
            stroke="var(--stage-ink)"
            strokeWidth={10}
            strokeLinecap="round"
          />
        )}
      </svg>
    </div>
  );
}
