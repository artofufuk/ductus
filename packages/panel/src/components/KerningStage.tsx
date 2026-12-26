import React, { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icons";
import { KernMasterSelect } from "./KernMasterSelect";
import { ToolbarFooter } from "./ToolbarFooter";
import {
  applyMetricsKeys,
  artboardMasterId,
  autoKernProject,
  getKerningValue,
  kernedPair,
  setKerningException,
  rightToLeftGlyphs,
  kernPair
} from "@ductus/font-engine";
import {
  isRunningInIllustrator,
  updateGlyphArtboardMetricsInIllustrator
} from "../lib/cep";
import { useKernMaster } from "../lib/kern-master";
import { glyphOutline } from "../lib/outlines";
import {
  defaultAdvanceForGlyph,
  defaultSidebearingsForGlyph,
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
  /** Neither is there when the stage is a panel of its own. */
  onDetach?: () => void;
  onClose?: () => void;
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
  onDetach,
  onClose
}: KerningStageProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const { masterId, view } = useKernMaster(project);
  const isOnArtboards = masterId === artboardMasterId(project);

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
    /** The last value set, null until the pair moves. */
    lastVal: number | null;
    isRightToLeft: boolean;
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
    ? getActiveGlyphLayer(view, inspectedGlyph)
    : null;

  const activeKernVal = useMemo(
    () => getKerningValue(view, activeLeft, activeRight).value,
    [view, activeLeft, activeRight]
  );
  /** Whether an edit goes to the classes of the two letters, or to them alone. */
  const activeKern = useMemo(() => kernedPair(project, activeLeft, activeRight, masterId), [project, activeLeft, activeRight, masterId]);

  const upm = project.metrics.unitsPerEm || 1000;
  const asc = project.metrics.ascender || 800;
  const desc = project.metrics.descender || -200;
  const cap = project.metrics.capHeight || 720;
  const xh = project.metrics.xHeight || 520;

  // Compute live metrics for the clicked glyph (Glyphs / FontLab info box)
  const inspectedInfo = useMemo(() => {
    const { bounds } = glyphOutline(view, inspectedGlyphName);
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
  }, [view, inspectedGlyph, inspectedLayer, inspectedGlyphName, upm]);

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
      const updated = updateActiveGlyphLayer({ ...project, activeMasterId: masterId }, inspectedGlyph.name, (layer) => ({
        ...layer,
        advanceWidth: nextWidth,
        contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
      }));
      const spaced = { ...updated, activeMasterId: project.activeMasterId };
      dispatch({ type: "COMMIT_PROJECT", project: applyMetricsKeys(spaced, undefined, masterId).project });
    }
    if (isOnArtboards && isRunningInIllustrator()) {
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
      const rawKern = i > 0 ? getKerningValue(view, displaySeq[i - 1], name).value : 0;
      const kernBefore = bypassKerning ? 0 : rawKern;
      cursor += kernBefore;

      const g = project.glyphs[name];
      const layer = g ? getActiveGlyphLayer(view, g) : null;
      const { path: pathD, bounds } = glyphOutline(view, name);
      const hasOutline = pathD !== "";
      const char = g?.character ?? name;
      const advance = Math.round(
        layer?.advanceWidth ?? defaultAdvanceForGlyph(char, g?.unicode ?? null, upm)
      );
      const lsb = bounds ? Math.round(bounds.minX) : null;
      const rsb = bounds ? Math.round(advance - bounds.maxX) : null;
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

    // Arabic, Hebrew and their like: the first letter stands at the right
    const width = Math.max(cursor, 600);
    const backwards = rightToLeftGlyphs(project);
    const isRightToLeft = displaySeq.some((name) => backwards.has(name));
    if (isRightToLeft) for (const item of items) item.x = width - item.x - item.advance;
    return { items, totalWidth: width, isRightToLeft };
  }, [displaySeq, project, view, upm, contextMode, contextOffset, baseSeq.length, bypassKerning]);

  const updateKern = (left: string, right: string, nextVal: number) => {
    const rounded = Math.round(nextVal);
    dispatch({
      type: "COMMIT_PROJECT",
      project: kernPair(project, left, right, rounded, masterId),
      message: `${left}/${right}: ${rounded}`
    });
  };

  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const { startX, startVal, left, right, scale, lastVal, isRightToLeft } = dragRef.current;
      // Towards the letter before is always closer
      const dxPx = upsideDown !== isRightToLeft ? startX - e.clientX : e.clientX - startX;
      const deltaUpm = Math.round(dxPx * scale);
      const nextVal = Math.round(startVal + deltaUpm);
      if (nextVal === (lastVal ?? startVal)) return;
      dragRef.current.lastVal = nextVal;
      const next = kernPair(projectRef.current, left, right, nextVal, masterId);
      // One undo step for the whole drag: the first move makes it, the others change its result
      dispatch(
        lastVal === null
          ? { type: "COMMIT_PROJECT", project: next, message: `${left}/${right}: ${nextVal}` }
          : { type: "REPLACE_PROJECT_TRANSIENT", project: next }
      );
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
  }, [dispatch, upsideDown, masterId]);

  const startDragPair = (displayPairIdx: number, e: React.MouseEvent) => {
    e.preventDefault();
    const logicalIdx = displayPairIdx - contextOffset;
    if (logicalIdx >= 0 && logicalIdx < pairCount) {
      onSelectPairIndex(logicalIdx);
    }
    const left = displaySeq[displayPairIdx];
    const right = displaySeq[displayPairIdx + 1];
    if (!left || !right) return;
    const startVal = getKerningValue(view, left, right).value;
    const stageW = stageRef.current?.clientWidth || 360;
    const vbW = (layout.totalWidth + 280) / zoomScale;
    const scale = vbW / Math.max(120, stageW);
    dragRef.current = { startX: e.clientX, startVal, left, right, scale, lastVal: null, isRightToLeft: layout.isRightToLeft };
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
    // The arrow points where the letter goes: towards the one before it, the pair gets closer
    const [closer, apart] = layout.isRightToLeft ? ["ArrowRight", "ArrowLeft"] : ["ArrowLeft", "ArrowRight"];
    if (e.key === closer) {
      e.preventDefault();
      const step = e.shiftKey ? stepSize * 2 : e.altKey ? 1 : stepSize;
      updateKern(activeLeft, activeRight, activeKernVal - step);
    } else if (e.key === apart) {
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
    const res = autoKernProject(project, { masterId });
    if (res.pairsAdded > 0) {
      const computed = getKerningValue(res.project, activeLeft, activeRight, masterId).value;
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
            background: "var(--face-35)",
            borderBottom: "1px solid var(--line-2b)",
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
              color: "var(--ink-f0)",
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

      {/* Glyphs / FontLab-style Info Strip: Left Spacer | Centered Glyph Info (LSB/W/RSB/Unicode) | Right Pair Stepper */}
      <div className="ai-glyph-infobox ai-mono">
        <div className="ai-infobox-side">
          <KernMasterSelect className="ai-stage-master" direction="up" />
        </div>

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
                // Leaving the field commits it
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
                  // Leaving the field commits it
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
                  // Leaving the field commits it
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
                  // Leaving the field commits it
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
          {activeKern.hasClass && (
            <button
              type="button"
              className={`ai-flat-icon-btn ai-kern-exception ${activeKern.isException ? "is-active" : ""}`}
              title={activeKern.isException ? "Kern These Two with Their Classes Again" : "Kern These Two Apart from Their Classes"}
              aria-label="Kerning Exception in the Stage"
              aria-pressed={activeKern.isException}
              onClick={() => dispatch({ type: "COMMIT_PROJECT", project: setKerningException(project, activeLeft, activeRight, !activeKern.isException, masterId), message: activeKern.isException ? "With their classes" : "Apart from their classes" })}
            >
              <Icon name={activeKern.isException ? "unlock" : "lock"} />
            </button>
          )}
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
      <ToolbarFooter style={{ justifyContent: "space-between" }}>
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
        <div className="ai-row" style={{ gap: 1, justifyContent: "flex-end" }}>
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
    </section>
  );
}
