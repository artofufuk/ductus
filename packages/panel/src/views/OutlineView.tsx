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
  { label: "85%", value: 85 },
  { label: "95%", value: 95 },
  { label: "100%", value: 100 },
  { label: "105%", value: 105 },
  { label: "115%", value: 115 }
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
  { label: "-5°", value: -5 },
  { label: "0°", value: 0 },
  { label: "5°", value: 5 },
  { label: "15°", value: 15 }
];

const SHIFT_PRESETS: StepperPreset[] = [
  { label: "-40", value: -40 },
  { label: "-10", value: -10 },
  { label: "0", value: 0 },
  { label: "+10", value: 10 },
  { label: "+40", value: 40 }
];

const WIDTH_PRESETS: StepperPreset[] = [
  { label: "400", value: 400 },
  { label: "520", value: 520 },
  { label: "600", value: 600 },
  { label: "720", value: 720 },
  { label: "850", value: 850 }
];

const HEIGHT_PRESETS: StepperPreset[] = [
  { label: "520 x-H", value: 520 },
  { label: "720 Cap", value: 720 },
  { label: "800 Asc", value: 800 }
];

const MARK_PRESETS: StepperPreset[] = [
  { label: "-30", value: -30 },
  { label: "-10", value: -10 },
  { label: "0", value: 0 },
  { label: "+10", value: 10 },
  { label: "+30", value: 30 }
];

/**
 * Independent Horizontal & Vertical stem offset (Glyphs/FontLab Offset Curve).
 * Expands outer contours (CCW) and tightens counters (CW) along contour normals.
 */
function offsetContourAnisotropic(
  contours: GlyphContour[],
  deltaH: number,
  deltaV: number
): GlyphContour[] {
  if (deltaH === 0 && deltaV === 0) return contours;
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
      const ox = nx * deltaH;
      const oy = ny * deltaV;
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

function IconStemH() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeLinecap="round">
      <line x1="5.5" y1="4" x2="5.5" y2="14" strokeWidth="1.2" />
      <line x1="12.5" y1="4" x2="12.5" y2="14" strokeWidth="2.8" />
    </svg>
  );
}

function IconStemV() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeLinecap="round">
      <line x1="4" y1="5.5" x2="14" y2="5.5" strokeWidth="1.2" />
      <line x1="4" y1="12.5" x2="14" y2="12.5" strokeWidth="2.8" />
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

function IconShiftX() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <line x1="4.5" y1="3.5" x2="4.5" y2="14.5" />
      <path d="M7.5 9 H14 M11.8 6.8 L14 9 L11.8 11.2" />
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

function IconBoxW() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3.2" y1="3.5" x2="3.2" y2="14.5" />
      <line x1="14.8" y1="3.5" x2="14.8" y2="14.5" />
      <path d="M5.5 9 H12.5 M7.3 7.2 L5.5 9 L7.3 10.8 M10.7 7.2 L12.5 9 L10.7 10.8" />
    </svg>
  );
}

function IconBoxH() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3.5" y1="3.2" x2="14.5" y2="3.2" />
      <line x1="3.5" y1="14.8" x2="14.5" y2="14.8" />
      <path d="M9 5.5 V12.5 M7.2 7.3 L9 5.5 L10.8 7.3 M7.2 10.7 L9 12.5 L10.8 10.7" />
    </svg>
  );
}

function IconMarkX() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.2 10.2 C5.2 6.8 6.8 4.8 9 4.8 C11.2 4.8 12.8 6.8 12.8 10.2" />
      <circle cx="9" cy="13.2" r="1.4" />
      <path d="M12 13.2 H15.2 M13.8 11.8 L15.2 13.2 L13.8 14.6" />
    </svg>
  );
}

function IconMarkY() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 10.5 C5 7.2 6.8 5.2 9 5.2 C11.2 5.2 13 7.2 13 10.5" />
      <path d="M9 11.8 V15.2 M7.4 13.8 L9 15.2 L10.6 13.8" />
      <circle cx="9" cy="2.6" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function OutlineView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [scope, setScope] = useState<OutlineScope>("selected");
  const [weightH, setWeightH] = useState(0);
  const [weightV, setWeightV] = useState(0);
  const [scaleX, setScaleX] = useState(100);
  const [scaleY, setScaleY] = useState(100);
  const [slantDeg, setSlantDeg] = useState(0);
  const [rotateDeg, setRotateDeg] = useState(0);
  const [shiftX, setShiftX] = useState(0);
  const [shiftY, setShiftY] = useState(0);
  const [markX, setMarkX] = useState(0);
  const [markY, setMarkY] = useState(0);

  const baseSnapshotRef = useRef<Record<string, GlyphContour[]> | null>(null);
  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;

  const cap = project.metrics.capHeight || 720;
  const adv = activeLayer?.advanceWidth || 600;

  const stats = useMemo(() => {
    if (!activeLayer || activeLayer.contours.length === 0) {
      return { contours: 0, nodes: 0, width: 0, height: 0 };
    }
    const nodes = activeLayer.contours.reduce((acc, c) => acc + c.nodes.length, 0);
    const b = contoursBounds(activeLayer.contours);
    return {
      contours: activeLayer.contours.length,
      nodes,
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

  const applyLiveParams = (p: {
    wh: number;
    wv: number;
    sx: number;
    sy: number;
    sl: number;
    rot: number;
    dx: number;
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

    const sx = p.sx / 100;
    const sy = p.sy / 100;
    const skew = Math.tan((p.sl * Math.PI) / 180);
    const rad = (p.rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    let next = project;
    for (const name of targetNames) {
      const orig = baseSnapshotRef.current[name];
      if (!orig) continue;
      let out = correctDirection(orig);
      if (p.wh !== 0 || p.wv !== 0) {
        out = offsetContourAnisotropic(out, p.wh, p.wv);
      }
      if (sx !== 1 || sy !== 1 || skew !== 0 || rad !== 0 || p.dx !== 0 || p.dy !== 0) {
        const a = sx * cos - skew * sy * sin;
        const b = sx * sin + skew * sy * cos;
        const c = -sy * sin;
        const d = sy * cos;
        out = transformContours(out, [a, b, c, d, p.dx, p.dy]);
      }
      next = updateActiveGlyphLayer(next, name, (layer) => ({
        ...layer,
        contours: roundContours(out)
      }));
    }
    dispatch({ type: "COMMIT_PROJECT", project: next });
  };

  const resetInputs = () => {
    baseSnapshotRef.current = null;
    setWeightH(0);
    setWeightV(0);
    setScaleX(100);
    setScaleY(100);
    setSlantDeg(0);
    setRotateDeg(0);
    setShiftX(0);
    setShiftY(0);
  };

  const applyOp = (label: string, fn: (contours: GlyphContour[]) => GlyphContour[]) => {
    if (targetNames.length === 0) return;
    resetInputs();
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

  const currentParams = {
    wh: weightH,
    wv: weightV,
    sx: scaleX,
    sy: scaleY,
    sl: slantDeg,
    rot: rotateDeg,
    dx: shiftX,
    dy: shiftY
  };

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

        {/* Row 1: Anisotropic Stem Offset (H-Stem & V-Stem Contrast) */}
        <div className="ai-char-grid">
          <StepperField
            icon={<IconStemH />}
            value={weightH}
            min={-60}
            max={80}
            step={5}
            title="Horizontal Stem Weight Offset (+/- UPM)"
            presets={WEIGHT_PRESETS}
            onChange={(v) => {
              setWeightH(v);
              applyLiveParams({ ...currentParams, wh: v });
            }}
          />
          <StepperField
            icon={<IconStemV />}
            value={weightV}
            min={-60}
            max={80}
            step={5}
            title="Vertical Stem / Bar Weight Offset (+/- UPM)"
            presets={WEIGHT_PRESETS}
            onChange={(v) => {
              setWeightV(v);
              applyLiveParams({ ...currentParams, wv: v });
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
              applyLiveParams({ ...currentParams, sx: v });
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
              applyLiveParams({ ...currentParams, sy: v });
            }}
          />
        </div>

        <div className="ai-char-divider" />

        {/* Row 2: Slant, Rotate, Shift X, Shift Y */}
        <div className="ai-char-grid">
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
              applyLiveParams({ ...currentParams, sl: v });
            }}
          />
          <StepperField
            icon={<IconRotate />}
            value={rotateDeg}
            min={-180}
            max={180}
            step={5}
            suffix="°"
            title="Rotation Angle (°)"
            presets={ROTATE_PRESETS}
            onChange={(v) => {
              setRotateDeg(v);
              applyLiveParams({ ...currentParams, rot: v });
            }}
          />
          <StepperField
            icon={<IconShiftX />}
            value={shiftX}
            min={-300}
            max={300}
            step={10}
            title="Horizontal Shift (UPM)"
            presets={SHIFT_PRESETS}
            onChange={(v) => {
              setShiftX(v);
              applyLiveParams({ ...currentParams, dx: v });
            }}
          />
          <StepperField
            icon={<IconShiftY />}
            value={shiftY}
            min={-300}
            max={300}
            step={10}
            title="Vertical Baseline Shift (UPM)"
            presets={SHIFT_PRESETS}
            onChange={(v) => {
              setShiftY(v);
              applyLiveParams({ ...currentParams, dy: v });
            }}
          />
        </div>

        <div className="ai-char-divider" />

        {/* Matching 2x2 Native Illustrator Steppers (Target W / Target H / Diacritic Mark X & Y) */}
        <div className="ai-char-grid">
          <StepperField
            icon={<IconBoxW />}
            value={stats.width}
            min={0}
            max={2000}
            step={10}
            title="Target Bounding Width (UPM — scales outline horizontally)"
            presets={WIDTH_PRESETS}
            onChange={(targetW) => {
              if (targetW <= 0 || stats.width <= 0) return;
              const factor = targetW / stats.width;
              applyOp(`Scaled Width to ${targetW}`, (cs) => {
                const b = contoursBounds(cs);
                if (!b) return cs;
                const ox = b.xMin;
                return roundContours(
                  transformContours(cs, [factor, 0, 0, 1, ox * (1 - factor), 0])
                );
              });
            }}
          />
          <StepperField
            icon={<IconBoxH />}
            value={stats.height}
            min={0}
            max={2000}
            step={10}
            title="Target Bounding Height (UPM — scales outline vertically from baseline)"
            presets={HEIGHT_PRESETS}
            onChange={(targetH) => {
              if (targetH <= 0 || stats.height <= 0) return;
              const factor = targetH / stats.height;
              applyOp(`Scaled Height to ${targetH}`, (cs) => {
                const b = contoursBounds(cs);
                if (!b) return cs;
                const oy = b.yMin;
                return roundContours(
                  transformContours(cs, [1, 0, 0, factor, 0, oy * (1 - factor)])
                );
              });
            }}
          />
          <StepperField
            icon={<IconMarkX />}
            value={markX}
            min={-200}
            max={200}
            step={5}
            title="Diacritic / Cedilla Mark Offset X (UPM — shifts cedilla/accent on ş, ç, ğ, ö, ü)"
            presets={MARK_PRESETS}
            onChange={(v) => {
              const delta = v - markX;
              setMarkX(v);
              if (!activeGlyph || delta === 0) return;
              const next = updateActiveGlyphLayer(project, activeGlyph.name, (layer) => {
                if (layer.components && layer.components.length > 1) {
                  return {
                    ...layer,
                    components: layer.components.map((comp, idx) =>
                      idx > 0 ? { ...comp, xOffset: comp.xOffset + delta } : comp
                    )
                  };
                }
                if (layer.contours.length > 1) {
                  const lastIdx = layer.contours.length - 1;
                  return {
                    ...layer,
                    contours: layer.contours.map((c, idx) =>
                      idx === lastIdx ? transformContours([c], [1, 0, 0, 1, delta, 0])[0] : c
                    )
                  };
                }
                return layer;
              });
              dispatch({ type: "COMMIT_PROJECT", project: next });
            }}
          />
          <StepperField
            icon={<IconMarkY />}
            value={markY}
            min={-200}
            max={200}
            step={5}
            title="Diacritic / Cedilla Mark Offset Y (UPM — adjusts vertical gap of cedilla/accent)"
            presets={MARK_PRESETS}
            onChange={(v) => {
              const delta = v - markY;
              setMarkY(v);
              if (!activeGlyph || delta === 0) return;
              const next = updateActiveGlyphLayer(project, activeGlyph.name, (layer) => {
                if (layer.components && layer.components.length > 1) {
                  return {
                    ...layer,
                    components: layer.components.map((comp, idx) =>
                      idx > 0 ? { ...comp, yOffset: comp.yOffset + delta } : comp
                    )
                  };
                }
                if (layer.contours.length > 1) {
                  const lastIdx = layer.contours.length - 1;
                  return {
                    ...layer,
                    contours: layer.contours.map((c, idx) =>
                      idx === lastIdx ? transformContours([c], [1, 0, 0, 1, 0, delta])[0] : c
                    )
                  };
                }
                return layer;
              });
              dispatch({ type: "COMMIT_PROJECT", project: next });
            }}
          />
        </div>
      </div>

      {/* Uniform 26px Native Footer (Align L/C/R/Base, Winding, Extrema, Round Grid, Reverse, Flip H/V) */}
      <footer className="ai-native-footer">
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="2.8" y1="2.5" x2="2.8" y2="13.5" />
            <rect x="5" y="4.5" width="7.5" height="2.6" rx="0.4" />
            <rect x="5" y="9" width="5" height="2.6" rx="0.4" />
          </svg>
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="8" y1="2.5" x2="8" y2="13.5" />
            <rect x="3.5" y="4.5" width="9" height="2.6" rx="0.4" />
            <rect x="5" y="9" width="6" height="2.6" rx="0.4" />
          </svg>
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="13.2" y1="2.5" x2="13.2" y2="13.5" />
            <rect x="3.5" y="4.5" width="7.5" height="2.6" rx="0.4" />
            <rect x="6" y="9" width="5" height="2.6" rx="0.4" />
          </svg>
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="2.5" y1="13.2" x2="13.5" y2="13.2" />
            <rect x="4.5" y="3.5" width="2.6" height="7.5" rx="0.4" />
            <rect x="9" y="6" width="2.6" height="5" rx="0.4" />
          </svg>
        </button>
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
