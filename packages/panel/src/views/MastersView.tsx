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
  { label: "75%", value: 75 },
  { label: "85%", value: 85 },
  { label: "100%", value: 100 },
  { label: "115%", value: 115 },
  { label: "125%", value: 125 }
];

const SLANT_PRESETS: StepperPreset[] = [
  { label: "0°", value: 0 },
  { label: "-6°", value: -6 },
  { label: "-12°", value: -12 }
];

const UPM_PRESETS: StepperPreset[] = [
  { label: "1000", value: 1000 },
  { label: "1024", value: 1024 },
  { label: "2048", value: 2048 }
];

/* Exact Illustrator Character-panel style minimal monochrome icons */
function IconWeight() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="currentColor">
      <text x="0.5" y="13.5" fontSize="10" fontWeight="600" fontFamily="Georgia, serif">T</text>
      <text x="7.5" y="13.5" fontSize="14.5" fontWeight="700" fontFamily="Georgia, serif">T</text>
    </svg>
  );
}

function IconWidth() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <text x="5.2" y="10.2" fontSize="11" fontWeight="700" fontFamily="Georgia, serif" fill="currentColor" stroke="none">T</text>
      <path d="M2.5 13.2h13M4.5 11.4l-2 1.8 2 1.8M13.5 11.4l2 1.8-2 1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconSlant() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
      <path d="M9 2.2a5.8 5.8 0 1 1-4.6 2.3" strokeLinecap="round" />
      <path d="M9 0.8l2 1.6-2 1.6" strokeLinecap="round" strokeLinejoin="round" />
      <text x="6.1" y="11.3" fontSize="9.5" fontWeight="700" fontFamily="Georgia, serif" fill="currentColor" stroke="none">T</text>
    </svg>
  );
}

function IconUpm() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
      <path d="M3 2.5v11M1.5 4.2L3 2.5l1.5 1.7M1.5 11.8L3 13.5l1.5-1.7" strokeLinecap="round" strokeLinejoin="round" />
      <text x="7.5" y="7.5" fontSize="7.5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">A</text>
      <path d="M7 8.5h8" strokeWidth="1" />
      <text x="7.5" y="14.5" fontSize="7.5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">A</text>
    </svg>
  );
}

function IconCapHeight() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M3.2 2.2v11.6M1.6 4L3.2 2.2 4.8 4M1.6 12L3.2 13.8 4.8 12" strokeLinecap="round" strokeLinejoin="round" />
      <text x="7.5" y="13" fontSize="13.5" fontWeight="700" fontFamily="Georgia, serif" fill="currentColor" stroke="none">T</text>
    </svg>
  );
}

function IconXHeight() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
      <text x="1.5" y="12.5" fontSize="10.5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">A</text>
      <text x="10.5" y="8" fontSize="7.5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">a</text>
      <path d="M12.5 9.5v4.5M10.8 11.2l1.7-1.7 1.7 1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M1.5 14h7" strokeWidth="1.1" />
    </svg>
  );
}

function IconAscender() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
      <path d="M2 2.5h14" strokeDasharray="2 1.8" />
      <path d="M9 13.5V4.8M6.6 7.2L9 4.8l2.4 2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconDescender() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
      <path d="M2 13.5h14" strokeDasharray="2 1.8" />
      <path d="M9 2.5v8.7M6.6 8.8L9 11.2l2.4-2.4" strokeLinecap="round" strokeLinejoin="round" />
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

  const ensureAndSetAxis = (tag: "wght" | "wdth" | "slnt", nextVal: number) => {
    setLocation((prev) => ({ ...prev, [tag]: nextVal }));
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

  const wghtVal = location.wght ?? project.axes.find((a) => a.tag === "wght")?.default ?? 400;
  const wdthVal = location.wdth ?? project.axes.find((a) => a.tag === "wdth")?.default ?? 100;
  const slntVal = location.slnt ?? project.axes.find((a) => a.tag === "slnt")?.default ?? 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Block 1: Illustrator Character-panel 2×2 Variable Axes */}
      <div style={{ padding: "8px 8px 8px 8px", borderBottom: "1px solid var(--ai-border)" }}>
        <div className="ai-char-grid">
          <StepperField
            icon={<IconWeight />}
            title="Weight (wght)"
            value={wghtVal}
            min={100}
            max={900}
            step={10}
            presets={WEIGHT_PRESETS}
            onChange={(v) => ensureAndSetAxis("wght", v)}
          />
          <StepperField
            icon={<IconWidth />}
            title="Width (wdth)"
            value={wdthVal}
            min={75}
            max={125}
            step={1}
            suffix="%"
            presets={WIDTH_PRESETS}
            onChange={(v) => ensureAndSetAxis("wdth", v)}
          />
          <StepperField
            icon={<IconSlant />}
            title="Slant (slnt)"
            value={slntVal}
            min={-15}
            max={15}
            step={1}
            suffix="°"
            presets={SLANT_PRESETS}
            onChange={(v) => ensureAndSetAxis("slnt", v)}
          />
          <StepperField
            icon={<IconUpm />}
            title="Units Per Em"
            value={project.metrics.unitsPerEm}
            min={256}
            max={4096}
            step={100}
            presets={UPM_PRESETS}
            onChange={(v) => updateActiveMetrics({ unitsPerEm: v })}
          />
        </div>
      </div>

      {/* Block 2: Illustrator Character-panel 2×2 Vertical Metrics */}
      <div style={{ padding: "8px 8px 8px 8px", borderBottom: "1px solid var(--ai-border)" }}>
        <div className="ai-char-grid">
          <StepperField
            icon={<IconCapHeight />}
            title="Cap Height"
            value={project.metrics.capHeight}
            min={0}
            max={2000}
            step={10}
            onChange={(v) => updateActiveMetrics({ capHeight: v })}
          />
          <StepperField
            icon={<IconXHeight />}
            title="x-Height"
            value={project.metrics.xHeight}
            min={0}
            max={2000}
            step={10}
            onChange={(v) => updateActiveMetrics({ xHeight: v })}
          />
          <StepperField
            icon={<IconAscender />}
            title="Ascender"
            value={project.metrics.ascender}
            min={0}
            max={2000}
            step={10}
            onChange={(v) => updateActiveMetrics({ ascender: v })}
          />
          <StepperField
            icon={<IconDescender />}
            title="Descender"
            value={project.metrics.descender}
            min={-1000}
            max={0}
            step={10}
            onChange={(v) => updateActiveMetrics({ descender: v })}
          />
        </div>
      </div>

      {/* Block 3: Compact Masters List */}
      <div style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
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
              style={{
                width: "100%",
                borderRadius: 0,
                borderBottom: "1px solid var(--ai-border)",
                padding: "0 10px",
                height: 24
              }}
              onClick={() => handleSelectMaster(m.id, m.illustratorLayerName)}
              title={m.illustratorLayerName ? `Layer: ${m.illustratorLayerName}` : m.name}
            >
              <span className="ai-master-name">{m.name}</span>
              <span className="ai-master-meta">{locSummary || "Default"}</span>
            </button>
          );
        })}
      </div>

      {/* Borderless Native Footer (Compatibility + Flat Icons) */}
      <div className="ai-kern-footer">
        <span style={{ color: compatIssues.length === 0 ? "var(--ai-text-muted)" : "var(--ai-error)" }}>
          {compatIssues.length === 0 ? "Compatible" : `${compatIssues.length} issue(s)`}
        </span>
        <div className="ai-row" style={{ gap: 2 }}>
          <button
            className="ai-flat-icon-btn"
            style={{ width: 22, height: 20 }}
            title="Instantiate Static Font"
            aria-label="Instantiate"
            onClick={handleFreezeInstance}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="10" height="10" rx="1" />
              <path d="M6 8l1.5 1.5L10.5 6.5" />
            </svg>
          </button>
          <button
            className="ai-flat-icon-btn"
            style={{ width: 22, height: 20 }}
            title="Add Master"
            aria-label="Add Master"
            onClick={handleAddMaster}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <line x1="8" y1="3" x2="8" y2="13" />
              <line x1="3" y1="8" x2="13" y2="8" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
