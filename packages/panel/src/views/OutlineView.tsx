import React, { useMemo, useState } from "react";
import {
  addExtremes,
  contoursBounds,
  correctDirection,
  reverseContour,
  roundContours,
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

const SHIFT_PRESETS: StepperPreset[] = [
  { label: "-50", value: -50 },
  { label: "-20", value: -20 },
  { label: "0", value: 0 },
  { label: "+20", value: 20 },
  { label: "+50", value: 50 }
];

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
  const [scaleX, setScaleX] = useState(100);
  const [scaleY, setScaleY] = useState(100);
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

  const applyOp = (
    label: string,
    fn: (contours: NonNullable<typeof activeLayer>["contours"]) => NonNullable<typeof activeLayer>["contours"]
  ) => {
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
    if (scaleX === 100 && scaleY === 100 && slantDeg === 0 && shiftY === 0) return;
    const sx = scaleX / 100;
    const sy = scaleY / 100;
    const skew = Math.tan((slantDeg * Math.PI) / 180);
    applyOp("Transformed", (contours) =>
      roundContours(
        transformContours(contours, [sx, 0, skew * sy, sy, 0, shiftY])
      )
    );
    setScaleX(100);
    setScaleY(100);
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

        {/* Active Glyph Vector Diagnostics */}
        <div className="ai-form-row">
          <span className="ai-form-label">Glyph</span>
          <div className="ai-form-input ai-mono" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#383838", color: "#cccccc" }}>
            <span>{activeGlyph ? activeGlyph.name : "None"}</span>
            <span style={{ color: "#9a9a9a", fontSize: 10 }}>
              {stats.contours}c · {stats.nodes}n
            </span>
          </div>
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Bounds</span>
          <div className="ai-form-input ai-mono" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#383838", color: "#cccccc" }}>
            <span>{stats.width} × {stats.height}</span>
            <span style={{ color: stats.open > 0 ? "#e06c75" : "#9a9a9a", fontSize: 10 }}>
              {stats.open > 0 ? `${stats.open} open` : "closed"}
            </span>
          </div>
        </div>

        <div className="ai-char-divider" />

        {/* Quick Vector Cleanup Operations */}
        <div className="ai-char-grid">
          <button
            type="button"
            className="ai-kern-chip"
            style={{ cursor: "pointer" }}
            disabled={targetNames.length === 0}
            onClick={() => applyOp("Corrected Direction", correctDirection)}
          >
            Correct Winding
          </button>
          <button
            type="button"
            className="ai-kern-chip"
            style={{ cursor: "pointer" }}
            disabled={targetNames.length === 0}
            onClick={() => applyOp("Added Extrema", addExtremes)}
          >
            Add Extrema
          </button>
          <button
            type="button"
            className="ai-kern-chip"
            style={{ cursor: "pointer" }}
            disabled={targetNames.length === 0}
            onClick={() => applyOp("Rounded Grid", roundContours)}
          >
            Round to Grid
          </button>
          <button
            type="button"
            className="ai-kern-chip"
            style={{ cursor: "pointer" }}
            disabled={targetNames.length === 0}
            onClick={() => applyOp("Reversed Path", (cs) => cs.map(reverseContour))}
          >
            Reverse Path
          </button>
        </div>

        <div className="ai-char-divider" />

        {/* Parametric 2x2 Vector Transform */}
        <div className="ai-char-grid">
          <StepperField
            icon={<IconScaleX />}
            value={scaleX}
            min={25}
            max={300}
            step={5}
            suffix="%"
            title="Horizontal Scale (%)"
            presets={SCALE_PRESETS}
            onChange={setScaleX}
          />
          <StepperField
            icon={<IconScaleY />}
            value={scaleY}
            min={25}
            max={300}
            step={5}
            suffix="%"
            title="Vertical Scale (%)"
            presets={SCALE_PRESETS}
            onChange={setScaleY}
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
            min={-400}
            max={400}
            step={10}
            title="Vertical Baseline Shift (UPM)"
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
          Apply Transform ({targetNames.length})
        </button>
      </div>

      {/* Uniform 26px Native Footer */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Full Cleanup (Direction + Extrema + Round Grid)"
          aria-label="Clean All"
          disabled={targetNames.length === 0}
          onClick={() =>
            applyOp("Cleaned Outlines", (cs) => roundContours(correctDirection(addExtremes(cs))))
          }
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
