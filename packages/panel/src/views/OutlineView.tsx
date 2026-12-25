import React, { useMemo, useRef, useState } from "react";
import type { GlyphContour } from "@ductus/shared";
import {
  addExtremes,
  contoursBounds,
  correctDirection,
  reverseContour,
  roundContours,
  signedContourArea,
  transformContours
} from "@ductus/font-engine";
import { contoursToSvgPath } from "../lib/svg-path";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { StepperField, type StepperPreset } from "../components/StepperField";

type OutlineScope = "selected" | "all";

const SCOPE_OPTIONS: MenuOption[] = [
  { value: "selected", label: "Selected Glyph" },
  { value: "all", label: "All Drawn Glyphs" }
];

const WEIGHT_PRESETS: StepperPreset[] = [
  { label: "-20", value: -20 },
  { label: "-10", value: -10 },
  { label: "0", value: 0 },
  { label: "+10", value: 10 },
  { label: "+20", value: 20 },
  { label: "+35", value: 35 }
];

const SCALE_PRESETS: StepperPreset[] = [
  { label: "90%", value: 90 },
  { label: "100%", value: 100 },
  { label: "110%", value: 110 }
];

const SLANT_PRESETS: StepperPreset[] = [
  { label: "-12°", value: -12 },
  { label: "-6°", value: -6 },
  { label: "0°", value: 0 },
  { label: "6°", value: 6 },
  { label: "12°", value: 12 }
];

const ROTATE_PRESETS: StepperPreset[] = [
  { label: "-15°", value: -15 },
  { label: "0°", value: 0 },
  { label: "15°", value: 15 }
];

const SHIFT_PRESETS: StepperPreset[] = [
  { label: "-40", value: -40 },
  { label: "0", value: 0 },
  { label: "+40", value: 40 }
];

function offsetContourWeight(contours: GlyphContour[], delta: number): GlyphContour[] {
  if (delta === 0) return contours;
  return contours.map((c) => {
    const n = c.nodes.length;
    if (!c.closed || n < 3) return c;
    const area = signedContourArea(c);
    const sign = area >= 0 ? 1 : -1;
    const nextNodes = c.nodes.map((node, i) => {
      const prev = c.nodes[(i - 1 + n) % n];
      const next = c.nodes[(i + 1) % n];
      const dx1 = node.x - prev.x;
      const dy1 = node.y - prev.y;
      const l1 = Math.hypot(dx1, dy1) || 1;
      const dx2 = next.x - node.x;
      const dy2 = next.y - node.y;
      const l2 = Math.hypot(dx2, dy2) || 1;
      const nx1 = (dy1 / l1) * sign;
      const ny1 = (-dx1 / l1) * sign;
      const nx2 = (dy2 / l2) * sign;
      const ny2 = (-dx2 / l2) * sign;
      let nx = nx1 + nx2;
      let ny = ny1 + ny2;
      const nl = Math.hypot(nx, ny);
      if (nl > 1e-4) {
        nx /= nl;
        ny /= nl;
      } else {
        nx = nx1;
        ny = ny1;
      }
      const ox = nx * delta;
      const oy = ny * delta;
      return {
        ...node,
        x: node.x + ox,
        y: node.y + oy,
        inX: node.inX + ox,
        inY: node.inY + oy,
        outX: node.outX + ox,
        outY: node.outY + oy
      };
    });
    return { ...c, nodes: nextNodes };
  });
}

function IconWeightOffset() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeLinecap="round">
      <line x1="5" y1="4" x2="5" y2="14" strokeWidth="1.2" />
      <line x1="12.5" y1="4" x2="12.5" y2="14" strokeWidth="2.8" />
    </svg>
  );
}

function IconScaleX() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9 H15 M5.2 6.8 L3 9 L5.2 11.2 M12.8 6.8 L15 9 L12.8 11.2" />
    </svg>
  );
}

function IconScaleY() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 3 V15 M6.8 5.2 L9 3 L11.2 5.2 M6.8 12.8 L9 15 L11.2 12.8" />
    </svg>
  );
}

function IconSlant() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <path d="M7.5 4.5 H13.5 M4.5 13.5 H10.5 M10.5 4.5 L7.5 13.5" />
    </svg>
  );
}

function IconRotate() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.5 9 A4.5 4.5 0 1 1 11.5 5.2" />
      <path d="M11.8 3 V5.6 H9.2" />
    </svg>
  );
}

function IconShiftY() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3.5" y1="13.5" x2="14.5" y2="13.5" />
      <path d="M9 10.5 V4 M6.8 6.2 L9 4 L11.2 6.2" />
    </svg>
  );
}

export function OutlineView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [scope, setScope] = useState<OutlineScope>("selected");
  const [weightDelta, setWeightDelta] = useState(0);
  const [scaleX, setScaleX] = useState(100);
  const [scaleY, setScaleY] = useState(100);
  const [slantDeg, setSlantDeg] = useState(0);
  const [rotateDeg, setRotateDeg] = useState(0);
  const [shiftY, setShiftY] = useState(0);

  const baseSnapshotRef = useRef<Record<string, GlyphContour[]> | null>(null);
  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;

  const asc = project.metrics.ascender || 800;
  const desc = project.metrics.descender || -200;
  const cap = project.metrics.capHeight || 720;
  const xh = project.metrics.xHeight || 520;

  const stats = useMemo(() => {
    if (!activeLayer || activeLayer.contours.length === 0) {
      return { contours: 0, nodes: 0, open: 0, width: 0, height: 0, pathD: "" };
    }
    const nodes = activeLayer.contours.reduce((acc, c) => acc + c.nodes.length, 0);
    const open = activeLayer.contours.filter((c) => !c.closed).length;
    const b = contoursBounds(activeLayer.contours);
    return {
      contours: activeLayer.contours.length,
      nodes,
      open,
      width: b ? Math.round(b.xMax - b.xMin) : 0,
      height: b ? Math.round(b.yMax - b.yMin) : 0,
      pathD: contoursToSvgPath(activeLayer.contours, asc)
    };
  }, [activeLayer, asc]);

  const targetNames = useMemo(() => {
    if (scope === "selected") {
      return activeLayer && activeLayer.contours.length > 0 && activeGlyph ? [activeGlyph.name] : [];
    }
    return Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space" && getActiveGlyphLayer(project, g).contours.length > 0)
      .map((g) => g.name);
  }, [scope, project, activeGlyph, activeLayer]);

  // Instant live parametric application (no Apply button required)
  const applyLiveParams = (nextParams: {
    w: number;
    sx: number;
    sy: number;
    sl: number;
    rot: number;
    dy: number;
  }) => {
    if (targetNames.length === 0) return;
    if (!baseSnapshotRef.current) {
      const snap: Record<string, GlyphContour[]> = {};
      for (const name of targetNames) {
        const g = project.glyphs[name];
        if (g) snap[name] = getActiveGlyphLayer(project, g).contours;
      }
      baseSnapshotRef.current = snap;
    }

    const sx = nextParams.sx / 100;
    const sy = nextParams.sy / 100;
    const skew = Math.tan((nextParams.sl * Math.PI) / 180);
    const rad = (nextParams.rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    let next = project;
    for (const name of targetNames) {
      const orig = baseSnapshotRef.current[name];
      if (!orig) continue;
      let out = correctDirection(orig);
      if (nextParams.w !== 0) {
        out = offsetContourWeight(out, nextParams.w);
      }
      if (sx !== 1 || sy !== 1 || skew !== 0 || rad !== 0 || nextParams.dy !== 0) {
        const a = sx * cos - skew * sy * sin;
        const b = sx * sin + skew * sy * cos;
        const c = -sy * sin;
        const d = sy * cos;
        out = transformContours(out, [a, b, c, d, 0, nextParams.dy]);
      }
      next = updateActiveGlyphLayer(next, name, (layer) => ({
        ...layer,
        contours: roundContours(out)
      }));
    }
    dispatch({ type: "COMMIT_PROJECT", project: next });
  };

  const applyOp = (label: string, fn: (contours: GlyphContour[]) => GlyphContour[]) => {
    if (targetNames.length === 0) return;
    baseSnapshotRef.current = null;
    setWeightDelta(0);
    setScaleX(100);
    setScaleY(100);
    setSlantDeg(0);
    setRotateDeg(0);
    setShiftY(0);
    let next = project;
    for (const name of targetNames) {
      next = updateActiveGlyphLayer(next, name, (layer) => ({
        ...layer,
        contours: fn(layer.contours)
      }));
    }
    dispatch({
      type: "COMMIT_PROJECT",
      project: next,
      message: `${label} (${targetNames.length})`
    });
  };

  const upm = project.metrics.unitsPerEm || 1000;
  const adv = activeLayer?.advanceWidth || 600;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        <MenuSelect
          value={scope}
          options={SCOPE_OPTIONS}
          onChange={(v) => {
            baseSnapshotRef.current = null;
            setScope(v as OutlineScope);
          }}
          className="ai-menu-select--char"
          width="100%"
        />

        {/* Live Vector Outline Preview with Baseline / x-Height / Cap-Height */}
        <div className="ai-live-glyph-box">
          {stats.pathD ? (
            <svg
              viewBox={`${-80} ${-80} ${adv + 160} ${upm + 160}`}
              style={{ width: "100%", height: "100%", display: "block" }}
              preserveAspectRatio="xMidYMid meet"
            >
              <line x1={-60} y1={asc} x2={adv + 60} y2={asc} stroke="#5a8bd0" strokeWidth={6} strokeOpacity={0.55} />
              <line x1={-60} y1={asc - xh} x2={adv + 60} y2={asc - xh} stroke="#666666" strokeWidth={4} strokeDasharray="16 14" />
              <line x1={-60} y1={asc - cap} x2={adv + 60} y2={asc - cap} stroke="#666666" strokeWidth={4} strokeDasharray="16 14" />
              <line x1={0} y1={0} x2={0} y2={asc - desc} stroke="#555555" strokeWidth={4} />
              <line x1={adv} y1={0} x2={adv} y2={asc - desc} stroke="#555555" strokeWidth={4} />
              <path d={stats.pathD} fill="#ececec" fillRule="evenodd" />
            </svg>
          ) : (
            <span className="ai-mono" style={{ fontSize: 10.5, color: "#808080" }}>
              {activeGlyph ? `'${activeGlyph.name}' — no contours yet` : "Select a drawn glyph"}
            </span>
          )}
          <span
            className="ai-mono"
            style={{
              position: "absolute",
              left: 6,
              bottom: 4,
              fontSize: 9.5,
              color: "#9a9a9a"
            }}
          >
            {activeGlyph ? activeGlyph.name : "—"}
          </span>
          <span
            className="ai-mono"
            style={{
              position: "absolute",
              right: 6,
              bottom: 4,
              fontSize: 9.5,
              color: "#9a9a9a"
            }}
          >
            {stats.contours}c · {stats.nodes}n · {stats.width}×{stats.height}
          </span>
        </div>

        {/* 2x3 Live Parametric Weight & Transform Steppers (instant update, no Apply button) */}
        <div className="ai-char-grid">
          <StepperField
            icon={<IconWeightOffset />}
            value={weightDelta}
            min={-60}
            max={80}
            step={5}
            title="Stem Weight (+/- UPM thicken or thin live)"
            presets={WEIGHT_PRESETS}
            onChange={(v) => {
              setWeightDelta(v);
              applyLiveParams({ w: v, sx: scaleX, sy: scaleY, sl: slantDeg, rot: rotateDeg, dy: shiftY });
            }}
          />
          <StepperField
            icon={<IconSlant />}
            value={slantDeg}
            min={-30}
            max={30}
            step={1}
            suffix="°"
            title="Oblique Slant Angle (°)"
            presets={SLANT_PRESETS}
            onChange={(v) => {
              setSlantDeg(v);
              applyLiveParams({ w: weightDelta, sx: scaleX, sy: scaleY, sl: v, rot: rotateDeg, dy: shiftY });
            }}
          />
          <StepperField
            icon={<IconScaleX />}
            value={scaleX}
            min={40}
            max={200}
            step={5}
            suffix="%"
            title="Horizontal Scale (%)"
            presets={SCALE_PRESETS}
            onChange={(v) => {
              setScaleX(v);
              applyLiveParams({ w: weightDelta, sx: v, sy: scaleY, sl: slantDeg, rot: rotateDeg, dy: shiftY });
            }}
          />
          <StepperField
            icon={<IconScaleY />}
            value={scaleY}
            min={40}
            max={200}
            step={5}
            suffix="%"
            title="Vertical Scale (%)"
            presets={SCALE_PRESETS}
            onChange={(v) => {
              setScaleY(v);
              applyLiveParams({ w: weightDelta, sx: scaleX, sy: v, sl: slantDeg, rot: rotateDeg, dy: shiftY });
            }}
          />
          <StepperField
            icon={<IconRotate />}
            value={rotateDeg}
            min={-180}
            max={180}
            step={5}
            suffix="°"
            title="Rotate (°)"
            presets={ROTATE_PRESETS}
            onChange={(v) => {
              setRotateDeg(v);
              applyLiveParams({ w: weightDelta, sx: scaleX, sy: scaleY, sl: slantDeg, rot: v, dy: shiftY });
            }}
          />
          <StepperField
            icon={<IconShiftY />}
            value={shiftY}
            min={-300}
            max={300}
            step={10}
            title="Baseline Shift (UPM)"
            presets={SHIFT_PRESETS}
            onChange={(v) => {
              setShiftY(v);
              applyLiveParams({ w: weightDelta, sx: scaleX, sy: scaleY, sl: slantDeg, rot: rotateDeg, dy: v });
            }}
          />
        </div>
      </div>

      {/* Uniform 26px Native Footer (Winding, Extrema, Round Grid, Reverse, Flip H, Flip V) */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Correct Path Direction (Winding)"
          aria-label="Correct Direction"
          disabled={targetNames.length === 0}
          onClick={() => applyOp("Corrected Direction", correctDirection)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12.5 8 A4.5 4.5 0 1 1 8 3.5" />
            <path d="M8 1.6 L10.2 3.5 L8 5.4" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Add Extrema Points"
          aria-label="Add Extrema"
          disabled={targetNames.length === 0}
          onClick={() => applyOp("Added Extrema", addExtremes)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
            <circle cx="8" cy="8" r="4.5" />
            <rect x="7.1" y="2.6" width="1.8" height="1.8" fill="currentColor" stroke="none" />
            <rect x="7.1" y="11.6" width="1.8" height="1.8" fill="currentColor" stroke="none" />
            <rect x="2.6" y="7.1" width="1.8" height="1.8" fill="currentColor" stroke="none" />
            <rect x="11.6" y="7.1" width="1.8" height="1.8" fill="currentColor" stroke="none" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Round Coordinates to Integer Grid"
          aria-label="Round Grid"
          disabled={targetNames.length === 0}
          onClick={() => applyOp("Rounded Grid", roundContours)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="3" y1="6" x2="13" y2="6" />
            <line x1="3" y1="10" x2="13" y2="10" />
            <line x1="6" y1="3" x2="6" y2="13" />
            <line x1="10" y1="3" x2="10" y2="13" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Reverse Contour Direction"
          aria-label="Reverse Path"
          disabled={targetNames.length === 0}
          onClick={() => applyOp("Reversed Path", (cs) => cs.map(reverseContour))}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 6 H13 M10.5 3.5 L13 6 L10.5 8.5" />
            <path d="M13 10 H3 M5.5 7.5 L3 10 L5.5 12.5" />
          </svg>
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <line x1="8" y1="2.5" x2="8" y2="13.5" strokeDasharray="2 2" />
            <polygon points="6,5 2.5,8 6,11" />
            <polygon points="10,5 13.5,8 10,11" fill="currentColor" />
          </svg>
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <line x1="2.5" y1="8" x2="13.5" y2="8" strokeDasharray="2 2" />
            <polygon points="5,6 8,2.5 11,6" />
            <polygon points="5,10 8,13.5 11,10" fill="currentColor" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
