import React, { useMemo, useState } from "react";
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
  { label: "-20 Light", value: -20 },
  { label: "-10 Thin", value: -10 },
  { label: "0", value: 0 },
  { label: "+10 Medium", value: 10 },
  { label: "+20 Bold", value: 20 },
  { label: "+35 Heavy", value: 35 }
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

const SHIFT_PRESETS: StepperPreset[] = [
  { label: "-40", value: -40 },
  { label: "0", value: 0 },
  { label: "+40", value: 40 }
];

/**
 * Optical stem weight offset (+/- UPM) along outward contour normals.
 * Outer contours (CCW, area > 0) expand outward; inner counters (CW, area < 0) shrink inward.
 */
function offsetContourWeight(contours: GlyphContour[], delta: number): GlyphContour[] {
  if (delta === 0) return contours;
  return contours.map((c) => {
    const n = c.nodes.length;
    if (!c.closed || n < 3) return c;
    const area = signedContourArea(c);
    // For CCW outer contours (area > 0), outward normal of tangent (tx, ty) is (ty, -tx).
    // For CW counters (area < 0), inward normal of tangent (tx, ty) is also (ty, -tx) when area sign is respected.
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
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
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

function IconSlant() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <path d="M7.5 4.5 H13.5 M4.5 13.5 H10.5 M10.5 4.5 L7.5 13.5" />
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
  const [slantDeg, setSlantDeg] = useState(0);
  const [shiftY, setShiftY] = useState(0);

  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;

  const stats = useMemo(() => {
    if (!activeLayer || activeLayer.contours.length === 0) {
      return { contours: 0, nodes: 0, open: 0, width: 0, height: 0 };
    }
    const nodes = activeLayer.contours.reduce((acc, c) => acc + c.nodes.length, 0);
    const open = activeLayer.contours.filter((c) => !c.closed).length;
    const b = contoursBounds(activeLayer.contours);
    return {
      contours: activeLayer.contours.length,
      nodes,
      open,
      width: b ? Math.round(b.xMax - b.xMin) : 0,
      height: b ? Math.round(b.yMax - b.yMin) : 0
    };
  }, [activeLayer]);

  const targetNames = useMemo(() => {
    if (scope === "selected") {
      return activeLayer && activeLayer.contours.length > 0 && activeGlyph ? [activeGlyph.name] : [];
    }
    return Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space" && getActiveGlyphLayer(project, g).contours.length > 0)
      .map((g) => g.name);
  }, [scope, project, activeGlyph, activeLayer]);

  const applyOp = (label: string, fn: (contours: GlyphContour[]) => GlyphContour[]) => {
    if (targetNames.length === 0) return;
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

  const handleApplyTransform = () => {
    if (targetNames.length === 0) return;
    if (weightDelta === 0 && scaleX === 100 && slantDeg === 0 && shiftY === 0) return;
    const sx = scaleX / 100;
    const skew = Math.tan((slantDeg * Math.PI) / 180);
    applyOp("Applied Outline", (contours) => {
      let out = correctDirection(contours);
      if (weightDelta !== 0) {
        out = offsetContourWeight(out, weightDelta);
      }
      if (scaleX !== 100 || slantDeg !== 0 || shiftY !== 0) {
        out = transformContours(out, [sx, 0, skew, 1, 0, shiftY]);
      }
      return roundContours(out);
    });
    setWeightDelta(0);
    setScaleX(100);
    setSlantDeg(0);
    setShiftY(0);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        <MenuSelect
          value={scope}
          options={SCOPE_OPTIONS}
          onChange={(v) => setScope(v as OutlineScope)}
          className="ai-menu-select--char"
          width="100%"
        />

        {/* Compact 2x2 Parametric Weight & Transform */}
        <div className="ai-char-grid">
          <StepperField
            icon={<IconWeightOffset />}
            value={weightDelta}
            min={-60}
            max={80}
            step={5}
            title="Stem Weight Offset (+/- UPM thicken or thin)"
            presets={WEIGHT_PRESETS}
            onChange={setWeightDelta}
          />
          <StepperField
            icon={<IconScaleX />}
            value={scaleX}
            min={40}
            max={200}
            step={5}
            suffix="%"
            title="Horizontal Width Scale (%)"
            presets={SCALE_PRESETS}
            onChange={setScaleX}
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
            onChange={setSlantDeg}
          />
          <StepperField
            icon={<IconShiftY />}
            value={shiftY}
            min={-300}
            max={300}
            step={10}
            title="Baseline Shift (UPM)"
            presets={SHIFT_PRESETS}
            onChange={setShiftY}
          />
        </div>

        <button
          type="button"
          className="ai-btn-accent"
          disabled={targetNames.length === 0}
          style={{ opacity: targetNames.length === 0 ? 0.45 : 1 }}
          onClick={handleApplyTransform}
        >
          Apply ({targetNames.length})
        </button>

        {/* Minimal Readout Strip */}
        <div
          className="ai-mono"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 10,
            color: "#a8a8a8",
            padding: "4px 2px 0 2px"
          }}
        >
          <span>{activeGlyph ? activeGlyph.name : "—"}</span>
          <span>
            {stats.contours}c · {stats.nodes}n · {stats.width}×{stats.height}
          </span>
        </div>
      </div>

      {/* Uniform 26px Native Footer (Winding, Extrema, Round Grid, Reverse) */}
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
      </footer>
    </div>
  );
}
