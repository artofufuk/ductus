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
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startVal: number;
    left: string;
    right: string;
    scale: number;
  } | null>(null);

  const safeSeq = sequence.length >= 2 ? sequence : ["A", "V"];
  const pairCount = Math.max(1, safeSeq.length - 1);
  const clampedIdx = Math.max(0, Math.min(activePairIndex, pairCount - 1));
  const activeLeft = safeSeq[clampedIdx];
  const activeRight = safeSeq[clampedIdx + 1];

  const activeKernVal = useMemo(
    () => getKerningValue(project, activeLeft, activeRight).value,
    [project, activeLeft, activeRight]
  );

  const upm = project.metrics.unitsPerEm || 1000;
  const asc = project.metrics.ascender || 800;
  const desc = project.metrics.descender || -200;
  const cap = project.metrics.capHeight || 720;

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
    }> = [];

    for (let i = 0; i < safeSeq.length; i++) {
      const name = safeSeq[i];
      const kernBefore = i > 0 ? getKerningValue(project, safeSeq[i - 1], name).value : 0;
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

      items.push({
        index: i,
        name,
        char,
        x: cursor,
        advance,
        pathD,
        hasOutline,
        kernBefore
      });
      cursor += advance;
    }

    return { items, totalWidth: Math.max(cursor, 600) };
  }, [safeSeq, project, upm, asc]);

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

  const startDragPair = (pairIdx: number, e: React.MouseEvent) => {
    e.preventDefault();
    onSelectPairIndex(pairIdx);
    const left = safeSeq[pairIdx];
    const right = safeSeq[pairIdx + 1];
    const startVal = getKerningValue(project, left, right).value;
    const stageW = stageRef.current?.clientWidth || 360;
    const vbW = layout.totalWidth + 280;
    const scale = vbW / Math.max(120, stageW);
    dragRef.current = { startX: e.clientX, startVal, left, right, scale };
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      const step = e.shiftKey ? 20 : e.altKey ? 1 : 5;
      updateKern(activeLeft, activeRight, activeKernVal - step);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      const step = e.shiftKey ? 20 : e.altKey ? 1 : 5;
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

  const padX = 140;
  const padTop = 140;
  const padBottom = 140;
  const vbW = layout.totalWidth + padX * 2;
  const vbH = asc - desc + padTop + padBottom;

  const leftChar = project.glyphs[activeLeft]?.character ?? activeLeft;
  const rightChar = project.glyphs[activeRight]?.character ?? activeRight;

  return (
    <section className="ai-bottom-kern" aria-label="Interactive Kerning Stage">
      <div className="ai-bottom-kern-bar">
        <div className="ai-row" style={{ gap: 4, minWidth: 0, overflow: "hidden" }}>
          <span style={{ fontSize: 10.5, fontWeight: 600, color: "#dcdcdc", flexShrink: 0 }}>
            Kerning
          </span>
          <div className="ai-bottom-kern-seq">
            {safeSeq.map((gName, idx) => {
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
                      title={`Select pair ${safeSeq[idx]} / ${safeSeq[idx + 1]}`}
                    >
                      {getKerningValue(project, safeSeq[idx], safeSeq[idx + 1]).value}
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>
          {onClearSequence && sequence.length > 2 && (
            <button
              type="button"
              className="ai-flat-icon-btn"
              style={{ width: 18, height: 18, fontSize: 9.5 }}
              onClick={onClearSequence}
              title="Reset multi-selected glyphs"
            >
              ×
            </button>
          )}
        </div>

        <div className="ai-row" style={{ gap: 4, flexShrink: 0 }}>
          <span className="ai-mono" style={{ fontSize: 10, color: "#a8a8a8" }}>
            {leftChar}/{rightChar}
          </span>
          <button
            type="button"
            className="ai-step-btn"
            onClick={() => updateKern(activeLeft, activeRight, activeKernVal - 10)}
            title="Tighten (-10)"
          >
            −
          </button>
          <input
            type="number"
            className="ai-kern-val ai-mono"
            style={{ width: 46, height: 19, fontSize: 10.5 }}
            value={activeKernVal}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isNaN(v)) updateKern(activeLeft, activeRight, v);
            }}
          />
          <button
            type="button"
            className="ai-step-btn"
            onClick={() => updateKern(activeLeft, activeRight, activeKernVal + 10)}
            title="Loosen (+10)"
          >
            +
          </button>
          <button
            type="button"
            className="ai-flat-icon-btn"
            style={{ width: 20, height: 20 }}
            onClick={() => setDarkStage((v) => !v)}
            title="Invert Stage (Light / Dark)"
            aria-label="Invert Stage"
          >
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
              <circle cx="8" cy="8" r="5.5" />
              <path d="M8 2.5 A5.5 5.5 0 0 1 8 13.5 Z" fill="currentColor" stroke="none" />
            </svg>
          </button>
          <button
            type="button"
            className="ai-flat-icon-btn"
            style={{ width: 20, height: 20 }}
            onClick={onClose}
            title="Close Kerning Stage"
            aria-label="Close Kerning Stage"
          >
            <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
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
        title="Drag between letters or use ← / → arrow keys (Shift for ±20) to adjust kerning"
      >
        <svg
          viewBox={`${-padX} ${-padTop} ${vbW} ${vbH}`}
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid meet"
        >
          {/* Baseline & Cap-height guides */}
          <line
            x1={-padX}
            y1={asc}
            x2={layout.totalWidth + padX}
            y2={asc}
            stroke={darkStage ? "#4f6f99" : "#b8d0ee"}
            strokeWidth={6}
          />
          <line
            x1={-padX}
            y1={asc - cap}
            x2={layout.totalWidth + padX}
            y2={asc - cap}
            stroke={darkStage ? "#444444" : "#e2e2e2"}
            strokeWidth={4}
            strokeDasharray="18 16"
          />

          {/* Highlight active kerning overlap/gap */}
          {layout.items.map((item, idx) => {
            if (idx === 0) return null;
            const pairIdx = idx - 1;
            const isActive = pairIdx === clampedIdx;
            const kv = item.kernBefore;
            const gapX = kv < 0 ? item.x : item.x - kv;
            const gapW = Math.max(Math.abs(kv), 18);
            const fill =
              kv < 0
                ? isActive
                  ? "rgba(224, 108, 117, 0.32)"
                  : "rgba(224, 108, 117, 0.14)"
                : kv > 0
                  ? isActive
                    ? "rgba(75, 156, 245, 0.28)"
                    : "rgba(75, 156, 245, 0.12)"
                  : isActive
                    ? "rgba(75, 156, 245, 0.14)"
                    : "transparent";
            return (
              <g
                key={`gap-${pairIdx}`}
                style={{ cursor: "ew-resize" }}
                onMouseDown={(e) => startDragPair(pairIdx, e)}
              >
                <rect
                  x={gapX - (kv === 0 ? 9 : 0)}
                  y={-40}
                  width={gapW}
                  height={asc - desc + 80}
                  fill={fill}
                />
                {isActive && (
                  <line
                    x1={item.x}
                    y1={-40}
                    x2={item.x}
                    y2={asc - desc + 40}
                    stroke="#4b9cf5"
                    strokeWidth={6}
                    strokeDasharray="16 12"
                  />
                )}
              </g>
            );
          })}

          {/* Render glyphs */}
          {layout.items.map((item, idx) => {
            const pairIdx = idx > 0 ? idx - 1 : 0;
            const ink = darkStage ? "#f0f0f0" : "#111111";
            const ghost = darkStage ? "#666666" : "#bcbcbc";
            return (
              <g
                key={`g-${item.name}-${idx}`}
                transform={`translate(${item.x}, 0)`}
                style={{ cursor: idx > 0 ? "ew-resize" : "pointer" }}
                onMouseDown={(e) => {
                  if (idx > 0) startDragPair(pairIdx, e);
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
    </section>
  );
}
