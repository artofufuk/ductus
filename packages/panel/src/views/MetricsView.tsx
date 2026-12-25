import React, { useMemo, useState } from "react";
import { applyMetricsKeys, autoSpaceProject } from "@ductus/font-engine";
import {
  isRunningInIllustrator,
  updateGlyphArtboardMetricsInIllustrator
} from "../lib/cep";
import { getContoursHorizontalBounds, shiftContoursX } from "../lib/glyph-metrics";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { StepperField, type StepperPreset } from "../components/StepperField";

type SpacingScope = "all" | "upper" | "lower" | "figures" | "selected";

const SCOPE_OPTIONS: MenuOption[] = [
  { value: "all", label: "All Drawn Glyphs" },
  { value: "upper", label: "Uppercase (A–Z)" },
  { value: "lower", label: "Lowercase (a–z)" },
  { value: "figures", label: "Figures (0–9)" },
  { value: "selected", label: "Selected Glyph" }
];

const BASE_PRESETS: StepperPreset[] = [
  { label: "30 Tight", value: 30 },
  { label: "45 Compact", value: 45 },
  { label: "60 Standard", value: 60 },
  { label: "75 Open", value: 75 },
  { label: "95 Loose", value: 95 },
  { label: "120 Display", value: 120 }
];

const ROUND_PRESETS: StepperPreset[] = [
  { label: "55%", value: 55 },
  { label: "65%", value: 65 },
  { label: "68%", value: 68 },
  { label: "80%", value: 80 },
  { label: "100%", value: 100 }
];

const DIAG_PRESETS: StepperPreset[] = [
  { label: "20%", value: 20 },
  { label: "30%", value: 30 },
  { label: "38%", value: 38 },
  { label: "55%", value: 55 },
  { label: "75%", value: 75 }
];

const DELTA_PRESETS: StepperPreset[] = [
  { label: "-20", value: -20 },
  { label: "-10", value: -10 },
  { label: "0", value: 0 },
  { label: "+10", value: 10 },
  { label: "+20", value: 20 },
  { label: "+30", value: 30 }
];

const MIN_SB_PRESETS: StepperPreset[] = [
  { label: "0", value: 0 },
  { label: "10", value: 10 },
  { label: "20", value: 20 },
  { label: "30", value: 30 }
];

const BIAS_PRESETS: StepperPreset[] = [
  { label: "-15%", value: -15 },
  { label: "-5%", value: -5 },
  { label: "0%", value: 0 },
  { label: "+5%", value: 5 },
  { label: "+15%", value: 15 }
];

const ROUND_LEFT = new Set(["O", "C", "G", "Q", "S", "o", "c", "e", "d", "q", "g", "a", "s", "0", "6", "8", "9"]);
const ROUND_RIGHT = new Set(["O", "D", "P", "B", "R", "Q", "S", "o", "b", "p", "e", "s", "0", "3", "6", "8", "9"]);
const DIAG_LEFT = new Set(["A", "V", "W", "Y", "X", "T", "Z", "v", "w", "y", "x", "z", "4", "7"]);
const DIAG_RIGHT = new Set(["A", "V", "W", "Y", "X", "K", "T", "L", "Z", "v", "w", "y", "x", "k", "z", "7"]);

function IconBaseSb() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <line x1="2.5" y1="3.5" x2="2.5" y2="14.5" />
      <line x1="15.5" y1="3.5" x2="15.5" y2="14.5" />
      <path d="M5 9 H13 M6.8 7.2 L5 9 L6.8 10.8 M11.2 7.2 L13 9 L11.2 10.8" />
    </svg>
  );
}

function IconRoundFactor() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3">
      <circle cx="9" cy="9" r="5.2" />
    </svg>
  );
}

function IconDiagFactor() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 14 L9 4 L14 14 M5.8 10.6 H12.2" />
    </svg>
  );
}

function IconDelta() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 4 L14.2 13.5 H3.8 Z" />
    </svg>
  );
}

function IconMinFloor() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <line x1="3.5" y1="13.5" x2="14.5" y2="13.5" />
      <path d="M9 4 V11 M6.5 8.5 L9 11 L11.5 8.5" strokeLinejoin="round" />
    </svg>
  );
}

function IconBias() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <line x1="9" y1="3.5" x2="9" y2="14.5" />
      <path d="M4 9 H7 M11 9 H14" />
    </svg>
  );
}

export function MetricsView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [scope, setScope] = useState<SpacingScope>("all");
  const [baseSb, setBaseSb] = useState<number>(60);
  const [roundPct, setRoundPct] = useState<number>(68);
  const [diagPct, setDiagPct] = useState<number>(38);
  const [delta, setDelta] = useState<number>(0);
  const [minSb, setMinSb] = useState<number>(10);
  const [biasPct, setBiasPct] = useState<number>(0);
  const [gridStep, setGridStep] = useState<number>(1);

  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;

  const activeMetrics = useMemo(() => {
    if (!activeLayer) return { lsb: 0, rsb: 0, width: 0, hasContours: false };
    const b = getContoursHorizontalBounds(activeLayer.contours);
    if (!b) return { lsb: 0, rsb: 0, width: Math.round(activeLayer.advanceWidth), hasContours: false };
    const lsb = Math.round(b.minX);
    const width = Math.round(activeLayer.advanceWidth);
    const rsb = Math.round(width - b.maxX);
    return { lsb, rsb, width, hasContours: true };
  }, [activeLayer]);

  const targetNames = useMemo(() => {
    const names: string[] = [];
    for (const g of Object.values(project.glyphs)) {
      if (g.name === ".notdef" || g.name === "space") continue;
      const layer = getActiveGlyphLayer(project, g);
      if (layer.contours.length === 0) continue;
      if (scope === "selected") {
        if (g.name === selectedGlyphName) names.push(g.name);
        continue;
      }
      const ch = g.character ?? "";
      if (scope === "upper" && !/^[A-ZÇĞİÖŞÜ]$/.test(ch)) continue;
      if (scope === "lower" && !/^[a-zçğıöşü]$/.test(ch)) continue;
      if (scope === "figures" && !/^[0-9]$/.test(ch)) continue;
      names.push(g.name);
    }
    return names;
  }, [project, scope, selectedGlyphName]);

  const syncArtboards = (nextProj: typeof project, glyphNames: string[]) => {
    if (!isRunningInIllustrator()) return;
    for (const name of glyphNames) {
      const g = nextProj.glyphs[name];
      if (!g) continue;
      const layer = getActiveGlyphLayer(nextProj, g);
      updateGlyphArtboardMetricsInIllustrator({
        glyphName: name,
        advanceWidth: layer.advanceWidth,
        deltaLsb: 0,
        unitsPerEm: nextProj.metrics.unitsPerEm
      }).catch(() => {});
    }
  };

  const applyLiveOpticalSpacing = (params: {
    base: number;
    round: number;
    diag: number;
    del: number;
    floor: number;
    bias: number;
    step?: number;
  }) => {
    if (targetNames.length === 0) return;
    const snapStep = params.step ?? gridStep;
    const snap = (v: number) => (snapStep > 1 ? Math.round(v / snapStep) * snapStep : Math.round(v));
    let next = project;
    const touched: string[] = [];

    for (const name of targetNames) {
      const g = next.glyphs[name];
      if (!g) continue;
      const layer = getActiveGlyphLayer(next, g);
      const bounds = getContoursHorizontalBounds(layer.contours);
      if (!bounds) continue;

      const ch = g.character ?? name;
      const lFactor = ROUND_LEFT.has(ch)
        ? params.round / 100
        : DIAG_LEFT.has(ch)
          ? params.diag / 100
          : 1;
      const rFactor = ROUND_RIGHT.has(ch)
        ? params.round / 100
        : DIAG_RIGHT.has(ch)
          ? params.diag / 100
          : 1;

      const biasRatio = params.bias / 100;
      const targetLsb = Math.max(params.floor, snap(params.base * lFactor * (1 + biasRatio) + params.del));
      const targetRsb = Math.max(params.floor, snap(params.base * rFactor * (1 - biasRatio) + params.del));
      const glyphW = Math.round(bounds.maxX - bounds.minX);
      const nextWidth = Math.max(20, snap(glyphW + targetLsb + targetRsb));
      const dx = Math.round(targetLsb - bounds.minX);

      next = updateActiveGlyphLayer(next, name, (l) => ({
        ...l,
        advanceWidth: nextWidth,
        contours: dx !== 0 ? shiftContoursX(l.contours, dx) : l.contours
      }));
      touched.push(name);
    }

    const cascaded = applyMetricsKeys(next);
    const allChanged = Array.from(new Set([...touched, ...cascaded.changed]));
    dispatch({
      type: "COMMIT_PROJECT",
      project: cascaded.project,
      message: `Spaced ${allChanged.length} glyph(s)`
    });
    syncArtboards(cascaded.project, allChanged);
  };

  const handleUpdateMetricKey = (
    field: "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey",
    val: string
  ) => {
    if (!activeGlyph) return;
    const cleaned = val.trim();
    const withKey = {
      ...project,
      glyphs: {
        ...project.glyphs,
        [activeGlyph.name]: {
          ...activeGlyph,
          [field]: cleaned || undefined
        }
      }
    };
    const cascaded = applyMetricsKeys(withKey);
    dispatch({ type: "COMMIT_PROJECT", project: cascaded.project });
    syncArtboards(cascaded.project, cascaded.changed);
  };

  const handleEqualizeSidebearings = () => {
    if (targetNames.length === 0) return;
    let next = project;
    for (const name of targetNames) {
      const g = next.glyphs[name];
      if (!g) continue;
      const layer = getActiveGlyphLayer(next, g);
      const b = getContoursHorizontalBounds(layer.contours);
      if (!b) continue;
      const totalSb = Math.max(0, layer.advanceWidth - (b.maxX - b.minX));
      const targetLsb = Math.round(totalSb / 2);
      const dx = Math.round(targetLsb - b.minX);
      if (dx !== 0) {
        next = updateActiveGlyphLayer(next, name, (l) => ({
          ...l,
          contours: shiftContoursX(l.contours, dx)
        }));
      }
    }
    dispatch({
      type: "COMMIT_PROJECT",
      project: next,
      message: `Centered ${targetNames.length} glyph(s)`
    });
    syncArtboards(next, targetNames);
  };

  const handleCycleGridSnap = () => {
    const order = [1, 2, 5, 10];
    const nextStep = order[(order.indexOf(gridStep) + 1) % order.length];
    setGridStep(nextStep);
    if (targetNames.length > 0 && nextStep > 1) {
      applyLiveOpticalSpacing({
        base: baseSb,
        round: roundPct,
        diag: diagPct,
        del: delta,
        floor: minSb,
        bias: biasPct,
        step: nextStep
      });
    }
  };

  const handleResetDefaults = () => {
    setBaseSb(60);
    setRoundPct(68);
    setDiagPct(38);
    setDelta(0);
    setMinSb(10);
    setBiasPct(0);
    setGridStep(1);
  };

  const handleApplyKeysOnly = () => {
    const res = applyMetricsKeys(project);
    if (res.changed.length > 0) {
      dispatch({ type: "COMMIT_PROJECT", project: res.project });
      syncArtboards(res.project, res.changed);
    }
  };

  const handleAutoSpaceAll = () => {
    const res = autoSpaceProject(project);
    if (res.spaced.length > 0) {
      dispatch({ type: "COMMIT_PROJECT", project: res.project });
      syncArtboards(res.project, res.spaced);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        <MenuSelect
          value={scope}
          options={SCOPE_OPTIONS}
          onChange={(v) => setScope(v as SpacingScope)}
          className="ai-menu-select--char"
          width="100%"
        />

        {/* 2x3 Live Parametric Optical Rhythm Controls */}
        <div className="ai-char-grid">
          <StepperField
            icon={<IconBaseSb />}
            value={baseSb}
            min={0}
            max={300}
            step={5}
            title="Base Sidebearing — straight stems (UPM)"
            presets={BASE_PRESETS}
            onChange={(v) => {
              setBaseSb(v);
              applyLiveOpticalSpacing({ base: v, round: roundPct, diag: diagPct, del: delta, floor: minSb, bias: biasPct });
            }}
          />
          <StepperField
            icon={<IconRoundFactor />}
            value={roundPct}
            min={20}
            max={120}
            step={5}
            suffix="%"
            title="Round Optical Factor (O, C, G, o, e, c)"
            presets={ROUND_PRESETS}
            onChange={(v) => {
              setRoundPct(v);
              applyLiveOpticalSpacing({ base: baseSb, round: v, diag: diagPct, del: delta, floor: minSb, bias: biasPct });
            }}
          />
          <StepperField
            icon={<IconDiagFactor />}
            value={diagPct}
            min={0}
            max={120}
            step={5}
            suffix="%"
            title="Diagonal Optical Factor (A, V, W, Y, K, v, w)"
            presets={DIAG_PRESETS}
            onChange={(v) => {
              setDiagPct(v);
              applyLiveOpticalSpacing({ base: baseSb, round: roundPct, diag: v, del: delta, floor: minSb, bias: biasPct });
            }}
          />
          <StepperField
            icon={<IconDelta />}
            value={delta}
            min={-150}
            max={250}
            step={5}
            title="Tracking Delta — uniform +/- adjustment"
            presets={DELTA_PRESETS}
            onChange={(v) => {
              setDelta(v);
              applyLiveOpticalSpacing({ base: baseSb, round: roundPct, diag: diagPct, del: v, floor: minSb, bias: biasPct });
            }}
          />
          <StepperField
            icon={<IconMinFloor />}
            value={minSb}
            min={-50}
            max={150}
            step={5}
            title="Minimum Sidebearing Floor (UPM)"
            presets={MIN_SB_PRESETS}
            onChange={(v) => {
              setMinSb(v);
              applyLiveOpticalSpacing({ base: baseSb, round: roundPct, diag: diagPct, del: delta, floor: v, bias: biasPct });
            }}
          />
          <StepperField
            icon={<IconBias />}
            value={biasPct}
            min={-40}
            max={40}
            step={5}
            suffix="%"
            title="Left / Right Sidebearing Optical Bias"
            presets={BIAS_PRESETS}
            onChange={(v) => {
              setBiasPct(v);
              applyLiveOpticalSpacing({ base: baseSb, round: roundPct, diag: diagPct, del: delta, floor: minSb, bias: v });
            }}
          />
        </div>

        <div className="ai-char-divider" />

        {/* Matching 2x2 Native Illustrator Grid (Left Key / Right Key / Width Key / Advance W) */}
        <div className="ai-char-grid">
          <div className="ai-char-field" title="Left Sidebearing Metrics Key (=H, =O*0.95, =|n)">
            <span className="ai-char-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="4" y1="3.5" x2="4" y2="14.5" />
                <path d="M14 9 H7 M9.2 6.8 L7 9 L9.2 11.2" />
              </svg>
            </span>
            <div className="ai-char-combo">
              <input
                className="ai-char-input ai-mono"
                disabled={!activeGlyph}
                placeholder="=H"
                value={activeGlyph?.leftMetricsKey ?? ""}
                onChange={(e) => handleUpdateMetricKey("leftMetricsKey", e.target.value)}
              />
            </div>
          </div>

          <div className="ai-char-field" title="Right Sidebearing Metrics Key (=H, =O, =|n)">
            <span className="ai-char-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="14" y1="3.5" x2="14" y2="14.5" />
                <path d="M4 9 H11 M8.8 6.8 L11 9 L8.8 11.2" />
              </svg>
            </span>
            <div className="ai-char-combo">
              <input
                className="ai-char-input ai-mono"
                disabled={!activeGlyph}
                placeholder="=H"
                value={activeGlyph?.rightMetricsKey ?? ""}
                onChange={(e) => handleUpdateMetricKey("rightMetricsKey", e.target.value)}
              />
            </div>
          </div>

          <div className="ai-char-field" title="Advance Width Metrics Key (=H, =O, =n)">
            <span className="ai-char-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="3.2" y1="3.5" x2="3.2" y2="14.5" />
                <line x1="14.8" y1="3.5" x2="14.8" y2="14.5" />
                <line x1="6" y1="7.5" x2="12" y2="7.5" />
                <line x1="6" y1="10.5" x2="12" y2="10.5" />
              </svg>
            </span>
            <div className="ai-char-combo">
              <input
                className="ai-char-input ai-mono"
                disabled={!activeGlyph}
                placeholder="=H"
                value={activeGlyph?.widthMetricsKey ?? ""}
                onChange={(e) => handleUpdateMetricKey("widthMetricsKey", e.target.value)}
              />
            </div>
          </div>

          <StepperField
            icon={
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.2 4.5 L5.2 13.5 L9 6.5 L12.8 13.5 L14.8 4.5" />
              </svg>
            }
            value={activeMetrics.width}
            min={0}
            max={2000}
            step={10}
            title={activeGlyph ? `${activeGlyph.name} — Advance Width (UPM)` : "Advance Width (UPM)"}
            presets={[
              { label: "400", value: 400 },
              { label: "500", value: 500 },
              { label: "600", value: 600 },
              { label: "700", value: 700 },
              { label: "850", value: 850 }
            ]}
            onChange={(v) => {
              if (!activeGlyph) return;
              const clamped = Math.max(0, Math.round(v));
              const next = updateActiveGlyphLayer(project, activeGlyph.name, (l) => ({
                ...l,
                advanceWidth: clamped
              }));
              dispatch({ type: "COMMIT_PROJECT", project: next });
              syncArtboards(next, [activeGlyph.name]);
            }}
          />
        </div>
      </div>

      {/* Uniform 26px Engineering Footer (Reset, Snap Grid, Symmetrize, Apply Keys, Auto-Space) */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Reset Optical Parameters to Defaults"
          aria-label="Reset Defaults"
          onClick={handleResetDefaults}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.2 8 A4.8 4.8 0 1 0 4.6 4.6" />
            <path d="M3 2.5 V5.2 H5.7" />
          </svg>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${gridStep > 1 ? "is-active" : ""}`}
          title={`Metrics Snap Grid: ${gridStep} UPM (click to cycle 1 / 2 / 5 / 10)`}
          aria-label="Grid Snap"
          onClick={handleCycleGridSnap}
        >
          <span className="ai-mono" style={{ fontSize: 9.5, fontWeight: 600 }}>
            {gridStep}
          </span>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Center / Equalize Left & Right Sidebearings"
          aria-label="Equalize Sidebearings"
          disabled={targetNames.length === 0}
          onClick={handleEqualizeSidebearings}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <line x1="8" y1="2.5" x2="8" y2="13.5" strokeDasharray="2 2" />
            <rect x="4.2" y="5.5" width="7.6" height="5" rx="0.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Recalculate All Parametric Metrics Keys (=)"
          aria-label="Apply Metrics Keys"
          onClick={handleApplyKeysOnly}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <line x1="3.5" y1="6.2" x2="12.5" y2="6.2" />
            <line x1="3.5" y1="9.8" x2="12.5" y2="9.8" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Smart Optical Auto-Space All Drawn Glyphs"
          aria-label="Auto-Space All"
          onClick={handleAutoSpaceAll}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 7h10M4.5 4.5L2 7l2.5 2.5M9.5 4.5L12 7l-2.5 2.5" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
