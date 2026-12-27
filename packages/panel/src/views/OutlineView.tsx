import { offsetContourAnisotropic } from "../lib/offset-contour";
import { WEIGHT_PRESETS, SCALE_PRESETS, SLANT_PRESETS, ROTATE_PRESETS, SHIFT_PRESETS, WIDTH_PRESETS, HEIGHT_PRESETS, MARK_PRESETS } from "./outline/presets";
import { OutlineActions } from "./outline/OutlineActions";
import React, { useMemo, useRef, useState } from "react";
import type { FontProject, GlyphContour } from "@ductus/shared";
import { FieldIcon } from "../components/Icons";
import { isRunningInIllustrator, runPathCommandInIllustrator, type PathCommand } from "../lib/cep";
import { changedOutlines, writeOutlinesBack } from "../lib/write-back";
import {
  contoursBounds,
  correctDirection,
  measureStems,
  roundContours,
  transformContours,
  type StemWidths
} from "@ductus/font-engine";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";
import { ComponentParts } from "../components/ComponentParts";
import { GradientKind } from "../components/GradientKind";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { StepperField } from "../components/StepperField";

type OutlineScope = "selected" | "all";

const SCOPE_OPTIONS: MenuOption[] = [
  { value: "selected", label: "Selected Glyph" },
  { value: "all", label: "All Drawn Glyphs" }
];

const measured = new WeakMap<GlyphContour[], StemWidths>();

/** So many letters say how thick the strokes of a font usually are. */
const STEM_SAMPLE = 400;

function measureOnce(contours: GlyphContour[]): StemWidths {
  let stems = measured.get(contours);
  if (!stems) measured.set(contours, (stems = measureStems(contours)));
  return stems;
}

function median(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  return known.length > 0 ? known[Math.floor(known.length / 2)] : null;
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
    writeOutlinesBack(next, targetNames);
    dispatch({ type: "COMMIT_PROJECT", project: next });
  };

  const commitParts = (next: FontProject, message: string) => {
    // The transform fields begin at the outline that they were first used on
    resetInputs();
    dispatch({ type: "COMMIT_PROJECT", project: next, message });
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
    writeOutlinesBack(next, targetNames);
    dispatch({
      type: "COMMIT_PROJECT",
      project: next,
      message: `${label} (${targetNames.length})`
    });
  };

  /** Runs a command of Illustrator's on the artboards; the next sync brings the result. */
  const runPathCommand = async (label: string, command: PathCommand) => {
    resetInputs();
    try {
      const { changed } = await runPathCommandInIllustrator({
        command,
        glyphs: targetNames.flatMap((name) => {
          const glyph = project.glyphs[name];
          return glyph ? [{ glyphName: name, contours: getActiveGlyphLayer(project, glyph).contours }] : [];
        }),
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender
      });
      dispatch({ type: "SET_STATUS", message: changed > 0 ? `${label} (${changed})` : `${label}: nothing to do` });
    } catch (err) {
      dispatch({ type: "SET_STATUS", message: err instanceof Error ? err.message : String(err) });
    }
  };
  const canRunPathCommands = isRunningInIllustrator() && targetNames.length > 0;

  // Strokes of this glyph beside those usual in the font
  const stems = useMemo(() => {
    const own = activeLayer ? measureOnce(activeLayer.contours) : { vertical: null, horizontal: null };
    // Of a large font a part of the letters, evenly spread, says the same
    const glyphs = Object.values(project.glyphs);
    const step = Math.max(1, Math.floor(glyphs.length / STEM_SAMPLE));
    const all = glyphs.filter((_, i) => i % step === 0).map((g) => measureOnce(getActiveGlyphLayer(project, g).contours));
    return {
      own,
      font: { vertical: median(all.map((s) => s.vertical)), horizontal: median(all.map((s) => s.horizontal)) }
    };
  }, [project, activeLayer]);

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
            icon={<FieldIcon name="stemsVertical" />}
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
            icon={<FieldIcon name="stemsHorizontal" />}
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
            icon={<FieldIcon name="scaleHorizontal" />}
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
            icon={<FieldIcon name="scaleVertical" />}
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
            icon={<FieldIcon name="shear" />}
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
            icon={<FieldIcon name="rotate" />}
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
            icon={<FieldIcon name="shiftHorizontal" />}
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
            icon={<FieldIcon name="shiftVertical" />}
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
            icon={<FieldIcon name="boxWidth" />}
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
            icon={<FieldIcon name="boxHeight" />}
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
            icon={<FieldIcon name="markHorizontal" />}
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
              writeOutlinesBack(next, changedOutlines(project, next));
              dispatch({ type: "COMMIT_PROJECT", project: next });
            }}
          />
          <StepperField
            icon={<FieldIcon name="markVertical" />}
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
              writeOutlinesBack(next, changedOutlines(project, next));
              dispatch({ type: "COMMIT_PROJECT", project: next });
            }}
          />
        </div>

        <div className="ai-char-divider" />

        {/* Measured strokes, as in the Dimensions palette of a font editor */}
        <div className="ai-measure">
          <span />
          <span>{activeGlyph?.name ?? "Glyph"}</span>
          <span title="Median of all drawn glyphs">Font</span>
          <span title="Width of upright strokes (UPM)">Vertical stem</span>
          <b className="ai-mono">{stems.own.vertical ?? "–"}</b>
          <span className="ai-mono">{stems.font.vertical ?? "–"}</span>
          <span title="Height of bars (UPM)">Horizontal stem</span>
          <b className="ai-mono">{stems.own.horizontal ?? "–"}</b>
          <span className="ai-mono">{stems.font.horizontal ?? "–"}</span>
          <span title="Contours and nodes of this glyph">Contours / Nodes</span>
          <b className="ai-mono">{stats.contours}</b>
          <b className="ai-mono">{stats.nodes}</b>
        </div>
        <GradientKind project={project} glyphName={selectedGlyphName ?? ""} onChange={commitParts} />
      </div>

      <ComponentParts canAdd project={project} glyphName={selectedGlyphName ?? ""} onChange={commitParts} />

      {/* Uniform 26px Native Footer (Align L/C/R/Base, Winding, Extrema, Round Grid, Reverse, Flip H/V) */}
      <OutlineActions
        adv={adv}
        applyOp={applyOp}
        canRunPathCommands={canRunPathCommands}
        cap={cap}
        runPathCommand={runPathCommand}
        targetNames={targetNames}
      />
    </div>
  );
}
