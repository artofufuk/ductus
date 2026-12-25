import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  applyMetricsKeys,
  autoKernProject,
  decomposeGlyph,
  getKerningValue,
  setKerningPair
} from "@ductus/font-engine";
import {
  isRunningInIllustrator,
  updateGlyphArtboardMetricsInIllustrator
} from "../lib/cep";
import { contoursToSvgPath } from "../lib/svg-path";
import {
  defaultAdvanceForGlyph,
  defaultSidebearingsForGlyph,
  getContoursHorizontalBounds,
  shiftContoursX
} from "../lib/glyph-metrics";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";

interface KerningStageProps {
  sequence: string[];
  activePairIndex: number;
  typeMode?: boolean;
  typedText?: string;
  onChangeTypedText?: (text: string) => void;
  onToggleTypeMode?: () => void;
  onSelectPairIndex: (idx: number) => void;
  onStepGlobalPair?: (dir: -1 | 1) => void;
  onClearSequence?: () => void;
  onClose: () => void;
}

type ContextMode = "none" | "H" | "O" | "n" | "o";
type StageAlign = "center" | "left" | "right";

function formatUnicodeHex(cp: number | null | undefined): string {
  if (cp === null || cp === undefined) return "----";
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

export function KerningStage({
  sequence,
  activePairIndex,
  typeMode = false,
  typedText = "",
  onChangeTypedText,
  onToggleTypeMode,
  onSelectPairIndex,
  onStepGlobalPair,
  onClearSequence,
  onClose
}: KerningStageProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [darkStage, setDarkStage] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [showSidebearings, setShowSidebearings] = useState(false);
  const [bypassKerning, setBypassKerning] = useState(false);
  const [upsideDown, setUpsideDown] = useState(false);
  const [opticalBlur, setOpticalBlur] = useState(false);
  const [align, setAlign] = useState<StageAlign>("center");
  const [contextMode, setContextMode] = useState<ContextMode>("none");
  const [stepSize, setStepSize] = useState<number>(10);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [swapped, setSwapped] = useState<boolean>(false);
  const [selectedGlyphPos, setSelectedGlyphPos] = useState<number>(0);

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

  // Keep clicked glyph index valid inside displaySeq
  const clampedGlyphIdx = Math.max(
    0,
    Math.min(selectedGlyphPos, displaySeq.length - 1)
  );
  const inspectedGlyphName = displaySeq[clampedGlyphIdx] ?? activeLeft;
  const inspectedGlyph = project.glyphs[inspectedGlyphName];
  const inspectedLayer = inspectedGlyph
    ? getActiveGlyphLayer(project, inspectedGlyph)
    : null;

  const activeKernVal = useMemo(
    () => getKerningValue(project, activeLeft, activeRight).value,
    [project, activeLeft, activeRight]
  );

  const upm = project.metrics.unitsPerEm || 1000;
  const asc = project.metrics.ascender || 800;
  const desc = project.metrics.descender || -200;
  const cap = project.metrics.capHeight || 720;
  const xh = project.metrics.xHeight || 520;

  // Compute live metrics for the clicked glyph (Glyphs / FontLab info box)
  const inspectedInfo = useMemo(() => {
    const contours = inspectedGlyph
      ? decomposeGlyph(project, inspectedGlyphName, project.activeMasterId)
      : [];
    const bounds = contours.length > 0 ? getContoursHorizontalBounds(contours) : null;
    const ch = inspectedGlyph?.character ?? inspectedGlyphName;
    const unicode = inspectedGlyph?.unicode ?? null;
    const width = Math.round(
      inspectedLayer?.advanceWidth ?? defaultAdvanceForGlyph(ch, unicode, upm)
    );
    const defSb = defaultSidebearingsForGlyph(ch, unicode, upm);
    const lsb = bounds ? Math.round(bounds.minX) : defSb.lsb;
    const rsb = bounds ? Math.round(width - bounds.maxX) : defSb.rsb;
    return {
      name: inspectedGlyphName,
      unicode,
      hasOutline: Boolean(bounds),
      lsb,
      rsb,
      width
    };
  }, [project, inspectedGlyph, inspectedLayer, inspectedGlyphName, upm]);

  const [lsbDraft, setLsbDraft] = useState("");
  const [rsbDraft, setRsbDraft] = useState("");
  const [widthDraft, setWidthDraft] = useState("");
  const [uniDraft, setUniDraft] = useState("");
  const focusedInfoRef = useRef<string | null>(null);

  useEffect(() => {
    if (focusedInfoRef.current !== "lsb") setLsbDraft(String(inspectedInfo.lsb));
  }, [inspectedInfo.name, inspectedInfo.lsb]);

  useEffect(() => {
    if (focusedInfoRef.current !== "rsb") setRsbDraft(String(inspectedInfo.rsb));
  }, [inspectedInfo.name, inspectedInfo.rsb]);

  useEffect(() => {
    if (focusedInfoRef.current !== "width") setWidthDraft(String(inspectedInfo.width));
  }, [inspectedInfo.name, inspectedInfo.width]);

  useEffect(() => {
    if (focusedInfoRef.current !== "uni") {
      setUniDraft(formatUnicodeHex(inspectedInfo.unicode));
    }
  }, [inspectedInfo.name, inspectedInfo.unicode]);

  const commitInspectedSpacing = (kind: "lsb" | "rsb" | "width", raw: string) => {
    const n = Number(raw.trim());
    if (raw.trim() === "" || Number.isNaN(n)) return;
    const target = Math.round(n);
    let nextWidth = inspectedInfo.width;
    let deltaLsb = 0;

    if (kind === "lsb") {
      deltaLsb = target - inspectedInfo.lsb;
      if (deltaLsb === 0) return;
      nextWidth = Math.max(0, inspectedInfo.width + deltaLsb);
    } else if (kind === "rsb") {
      const dr = target - inspectedInfo.rsb;
      if (dr === 0) return;
      nextWidth = Math.max(0, inspectedInfo.width + dr);
    } else {
      if (target === inspectedInfo.width) return;
      nextWidth = Math.max(0, target);
    }

    if (inspectedGlyph) {
      const updated = updateActiveGlyphLayer(project, inspectedGlyph.name, (layer) => ({
        ...layer,
        advanceWidth: nextWidth,
        contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
      }));
      const cascaded = applyMetricsKeys(updated);
      dispatch({ type: "COMMIT_PROJECT", project: cascaded.project });
    }
    if (isRunningInIllustrator()) {
      updateGlyphArtboardMetricsInIllustrator({
        glyphName: inspectedInfo.name,
        advanceWidth: nextWidth,
        deltaLsb,
        unitsPerEm: upm
      }).catch(() => {});
    }
  };

  const commitInspectedUnicode = (raw: string) => {
    if (!inspectedGlyph) return;
    const cleaned = raw.trim().replace(/^U\+/i, "").replace(/^0x/i, "");
    if (!cleaned || cleaned === "----") return;
    if (!/^[0-9a-fA-F]{1,6}$/.test(cleaned)) return;
    const cp = parseInt(cleaned, 16);
    if (Number.isNaN(cp) || cp < 0 || cp > 0x10ffff || cp === inspectedGlyph.unicode) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        glyphs: {
          ...project.glyphs,
          [inspectedGlyph.name]: {
            ...inspectedGlyph,
            unicode: cp,
            character: String.fromCodePoint(cp)
          }
        }
      },
      message: `${inspectedGlyph.name} → ${formatUnicodeHex(cp)}`
    });
  };

  const layout = useMemo(() => {
    let cursor = 0;
    const items: Array<{
      index: number;
      name: string;
      char: string;
      x: number;
      advance: number;
      lsb: number | null;
      rsb: number | null;
      pathD: string;
      hasOutline: boolean;
      kernBefore: number;
      isContext: boolean;
    }> = [];

    for (let i = 0; i < displaySeq.length; i++) {
      const name = displaySeq[i];
      const rawKern = i > 0 ? getKerningValue(project, displaySeq[i - 1], name).value : 0;
      const kernBefore = bypassKerning ? 0 : rawKern;
      cursor += kernBefore;

      const g = project.glyphs[name];
      const layer = g ? getActiveGlyphLayer(project, g) : null;
      const contours = g ? decomposeGlyph(project, name, project.activeMasterId) : [];
      const hasOutline = contours.length > 0;
      const char = g?.character ?? name;
      const advance = Math.round(
        layer?.advanceWidth ?? defaultAdvanceForGlyph(char, g?.unicode ?? null, upm)
      );
      const bounds = hasOutline ? getContoursHorizontalBounds(contours) : null;
      const lsb = bounds ? Math.round(bounds.minX) : null;
      const rsb = bounds ? Math.round(advance - bounds.maxX) : null;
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
        lsb,
        rsb,
        pathD,
        hasOutline,
        kernBefore,
        isContext
      });
      cursor += advance;
    }

    return { items, totalWidth: Math.max(cursor, 600) };
  }, [displaySeq, project, upm, asc, contextMode, contextOffset, baseSeq.length, bypassKerning]);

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
      const dxPx = upsideDown ? startX - e.clientX : e.clientX - startX;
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
  }, [project, upsideDown]);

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

  useEffect(() => {
    if (typeMode) {
      stageRef.current?.focus();
    }
  }, [typeMode]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (typeMode && onChangeTypedText) {
      if (e.key === "Backspace") {
        e.preventDefault();
        const chars = Array.from(typedText);
        if (chars.length > 0) {
          onChangeTypedText(chars.slice(0, -1).join(""));
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onToggleTypeMode?.();
        return;
      }
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        onChangeTypedText(typedText + e.key);
        return;
      }
    }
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

  const handleAutoKernActive = () => {
    const res = autoKernProject(project);
    if (res.pairsAdded > 0) {
      const computed = getKerningValue(res.project, activeLeft, activeRight).value;
      updateKern(activeLeft, activeRight, computed);
    }
  };

  const cycleContext = () => {
    const order: ContextMode[] = ["none", "H", "O", "n", "o"];
    setContextMode((m) => order[(order.indexOf(m) + 1) % order.length]);
  };

  const cycleAlign = () => {
    const order: StageAlign[] = ["center", "left", "right"];
    setAlign((a) => order[(order.indexOf(a) + 1) % order.length]);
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

  const preserveAspect =
    align === "left" ? "xMinYMid meet" : align === "right" ? "xMaxYMid meet" : "xMidYMid meet";

  return (
    <section className="ai-bottom-kern" aria-label="Interactive Kerning Stage">
      {/* Borderless full-bleed gray live typing bar (no rectangular box, no placeholder) */}
      {typeMode && onChangeTypedText && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            height: 24,
            background: "#353535",
            borderBottom: "1px solid #2b2b2b",
            flexShrink: 0
          }}
        >
          <input
            type="text"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            value={typedText}
            onChange={(e) => onChangeTypedText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onToggleTypeMode?.();
              }
            }}
            style={{
              width: "100%",
              height: "100%",
              padding: "0 10px",
              border: "none",
              outline: "none",
              background: "transparent",
              color: "#f0f0f0",
              fontSize: 11,
              fontFamily: "inherit",
              boxSizing: "border-box"
            }}
          />
        </div>
      )}

      {/* Live Draggable SVG Kerning Canvas (Direct on-canvas typing when typeMode is active) */}
      <div
        ref={stageRef}
        tabIndex={0}
        className={`ai-bottom-kern-stage ${darkStage ? "is-dark" : ""}`}
        style={{ cursor: typeMode ? "text" : undefined }}
        onClick={() => {
          if (typeMode) stageRef.current?.focus();
        }}
        onKeyDown={handleKeyDown}
        title={
          typeMode
            ? "Type directly on canvas · Backspace deletes · ←/→ kerns"
            : "Click a glyph to inspect LSB/W/RSB/Unicode · Drag or ←/→ to kern"
        }
      >
        <button
          type="button"
          className="ai-flat-icon-btn ai-drawer-close-btn ai-bottom-kern-float-close"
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

          {/* Glyphs + Active Glyph Underline Indicator + Optional Sidebearings */}
          {layout.items.map((item, idx) => {
            const dPairIdx = idx > 0 ? idx - 1 : 0;
            const isClickedGlyph = idx === clampedGlyphIdx;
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
                      fill={darkStage ? "rgba(75, 156, 245, 0.06)" : "rgba(75, 156, 245, 0.045)"}
                      stroke={darkStage ? "#6aa4e8" : "#7aaee8"}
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
                      stroke={darkStage ? "#555555" : "#d0d0d0"}
                      strokeWidth={4}
                    />
                    <line
                      x1={item.advance}
                      y1={-20}
                      x2={item.advance}
                      y2={asc - desc + 20}
                      stroke={darkStage ? "#555555" : "#d0d0d0"}
                      strokeWidth={4}
                    />
                  </>
                )}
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
          {/* Direct-on-canvas live text caret when typing mode is active */}
          {typeMode && (
            <line
              x1={layout.totalWidth + 18}
              y1={Math.max(40, asc - cap - 40)}
              x2={layout.totalWidth + 18}
              y2={asc + 60}
              stroke="#4b9cf5"
              strokeWidth={10}
              strokeLinecap="round"
            />
          )}
        </svg>
      </div>

      {/* Glyphs / FontLab-style Info Strip: Left Spacer | Centered Glyph Info (LSB/W/RSB/Unicode) | Right Pair Stepper */}
      <div className="ai-glyph-infobox ai-mono">
        <div className="ai-infobox-side" />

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
                commitInspectedUnicode(uniDraft);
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
                  commitInspectedSpacing("lsb", lsbDraft);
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
                  commitInspectedSpacing("width", widthDraft);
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
                  commitInspectedSpacing("rsb", rsbDraft);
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

      {/* Uniform 26px Pro Icon Footer */}
      <footer className="ai-native-footer" style={{ justifyContent: "space-between", padding: "0 4px" }}>
        {/* Left: Live Type, Pair Navigation & Visual Proofing Modes */}
        <div className="ai-row" style={{ gap: 1 }}>
          {onToggleTypeMode && (
            <button
              type="button"
              className={`ai-flat-icon-btn ${typeMode ? "is-active" : ""}`}
              onClick={onToggleTypeMode}
              title="Live Type Directly in Kerning Stage"
              aria-label="Live Type in Stage"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 4.2 V3 H10 V4.2" />
                <line x1="6.5" y1="3" x2="6.5" y2="11.5" />
                <line x1="4.8" y1="11.5" x2="8.2" y2="11.5" />
                <line x1="12.2" y1="3.5" x2="12.2" y2="12.5" />
              </svg>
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
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="10,4 6,8 10,12" />
            </svg>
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
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6,4 10,8 6,12" />
            </svg>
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
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 8 C4 4.5 12 4.5 14 8 C12 11.5 4 11.5 2 8 Z" />
              <circle cx="8" cy="8" r="1.8" />
              {bypassKerning && <line x1="3" y1="13" x2="13" y2="3" />}
            </svg>
          </button>
          <button
            type="button"
            className={`ai-flat-icon-btn ${upsideDown ? "is-active" : ""}`}
            onClick={() => setUpsideDown((v) => !v)}
            title="Flip 180° Upside-Down (judge spacing objectively)"
            aria-label="Flip Upside-Down"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4.2 12.2 L8 3.8 L11.8 12.2 M5.4 9.6 H10.6" transform="rotate(180 8 8)" />
            </svg>
          </button>
          <button
            type="button"
            className={`ai-flat-icon-btn ${opticalBlur ? "is-active" : ""}`}
            onClick={() => setOpticalBlur((v) => !v)}
            title="Optical Squint Blur (judge typographic color & density)"
            aria-label="Optical Blur"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2">
              <circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" />
              <circle cx="8" cy="8" r="4.5" strokeDasharray="2 2" />
              <circle cx="8" cy="8" r="6.3" strokeOpacity="0.55" strokeDasharray="1.5 2.5" />
            </svg>
          </button>
          <button
            type="button"
            className={`ai-flat-icon-btn ${showSidebearings ? "is-active" : ""}`}
            onClick={() => setShowSidebearings((v) => !v)}
            title="Toggle Sidebearing Vertical Bounds"
            aria-label="Sidebearing Overlay"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
              <line x1="2.8" y1="3" x2="2.8" y2="13" />
              <line x1="13.2" y1="3" x2="13.2" y2="13" />
              <rect x="5.4" y="5.2" width="5.2" height="5.6" rx="0.5" />
            </svg>
          </button>
          <button
            type="button"
            className="ai-flat-icon-btn"
            onClick={cycleAlign}
            title={`Stage Alignment: ${align}`}
            aria-label="Stage Alignment"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
              {align === "left" ? (
                <>
                  <line x1="3" y1="4.5" x2="13" y2="4.5" />
                  <line x1="3" y1="8" x2="10" y2="8" />
                  <line x1="3" y1="11.5" x2="12" y2="11.5" />
                </>
              ) : align === "right" ? (
                <>
                  <line x1="3" y1="4.5" x2="13" y2="4.5" />
                  <line x1="6" y1="8" x2="13" y2="8" />
                  <line x1="4" y1="11.5" x2="13" y2="11.5" />
                </>
              ) : (
                <>
                  <line x1="3" y1="4.5" x2="13" y2="4.5" />
                  <line x1="4.5" y1="8" x2="11.5" y2="8" />
                  <line x1="3.5" y1="11.5" x2="12.5" y2="11.5" />
                </>
              )}
            </svg>
          </button>
          {onClearSequence && sequence.length > 2 && (
            <button
              type="button"
              className="ai-flat-icon-btn"
              onClick={onClearSequence}
              title="Clear Multi-Selected Sequence"
              aria-label="Clear Sequence"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
                <line x1="4.5" y1="4.5" x2="11.5" y2="11.5" />
                <line x1="11.5" y1="4.5" x2="4.5" y2="11.5" />
              </svg>
            </button>
          )}
        </div>

        {/* Right: Pair Actions, Step Size, Guides, Zoom & Invert */}
        <div className="ai-row" style={{ gap: 1, justifyContent: "flex-end" }}>
          <button
            type="button"
            className="ai-flat-icon-btn"
            onClick={handleAutoKernActive}
            title="Auto-Kern Active Pair (Optical)"
            aria-label="Auto-Kern Pair"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
            </svg>
          </button>
          <button
            type="button"
            className={`ai-flat-icon-btn ${swapped ? "is-active" : ""}`}
            onClick={() => setSwapped((v) => !v)}
            title="Swap Pair Order"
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
            title={`Kerning Step Increment: ±${stepSize} UPM (click: 1 / 5 / 10 / 20)`}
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
        </div>
      </footer>
    </section>
  );
}
