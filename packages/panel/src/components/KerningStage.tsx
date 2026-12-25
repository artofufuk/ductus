import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  decomposeGlyph,
  getKerningValue,
  setKerningPair
} from "@ductus/font-engine";
import { contoursToSvgPath } from "../lib/svg-path";
import { defaultAdvanceForGlyph } from "../lib/glyph-metrics";
import { getActiveGlyphLayer, useStudio } from "../state/project-store";

interface KerningStageProps {
  sequence: string[];
  activePairIndex: number;
  onSelectPairIndex: (idx: number) => void;
  onClearSequence?: () => void;
  onClose: () => void;
}

type ContextMode = "none" | "H" | "O";

export function KerningStage({
  sequence,
  activePairIndex,
  onSelectPairIndex,
  onClearSequence,
  onClose
}: KerningStageProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [darkStage, setDarkStage] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [contextMode, setContextMode] = useState<ContextMode>("none");
  const [stepSize, setStepSize] = useState<number>(10);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [swapped, setSwapped] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startVal: number;
    left: string;
    right: string;
    scale: number;
  } | null>(null);

  const baseSeq = useMemo(() => {
    const raw = sequence.length >= 2 ? sequence : ["A", "V"];
    return swapped ? [...raw].reverse() : raw;
  }, [sequence, swapped]);

  const pairCount = Math.max(1, baseSeq.length - 1);
  const clampedIdx = Math.max(0, Math.min(activePairIndex, pairCount - 1));
  const activeLeft = baseSeq[clampedIdx];
  const activeRight = baseSeq[clampedIdx + 1];

  const displaySeq = useMemo(() => {
    if (contextMode === "none") return baseSeq;
    return [contextMode, contextMode, ...baseSeq, contextMode, contextMode];
  }, [baseSeq, contextMode]);

  const contextOffset = contextMode === "none" ? 0 : 2;
  const activeDisplayPairIdx = clampedIdx + contextOffset;

  const activeKernVal = useMemo(
    () => getKerningValue(project, activeLeft, activeRight).value,
    [project, activeLeft, activeRight]
  );

  const upm = project.metrics.unitsPerEm || 1000;
  const asc = project.metrics.ascender || 800;
  const desc = project.metrics.descender || -200;
  const cap = project.metrics.capHeight || 720;
  const xh = project.metrics.xHeight || 520;

  const layout = useMemo(() => {
    let cursor = 0;
    const items: Array<{
      index: number;
      name: string;
      char: string;
      x: number;
      advance: number;
      pathD: string;
      hasOutline: boolean;
      kernBefore: number;
      isContext: boolean;
    }> = [];

    for (let i = 0; i < displaySeq.length; i++) {
      const name = displaySeq[i];
      const kernBefore = i > 0 ? getKerningValue(project, displaySeq[i - 1], name).value : 0;
      cursor += kernBefore;

      const g = project.glyphs[name];
      const layer = g ? getActiveGlyphLayer(project, g) : null;
      const contours = g ? decomposeGlyph(project, name, project.activeMasterId) : [];
      const hasOutline = contours.length > 0;
      const char = g?.character ?? name;
      const advance = Math.round(
        layer?.advanceWidth ?? defaultAdvanceForGlyph(char, g?.unicode ?? null, upm)
      );
      const pathD = hasOutline ? contoursToSvgPath(contours, asc) : "";
      const isContext =
        contextMode !== "none" &&
        (i < contextOffset || i >= contextOffset + baseSeq.length);

      items.push({
        index: i,
        name,
        char,
        x: cursor,
        advance,
        pathD,
        hasOutline,
        kernBefore,
        isContext
      });
      cursor += advance;
    }

    return { items, totalWidth: Math.max(cursor, 600) };
  }, [displaySeq, project, upm, asc, contextMode, contextOffset, baseSeq.length]);

  const updateKern = (left: string, right: string, nextVal: number) => {
    const rounded = Math.round(nextVal);
    dispatch({
      type: "COMMIT_PROJECT",
      project: setKerningPair(project, left, right, rounded),
      message: `${left}/${right}: ${rounded}`
    });
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const { startX, startVal, left, right, scale } = dragRef.current;
      const dxPx = e.clientX - startX;
      const deltaUpm = Math.round(dxPx * scale);
      updateKern(left, right, startVal + deltaUpm);
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  const startDragPair = (displayPairIdx: number, e: React.MouseEvent) => {
    e.preventDefault();
    const logicalIdx = displayPairIdx - contextOffset;
    if (logicalIdx >= 0 && logicalIdx < pairCount) {
      onSelectPairIndex(logicalIdx);
    }
    const left = displaySeq[displayPairIdx];
    const right = displaySeq[displayPairIdx + 1];
    if (!left || !right) return;
    const startVal = getKerningValue(project, left, right).value;
    const stageW = stageRef.current?.clientWidth || 360;
    const vbW = (layout.totalWidth + 280) / zoomScale;
    const scale = vbW / Math.max(120, stageW);
    dragRef.current = { startX: e.clientX, startVal, left, right, scale };
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      const step = e.shiftKey ? stepSize * 2 : e.altKey ? 1 : stepSize;
      updateKern(activeLeft, activeRight, activeKernVal - step);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      const step = e.shiftKey ? stepSize * 2 : e.altKey ? 1 : stepSize;
      updateKern(activeLeft, activeRight, activeKernVal + step);
    } else if (e.key === "Tab" && pairCount > 1) {
      e.preventDefault();
      const nextIdx = (clampedIdx + (e.shiftKey ? -1 : 1) + pairCount) % pairCount;
      onSelectPairIndex(nextIdx);
    } else if (e.key === "0") {
      e.preventDefault();
      updateKern(activeLeft, activeRight, 0);
    }
  };

  const cycleContext = () => {
    setContextMode((m) => (m === "none" ? "H" : m === "H" ? "O" : "none"));
  };

  const cycleStep = () => {
    const order = [1, 5, 10, 20];
    setStepSize((s) => order[(order.indexOf(s) + 1) % order.length]);
  };

  const basePadX = 140;
  const basePadY = 140;
  const fullW = layout.totalWidth + basePadX * 2;
  const fullH = asc - desc + basePadY * 2;
  const vbW = fullW / zoomScale;
  const vbH = fullH / zoomScale;
  const cx = layout.totalWidth / 2;
  const cy = (asc - desc) / 2;
  const vbX = cx - vbW / 2;
  const vbY = cy - vbH / 2;

  const leftChar = project.glyphs[activeLeft]?.character ?? activeLeft;
  const rightChar = project.glyphs[activeRight]?.character ?? activeRight;

  return (
    <section className="ai-bottom-kern" aria-label="Interactive Kerning Stage">
      {/* Uniform 30px Native Illustrator Drawer Topbar (X aligned pixel-for-pixel with right drawers) */}
      <div className="ai-native-topbar ai-drawer-topbar">
        <div className="ai-row" style={{ gap: 6, minWidth: 0, overflow: "hidden" }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: "#e6e6e6", flexShrink: 0 }}>
            Kerning
          </span>
          <div className="ai-bottom-kern-seq">
            {baseSeq.map((gName, idx) => {
              const ch = project.glyphs[gName]?.character ?? gName;
              const isPairMember = idx === clampedIdx || idx === clampedIdx + 1;
              return (
                <React.Fragment key={`${gName}-${idx}`}>
                  <span
                    className={`ai-bottom-kern-token ${isPairMember ? "is-pair" : ""}`}
                    onClick={() => {
                      if (idx < pairCount) onSelectPairIndex(idx);
                      else onSelectPairIndex(pairCount - 1);
                    }}
                  >
                    {ch}
                  </span>
                  {idx < pairCount && (
                    <button
                      type="button"
                      className={`ai-bottom-kern-gap-btn ai-mono ${idx === clampedIdx ? "is-active" : ""}`}
                      onClick={() => onSelectPairIndex(idx)}
                      title={`Select pair ${baseSeq[idx]} / ${baseSeq[idx + 1]}`}
                    >
                      {getKerningValue(project, baseSeq[idx], baseSeq[idx + 1]).value}
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        <div className="ai-row" style={{ gap: 5, flexShrink: 0 }}>
          <span className="ai-mono" style={{ fontSize: 11, color: "#a8a8a8" }}>
            {leftChar}/{rightChar}
          </span>
          <div className="ai-bottom-kern-stepper">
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
          <button
            type="button"
            className="ai-flat-icon-btn ai-drawer-close-btn"
            onClick={onClose}
            title="Close"
            aria-label="Close"
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <line x1="2.5" y1="2.5" x2="9.5" y2="9.5" />
              <line x1="9.5" y1="2.5" x2="2.5" y2="9.5" />
            </svg>
          </button>
        </div>
      </div>

      {/* Live Draggable SVG Kerning Canvas */}
      <div
        ref={stageRef}
        tabIndex={0}
        className={`ai-bottom-kern-stage ${darkStage ? "is-dark" : ""}`}
        onKeyDown={handleKeyDown}
        title="Drag between letters or use ← / → arrow keys (Shift ×2, Alt ±1, 0 reset)"
      >
        <svg
          viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid meet"
        >
          {showGuides && (
            <>
              <line
                x1={vbX - 200}
                y1={asc}
                x2={vbX + vbW + 200}
                y2={asc}
                stroke={darkStage ? "#4f6f99" : "#b8d0ee"}
                strokeWidth={5}
              />
              <line
                x1={vbX - 200}
                y1={asc - xh}
                x2={vbX + vbW + 200}
                y2={asc - xh}
                stroke={darkStage ? "#3c3c3c" : "#ebebeb"}
                strokeWidth={4}
                strokeDasharray="16 14"
              />
              <line
                x1={vbX - 200}
                y1={asc - cap}
                x2={vbX + vbW + 200}
                y2={asc - cap}
                stroke={darkStage ? "#444444" : "#e0e0e0"}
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
            const gapX = kv < 0 ? item.x : item.x - kv;
            const gapW = Math.max(Math.abs(kv), 20);
            const fill = !showGuides
              ? "transparent"
              : kv < 0
                ? isActive
                  ? "rgba(224, 108, 117, 0.30)"
                  : "rgba(224, 108, 117, 0.12)"
                : kv > 0
                  ? isActive
                    ? "rgba(75, 156, 245, 0.26)"
                    : "rgba(75, 156, 245, 0.10)"
                  : isActive
                    ? "rgba(75, 156, 245, 0.12)"
                    : "transparent";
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
                  fill={fill}
                />
                {showGuides && isActive && (
                  <line
                    x1={item.x}
                    y1={-40}
                    x2={item.x}
                    y2={asc - desc + 40}
                    stroke="#4b9cf5"
                    strokeWidth={5}
                    strokeDasharray="14 12"
                  />
                )}
              </g>
            );
          })}

          {/* Glyphs */}
          {layout.items.map((item, idx) => {
            const dPairIdx = idx > 0 ? idx - 1 : 0;
            const ink = item.isContext
              ? darkStage
                ? "#7a7a7a"
                : "#9a9a9a"
              : darkStage
                ? "#f0f0f0"
                : "#111111";
            const ghost = darkStage ? "#5c5c5c" : "#bcbcbc";
            return (
              <g
                key={`g-${item.name}-${idx}`}
                transform={`translate(${item.x}, 0)`}
                style={{ cursor: idx > 0 ? "ew-resize" : "pointer" }}
                onMouseDown={(e) => {
                  if (idx > 0) startDragPair(dPairIdx, e);
                  else onSelectPairIndex(0);
                }}
              >
                {item.hasOutline ? (
                  <path d={item.pathD} fill={ink} fillRule="nonzero" />
                ) : (
                  <text
                    x={item.advance / 2}
                    y={asc}
                    textAnchor="middle"
                    fontSize={cap * 1.05}
                    fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
                    fill={ghost}
                  >
                    {item.char}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Uniform 26px Native Illustrator Footer (14px monochrome vector icons) */}
      <footer className="ai-native-footer">
        {onClearSequence && sequence.length > 2 && (
          <button
            type="button"
            className="ai-flat-icon-btn"
            style={{ marginRight: "auto" }}
            onClick={onClearSequence}
            title="Clear Multi-Selected Sequence"
            aria-label="Clear Sequence"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
              <line x1="4" y1="4" x2="12" y2="12" />
              <line x1="12" y1="4" x2="4" y2="12" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={`ai-flat-icon-btn ${contextMode !== "none" ? "is-active" : ""}`}
          onClick={cycleContext}
          title={`Context Proofing: ${contextMode === "none" ? "Off (click for HH...HH / OO...OO)" : `${contextMode}${contextMode}...${contextMode}${contextMode}`}`}
          aria-label="Context Proofing"
        >
          <span className="ai-mono" style={{ fontSize: 10, fontWeight: 600 }}>
            {contextMode === "none" ? "HH" : `${contextMode}${contextMode}`}
          </span>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${swapped ? "is-active" : ""}`}
          onClick={() => setSwapped((v) => !v)}
          title="Swap Pair Order (A/V ↔ V/A)"
          aria-label="Swap Pair"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 5.5 H13 M10.5 3.2 L13 5.5 L10.5 7.8" />
            <path d="M13 10.5 H3 M5.5 8.2 L3 10.5 L5.5 12.8" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => updateKern(activeLeft, activeRight, 0)}
          title="Reset Active Pair Kerning to 0"
          aria-label="Reset Pair"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.2 8 A4.8 4.8 0 1 0 4.6 4.6" />
            <path d="M3 2.5 V5.2 H5.7" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={cycleStep}
          title={`Kerning Step Increment: ±${stepSize} UPM (click to cycle 1 / 5 / 10 / 20)`}
          aria-label="Step Increment"
        >
          <span className="ai-mono" style={{ fontSize: 9.5, fontWeight: 600 }}>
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="2.5" y1="5" x2="13.5" y2="5" strokeDasharray="2 2" />
            <line x1="2.5" y1="11" x2="13.5" y2="11" />
            <line x1="8" y1="2.5" x2="8" y2="13.5" strokeDasharray="2 2" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => setZoomScale((z) => Math.max(0.6, +(z - 0.2).toFixed(2)))}
          title="Zoom Out Stage"
          aria-label="Zoom Out"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="3.5" y1="8" x2="12.5" y2="8" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          onClick={() => setZoomScale((z) => Math.min(2.2, +(z + 0.2).toFixed(2)))}
          title="Zoom In Stage"
          aria-label="Zoom In"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="8" y1="3.5" x2="8" y2="12.5" />
            <line x1="3.5" y1="8" x2="12.5" y2="8" />
          </svg>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${darkStage ? "is-active" : ""}`}
          onClick={() => setDarkStage((v) => !v)}
          title="Invert Stage (Light / Dark)"
          aria-label="Invert Stage"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
            <circle cx="8" cy="8" r="5.3" />
            <path d="M8 2.7 A5.3 5.3 0 0 1 8 13.3 Z" fill="currentColor" stroke="none" />
          </svg>
        </button>
      </footer>
    </section>
  );
}
