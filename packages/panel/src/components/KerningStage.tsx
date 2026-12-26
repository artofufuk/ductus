import type { ContextMode, StageAlign } from "./stage/types";
import { StageCanvas } from "./stage/StageCanvas";
import { StageInfo } from "./stage/StageInfo";
import { StageTools } from "./stage/StageTools";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  applyMetricsKeys,
  artboardMasterId,
  autoKernProject,
  getKerningValue,
  kernedPair,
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
      <StageCanvas
        activeDisplayPairIdx={activeDisplayPairIdx}
        asc={asc}
        cap={cap}
        clampedGlyphIdx={clampedGlyphIdx}
        darkStage={darkStage}
        desc={desc}
        handleKeyDown={handleKeyDown}
        layout={layout}
        onClose={onClose}
        onDetach={onDetach}
        onSelectPairIndex={onSelectPairIndex}
        opticalBlur={opticalBlur}
        preserveAspect={preserveAspect}
        setSelectedGlyphPos={setSelectedGlyphPos}
        showGuides={showGuides}
        showSidebearings={showSidebearings}
        stageRef={stageRef}
        startDragPair={startDragPair}
        typeMode={typeMode}
        upsideDown={upsideDown}
        vbH={vbH}
        vbW={vbW}
        vbX={vbX}
        vbY={vbY}
        xh={xh}
      />

      {/* Glyphs / FontLab-style Info Strip: Left Spacer | Centered Glyph Info (LSB/W/RSB/Unicode) | Right Pair Stepper */}
      <StageInfo
        activeKern={activeKern}
        activeKernVal={activeKernVal}
        activeLeft={activeLeft}
        activeRight={activeRight}
        commitInspectedSpacing={commitInspectedSpacing}
        commitInspectedUnicode={commitInspectedUnicode}
        dispatch={dispatch}
        focusedInfoRef={focusedInfoRef}
        inspectedInfo={inspectedInfo}
        lsbDraft={lsbDraft}
        masterId={masterId}
        project={project}
        rsbDraft={rsbDraft}
        setLsbDraft={setLsbDraft}
        setRsbDraft={setRsbDraft}
        setUniDraft={setUniDraft}
        setWidthDraft={setWidthDraft}
        stepSize={stepSize}
        uniDraft={uniDraft}
        updateKern={updateKern}
        widthDraft={widthDraft}
      />

      {/* Uniform 26px Pro Icon Footer */}
      <StageTools
        activeLeft={activeLeft}
        activeRight={activeRight}
        align={align}
        bypassKerning={bypassKerning}
        clampedIdx={clampedIdx}
        contextMode={contextMode}
        cycleAlign={cycleAlign}
        cycleContext={cycleContext}
        cycleStep={cycleStep}
        darkStage={darkStage}
        handleAutoKernActive={handleAutoKernActive}
        onClearSequence={onClearSequence}
        onSelectPairIndex={onSelectPairIndex}
        onStepGlobalPair={onStepGlobalPair}
        onToggleTypeMode={onToggleTypeMode}
        opticalBlur={opticalBlur}
        pairCount={pairCount}
        sequence={sequence}
        setBypassKerning={setBypassKerning}
        setDarkStage={setDarkStage}
        setOpticalBlur={setOpticalBlur}
        setShowGuides={setShowGuides}
        setShowSidebearings={setShowSidebearings}
        setSwapped={setSwapped}
        setUpsideDown={setUpsideDown}
        setZoomScale={setZoomScale}
        showGuides={showGuides}
        showSidebearings={showSidebearings}
        stepSize={stepSize}
        swapped={swapped}
        typeMode={typeMode}
        updateKern={updateKern}
        upsideDown={upsideDown}
      />
    </section>
  );
}
