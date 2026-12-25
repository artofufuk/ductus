import React, { useEffect, useMemo, useState } from "react";
import {
  checkCompatibility,
  instantiateProject,
  interpolateGlyph
} from "@ductus/font-engine";
import {
  isRunningInIllustrator,
  prepareDocumentInIllustrator,
  previewVariableGlyphInIllustrator
} from "../lib/cep";
import { getActiveGlyphLayer, useStudio } from "../state/project-store";
import { StepperField, type StepperPreset } from "../components/StepperField";

const WEIGHT_PRESETS: StepperPreset[] = [
  { label: "100 Thin", value: 100 },
  { label: "300 Light", value: 300 },
  { label: "400 Regular", value: 400 },
  { label: "500 Medium", value: 500 },
  { label: "600 SemiBold", value: 600 },
  { label: "700 Bold", value: 700 },
  { label: "900 Black", value: 900 }
];

const WIDTH_PRESETS: StepperPreset[] = [
  { label: "75% Condensed", value: 75 },
  { label: "85% Narrow", value: 85 },
  { label: "100% Normal", value: 100 },
  { label: "115% Wide", value: 115 },
  { label: "125% Extended", value: 125 }
];

const SLANT_PRESETS: StepperPreset[] = [
  { label: "0° Upright", value: 0 },
  { label: "-6° Subtle", value: -6 },
  { label: "-12° Italic", value: -12 }
];

function AxisIcon({ tag }: { tag: string }) {
  if (tag === "wght") {
    return (
      <svg width="16" height="14" viewBox="0 0 18 16" fill="currentColor">
        <text x="1" y="13" fontSize="13" fontWeight="800" fontFamily="serif">T</text>
        <text x="10" y="13" fontSize="9" fontWeight="400" fontFamily="serif">T</text>
      </svg>
    );
  }
  if (tag === "wdth") {
    return (
      <svg width="16" height="14" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
        <path d="M5 3h8M9 3v7" strokeLinecap="round" />
        <path d="M2 13h14M4 11l-2 2 2 2M14 11l2 2-2 2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (tag === "slnt" || tag === "ital") {
    return (
      <svg width="16" height="14" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
        <circle cx="9" cy="8" r="6" />
        <path d="M7.5 11.5L10.5 4.5M8 4.5h4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="16" height="14" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M4 3h10M9 3v10" strokeLinecap="round" />
    </svg>
  );
}

function MetricIcon({ kind }: { kind: "cap" | "x" | "asc" | "desc" }) {
  if (kind === "cap") {
    return (
      <svg width="16" height="14" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M3 2v12M1.5 4L3 2l1.5 2M1.5 12L3 14l1.5-2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M7.5 3.5h7M11 3.5v9" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "x") {
    return (
      <svg width="16" height="14" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M3 5v9M1.5 7L3 5l1.5 2M1.5 12L3 14l1.5-2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M8 6.5l5 6M13 6.5l-5 6" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "asc") {
    return (
      <svg width="16" height="14" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M2 3h14" strokeDasharray="2 2" />
        <path d="M9 13V4.5M6.5 7L9 4.5 11.5 7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg width="16" height="14" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
      <path d="M2 13h14" strokeDasharray="2 2" />
      <path d="M9 3v8.5M6.5 9L9 11.5 11.5 9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MastersView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [location, setLocation] = useState<Record<string, number>>(() => {
    const loc: Record<string, number> = {};
    for (const a of project.axes) loc[a.tag] = a.default;
    return loc;
  });

  const compatIssues = useMemo(() => {
    const all = [];
    for (const name of Object.keys(project.glyphs)) {
      all.push(...checkCompatibility(project, name));
    }
    return all;
  }, [project]);

  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeHasContours = activeGlyph
    ? getActiveGlyphLayer(project, activeGlyph).contours.length > 0
    : false;

  const interpolated = useMemo(() => {
    if (!selectedGlyphName || !activeHasContours) return null;
    return interpolateGlyph(project, selectedGlyphName, location);
  }, [project, selectedGlyphName, activeHasContours, location]);

  // Live vector preview directly on the Illustrator artboard (Ductus_Preview layer)
  useEffect(() => {
    if (!isRunningInIllustrator() || !selectedGlyphName) return;
    if (!interpolated || interpolated.contours.length === 0) return;
    const t = window.setTimeout(() => {
      previewVariableGlyphInIllustrator({
        glyphName: selectedGlyphName,
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        contours: interpolated.contours
      }).catch(() => {});
    }, 90);
    return () => window.clearTimeout(t);
  }, [interpolated, project.metrics.descender, project.metrics.unitsPerEm, selectedGlyphName]);

  // Clear temporary artboard preview when Masters drawer closes
  useEffect(() => {
    return () => {
      if (isRunningInIllustrator()) {
        previewVariableGlyphInIllustrator({
          glyphName: "",
          unitsPerEm: 1000,
          descender: -200,
          contours: []
        }).catch(() => {});
      }
    };
  }, []);

  const handleAddAxis = (tag: "wght" | "wdth" | "slnt") => {
    if (project.axes.some((a) => a.tag === tag)) return;
    const def =
      tag === "wght"
        ? { tag: "wght", name: "Weight", min: 100, default: 400, max: 900 }
        : tag === "wdth"
          ? { tag: "wdth", name: "Width", min: 75, default: 100, max: 125 }
          : { tag: "slnt", name: "Slant", min: -15, default: 0, max: 15 };
    const nextAxes = [...project.axes, def];
    const nextMasters = project.masters.map((m, idx) => ({
      ...m,
      location: {
        ...m.location,
        [tag]: m.location[tag] ?? (idx === 0 ? def.default : tag === "wght" ? 700 : def.max)
      }
    }));
    setLocation((prev) => ({ ...prev, [tag]: def.default }));
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, axes: nextAxes, masters: nextMasters }
    });
  };

  const handleSelectMaster = (masterId: string, layerName?: string) => {
    dispatch({ type: "SET_ACTIVE_MASTER", masterId });
    const picked = project.masters.find((m) => m.id === masterId);
    if (picked) {
      setLocation((prev) => ({ ...prev, ...picked.location }));
    }
    if (isRunningInIllustrator() && layerName) {
      prepareDocumentInIllustrator({
        familyName: project.familyName,
        layerName
      }).catch(() => {});
    }
  };

  const handleAddMaster = () => {
    const idx = project.masters.length + 1;
    const id = `master_${idx}`;
    const newLoc: Record<string, number> = {};
    for (const a of project.axes) {
      newLoc[a.tag] = location[a.tag] ?? a.max;
    }
    const nextMasters = [
      ...project.masters,
      {
        id,
        name: `Master ${idx}`,
        illustratorLayerName: `Master_${idx}`,
        location: newLoc,
        metrics: { ...project.metrics }
      }
    ];
    const nextGlyphs = { ...project.glyphs };
    for (const [gName, g] of Object.entries(nextGlyphs)) {
      nextGlyphs[gName] = {
        ...g,
        layers: {
          ...(g.layers ?? {}),
          [id]: {
            advanceWidth: g.advanceWidth,
            contours: g.contours,
            anchors: g.anchors,
            components: g.components
          }
        }
      };
    }
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, masters: nextMasters, glyphs: nextGlyphs }
    });
  };

  const handleFreezeInstance = () => {
    const label = Object.entries(location)
      .map(([k, v]) => `${k}${Math.round(v)}`)
      .join("_");
    const staticProj = instantiateProject(project, location, label);
    dispatch({ type: "COMMIT_PROJECT", project: staticProj });
  };

  const updateActiveMetrics = (patch: Partial<typeof project.metrics>) => {
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        metrics: { ...project.metrics, ...patch }
      }
    });
  };

  const presetsFor = (tag: string): StepperPreset[] | undefined => {
    if (tag === "wght") return WEIGHT_PRESETS;
    if (tag === "wdth") return WIDTH_PRESETS;
    if (tag === "slnt") return SLANT_PRESETS;
    return undefined;
  };

  const suffixFor = (tag: string): string => {
    if (tag === "wdth") return "%";
    if (tag === "slnt") return "°";
    return "";
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Variable Axes: Native Illustrator Character-panel 2-column stepper grid (no sliders) */}
      <div className="ai-prop-section">
        <div className="ai-prop-title">
          <span>Axes</span>
          <div className="ai-row" style={{ gap: 4 }}>
            {!project.axes.some((a) => a.tag === "wght") && (
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS"
                onClick={() => handleAddAxis("wght")}
              >
                <span className="spectrum-ActionButton-label">+ Weight</span>
              </button>
            )}
            {project.axes.length > 0 && !project.axes.some((a) => a.tag === "slnt") && (
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS"
                onClick={() => handleAddAxis("slnt")}
              >
                <span className="spectrum-ActionButton-label">+ Slant</span>
              </button>
            )}
            {project.axes.length > 0 && (
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS"
                onClick={handleFreezeInstance}
              >
                <span className="spectrum-ActionButton-label">Instantiate</span>
              </button>
            )}
          </div>
        </div>

        {project.axes.length > 0 && (
          <div className="ai-char-grid">
            {project.axes.map((axis) => (
              <StepperField
                key={axis.tag}
                icon={<AxisIcon tag={axis.tag} />}
                title={`${axis.name} (${axis.tag}) [${axis.min}..${axis.max}]`}
                value={location[axis.tag] ?? axis.default}
                min={axis.min}
                max={axis.max}
                step={axis.tag === "wght" ? 10 : 1}
                suffix={suffixFor(axis.tag)}
                presets={presetsFor(axis.tag)}
                onChange={(next) =>
                  setLocation((prev) => ({ ...prev, [axis.tag]: next }))
                }
              />
            ))}
          </div>
        )}
      </div>

      {/* Master Metrics: Native Illustrator 2-column stepper grid */}
      <div className="ai-prop-section">
        <div className="ai-prop-title">
          <span>Metrics</span>
        </div>
        <div className="ai-char-grid">
          <StepperField
            icon={<MetricIcon kind="cap" />}
            title="Cap Height (UPM)"
            value={project.metrics.capHeight}
            min={0}
            max={2000}
            step={10}
            onChange={(v) => updateActiveMetrics({ capHeight: v })}
          />
          <StepperField
            icon={<MetricIcon kind="x" />}
            title="x-Height (UPM)"
            value={project.metrics.xHeight}
            min={0}
            max={2000}
            step={10}
            onChange={(v) => updateActiveMetrics({ xHeight: v })}
          />
          <StepperField
            icon={<MetricIcon kind="asc" />}
            title="Ascender (UPM)"
            value={project.metrics.ascender}
            min={0}
            max={2000}
            step={10}
            onChange={(v) => updateActiveMetrics({ ascender: v })}
          />
          <StepperField
            icon={<MetricIcon kind="desc" />}
            title="Descender (UPM)"
            value={project.metrics.descender}
            min={-1000}
            max={0}
            step={10}
            onChange={(v) => updateActiveMetrics({ descender: v })}
          />
        </div>
      </div>

      {/* Masters List */}
      <div className="ai-prop-section" style={{ flex: 1, overflowY: "auto" }}>
        <div className="ai-prop-title">
          <span>Masters</span>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            onClick={handleAddMaster}
          >
            <span className="spectrum-ActionButton-label">+ Add</span>
          </button>
        </div>

        <div className="ai-master-list">
          {project.masters.map((m) => {
            const isActive = m.id === project.activeMasterId;
            const locSummary = Object.entries(m.location)
              .map(([k, v]) => `${k} ${v}`)
              .join(" · ");
            return (
              <button
                key={m.id}
                type="button"
                className={`ai-master-row ${isActive ? "is-active" : ""}`}
                onClick={() => handleSelectMaster(m.id, m.illustratorLayerName)}
                title={m.illustratorLayerName ? `Layer: ${m.illustratorLayerName}` : m.name}
              >
                <span className="ai-master-name">{m.name}</span>
                <span className="ai-master-meta">{locSummary || "Default"}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Quiet Compatibility Footer */}
      <div className="ai-prop-section" style={{ borderBottom: "none", padding: "7px 10px" }}>
        <div className="ai-prop-title" style={{ fontWeight: 500 }}>
          <span style={{ color: "var(--ai-text-muted)", fontSize: 10.5 }}>Compatibility</span>
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 400,
              color: compatIssues.length === 0 ? "var(--ai-text-muted)" : "var(--ai-error)"
            }}
          >
            {compatIssues.length === 0 ? "All compatible" : `${compatIssues.length} issue(s)`}
          </span>
        </div>
        {compatIssues.slice(0, 5).map((d, i) => (
          <div key={i} style={{ fontSize: 10, color: "var(--ai-error)", lineHeight: 1.35 }}>
            <strong>{d.glyphName}</strong> {d.message}
          </div>
        ))}
      </div>
    </div>
  );
}
