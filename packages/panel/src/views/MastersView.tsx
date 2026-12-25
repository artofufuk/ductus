import React, { useEffect, useMemo, useState } from "react";
import {
  autoKernProject,
  autoSpaceProject,
  buildAllComposites,
  instantiateProject,
  interpolateGlyph
} from "@ductus/font-engine";
import {
  isRunningInIllustrator,
  prepareDocumentInIllustrator,
  previewVariableGlyphInIllustrator,
  syncGuidesInIllustrator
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

const CAP_PRESETS: StepperPreset[] = [
  { label: "680", value: 680 },
  { label: "700", value: 700 },
  { label: "720", value: 720 },
  { label: "750", value: 750 }
];

const XH_PRESETS: StepperPreset[] = [
  { label: "480", value: 480 },
  { label: "500", value: 500 },
  { label: "520", value: 520 },
  { label: "540", value: 540 }
];

const ASC_PRESETS: StepperPreset[] = [
  { label: "750", value: 750 },
  { label: "800", value: 800 },
  { label: "850", value: 850 }
];

const DESC_PRESETS: StepperPreset[] = [
  { label: "-150", value: -150 },
  { label: "-200", value: -200 },
  { label: "-250", value: -250 }
];

function IconWeight() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="currentColor">
      <text x="0.5" y="13.5" fontSize="10.5" fontWeight="600" fontFamily="Georgia, serif">T</text>
      <text x="7.2" y="13.5" fontSize="15.5" fontWeight="700" fontFamily="Georgia, serif">T</text>
    </svg>
  );
}

function IconUpm() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M3 2v12M1.5 3.8L3 2l1.5 1.8M1.5 12.2L3 14l1.5-1.8" strokeLinecap="round" strokeLinejoin="round" />
      <text x="7.8" y="7.2" fontSize="8" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">A</text>
      <path d="M7.2 8.4h8.5" strokeWidth="1.1" />
      <text x="7.8" y="14.6" fontSize="8" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">A</text>
    </svg>
  );
}

function IconCapHeight() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M3 2v12M1.5 3.8L3 2l1.5 1.8M1.5 12.2L3 14l1.5-1.8" strokeLinecap="round" strokeLinejoin="round" />
      <text x="7.2" y="13.5" fontSize="15" fontWeight="700" fontFamily="Georgia, serif" fill="currentColor" stroke="none">T</text>
    </svg>
  );
}

function IconWidth() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <text x="5" y="10.8" fontSize="12" fontWeight="700" fontFamily="Georgia, serif" fill="currentColor" stroke="none">T</text>
      <path d="M2 13.5h14M4 11.7l-2 1.8 2 1.8M14 11.7l2 1.8-2 1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconXHeight() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.2">
      <text x="1.5" y="12.6" fontSize="11.5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">A</text>
      <text x="10.5" y="8" fontSize="8" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">a</text>
      <path d="M12.6 9.5v4.8M10.9 11.2l1.7-1.7 1.7 1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M1.2 14.2h7.6" strokeWidth="1.15" />
    </svg>
  );
}

function IconSlant() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M9 2a6 6 0 1 1-4.8 2.4" strokeLinecap="round" />
      <path d="M9 0.7l2.1 1.6L9 3.9" strokeLinecap="round" strokeLinejoin="round" />
      <text x="5.9" y="11.6" fontSize="10" fontWeight="700" fontFamily="Georgia, serif" fill="currentColor" stroke="none">T</text>
    </svg>
  );
}

function IconAscender() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M2 2.5h14" strokeDasharray="2 1.8" />
      <path d="M9 13.8V4.6M6.5 7.1L9 4.6l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconDescender() {
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M2 13.5h14" strokeDasharray="2 1.8" />
      <path d="M9 2.2v9.2M6.5 8.9L9 11.4l2.5-2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MastersView() {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [livePreview, setLivePreview] = useState(true);
  const [location, setLocation] = useState<Record<string, number>>(() => {
    const loc: Record<string, number> = {};
    for (const a of project.axes) loc[a.tag] = a.default;
    return loc;
  });

  const activeGlyph = selectedGlyphName ? project.glyphs[selectedGlyphName] : undefined;
  const activeHasContours = activeGlyph
    ? getActiveGlyphLayer(project, activeGlyph).contours.length > 0
    : false;

  const interpolated = useMemo(() => {
    if (!selectedGlyphName || !activeHasContours || !livePreview) return null;
    return interpolateGlyph(project, selectedGlyphName, location);
  }, [project, selectedGlyphName, activeHasContours, livePreview, location]);

  // Live vector preview directly on the Illustrator artboard (Ductus_Preview layer)
  useEffect(() => {
    if (!isRunningInIllustrator() || !selectedGlyphName) return;
    if (!livePreview || !interpolated || interpolated.contours.length === 0) {
      previewVariableGlyphInIllustrator({
        glyphName: "",
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        contours: []
      }).catch(() => {});
      return;
    }
    const t = window.setTimeout(() => {
      previewVariableGlyphInIllustrator({
        glyphName: selectedGlyphName,
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        contours: interpolated.contours
      }).catch(() => {});
    }, 90);
    return () => window.clearTimeout(t);
  }, [interpolated, livePreview, project.metrics.descender, project.metrics.unitsPerEm, selectedGlyphName]);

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

  const handleSelectMaster = (masterId: string) => {
    if (masterId === "__add__") {
      handleAddMaster();
      return;
    }
    dispatch({ type: "SET_ACTIVE_MASTER", masterId });
    const picked = project.masters.find((m) => m.id === masterId);
    if (picked) {
      setLocation((prev) => ({ ...prev, ...picked.location }));
      if (isRunningInIllustrator() && picked.illustratorLayerName) {
        prepareDocumentInIllustrator({
          familyName: project.familyName,
          layerName: picked.illustratorLayerName
        }).catch(() => {});
      }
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
      project: { ...project, activeMasterId: id, masters: nextMasters, glyphs: nextGlyphs }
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
    <div className="ai-char-panel">
      {/* Top 2 Character-panel Comboboxes: Family & Active Master */}
      <div className="ai-char-select-wrap" title="Font Family Name">
        <input
          type="text"
          className="ai-char-select-input"
          style={{ cursor: "text" }}
          value={project.familyName}
          onChange={(e) =>
            dispatch({
              type: "COMMIT_PROJECT",
              project: { ...project, familyName: e.target.value }
            })
          }
        />
      </div>

      <div className="ai-char-select-wrap" title="Active Master">
        <select
          className="ai-char-select-input"
          value={project.activeMasterId}
          onChange={(e) => handleSelectMaster(e.target.value)}
        >
          {project.masters.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          <option value="__add__">+ New Master…</option>
        </select>
        <span className="ai-char-select-chevron" aria-hidden="true">
          <svg width="8" height="5" viewBox="0 0 8 5" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
            <path d="M1 1l3 3 3-3" />
          </svg>
        </span>
      </div>

      {/* Block 1: 2×2 Variable Axes */}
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
          icon={<IconUpm />}
          title="Units Per Em"
          value={project.metrics.unitsPerEm}
          min={256}
          max={4096}
          step={100}
          presets={UPM_PRESETS}
          onChange={(v) => updateActiveMetrics({ unitsPerEm: v })}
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
      </div>

      <div className="ai-char-divider" />

      {/* Block 2: 2×2 Vertical Metrics */}
      <div className="ai-char-grid">
        <StepperField
          icon={<IconCapHeight />}
          title="Cap Height"
          value={project.metrics.capHeight}
          min={0}
          max={2000}
          step={10}
          presets={CAP_PRESETS}
          onChange={(v) => updateActiveMetrics({ capHeight: v })}
        />
        <StepperField
          icon={<IconXHeight />}
          title="x-Height"
          value={project.metrics.xHeight}
          min={0}
          max={2000}
          step={10}
          presets={XH_PRESETS}
          onChange={(v) => updateActiveMetrics({ xHeight: v })}
        />
        <StepperField
          icon={<IconAscender />}
          title="Ascender"
          value={project.metrics.ascender}
          min={0}
          max={2000}
          step={10}
          presets={ASC_PRESETS}
          onChange={(v) => updateActiveMetrics({ ascender: v })}
        />
        <StepperField
          icon={<IconDescender />}
          title="Descender"
          value={project.metrics.descender}
          min={-1000}
          max={0}
          step={10}
          presets={DESC_PRESETS}
          onChange={(v) => updateActiveMetrics({ descender: v })}
        />
      </div>

      <div className="ai-char-divider" />

      {/* Block 3: Character-panel style quick weight/style toggles */}
      <div className="ai-char-actions-row">
        <button
          type="button"
          className={`ai-char-tile-btn ${wghtVal >= 650 ? "is-active" : ""}`}
          title="Toggle Bold (700 / 400)"
          onClick={() => ensureAndSetAxis("wght", wghtVal >= 650 ? 400 : 700)}
        >
          <span style={{ fontFamily: "Georgia, serif", fontWeight: 700, fontSize: 12 }}>B</span>
        </button>
        <button
          type="button"
          className={`ai-char-tile-btn ${slntVal <= -6 ? "is-active" : ""}`}
          title="Toggle Italic Slant (-12° / 0°)"
          onClick={() => ensureAndSetAxis("slnt", slntVal <= -6 ? 0 : -12)}
        >
          <span style={{ fontFamily: "Georgia, serif", fontStyle: "italic", fontSize: 12 }}>I</span>
        </button>
        <button
          type="button"
          className={`ai-char-tile-btn ${wdthVal <= 90 ? "is-active" : ""}`}
          title="Toggle Condensed (85% / 100%)"
          onClick={() => ensureAndSetAxis("wdth", wdthVal <= 90 ? 100 : 85)}
        >
          <span style={{ fontSize: 10.5, letterSpacing: "-0.06em" }}>TT</span>
        </button>
        <button
          type="button"
          className={`ai-char-tile-btn ${livePreview ? "is-active" : ""}`}
          title="Live Variable Preview on Artboard"
          onClick={() => setLivePreview((v) => !v)}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25">
            <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z" />
            <circle cx="8" cy="8" r="2" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Sync Metric Guides to Artboards"
          onClick={() => {
            if (isRunningInIllustrator()) {
              syncGuidesInIllustrator(project.metrics).catch(() => {});
            }
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
            <line x1="2" y1="4" x2="14" y2="4" strokeDasharray="2 1.5" />
            <line x1="2" y1="8" x2="14" y2="8" />
            <line x1="2" y1="12" x2="14" y2="12" strokeDasharray="2 1.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Add New Master"
          onClick={handleAddMaster}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
            <line x1="8" y1="3" x2="8" y2="13" />
            <line x1="3" y1="8" x2="13" y2="8" />
          </svg>
        </button>
      </div>

      {/* Block 4: Second row of compact native font engineering tools */}
      <div className="ai-char-actions-row">
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Optical Auto-Space All Drawn Glyphs"
          onClick={() => {
            const res = autoSpaceProject(project);
            if (res.spaced.length > 0) {
              dispatch({ type: "COMMIT_PROJECT", project: res.project });
            }
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
            <line x1="2.5" y1="3" x2="2.5" y2="13" />
            <line x1="13.5" y1="3" x2="13.5" y2="13" />
            <path d="M5 8h6M6.6 6.4L5 8l1.6 1.6M9.4 6.4L11 8l-1.6 1.6" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Optical Auto-Kern Drawn Pairs"
          onClick={() => {
            const res = autoKernProject(project);
            if (res.pairsAdded > 0) {
              dispatch({ type: "COMMIT_PROJECT", project: res.project });
            }
          }}
        >
          <span style={{ fontSize: 10.5, letterSpacing: "-0.04em", fontWeight: 600 }}>AV</span>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Build Accented Composite Glyphs (Á, Ö, Ş, Ğ…)"
          onClick={() => {
            const res = buildAllComposites(project);
            if (res.built.length > 0) {
              dispatch({ type: "COMMIT_PROJECT", project: res.project });
            }
          }}
        >
          <span style={{ fontFamily: "Georgia, serif", fontSize: 12 }}>Á</span>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Instantiate Static Font at Current Coordinates"
          onClick={handleFreezeInstance}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="10" height="10" rx="1.5" />
            <path d="M5.8 8.2L7.4 9.8L10.4 6.4" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Reset Coordinates to Master Defaults"
          onClick={() => {
            const loc: Record<string, number> = {};
            for (const a of project.axes) loc[a.tag] = a.default;
            setLocation(loc);
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 8a4.5 4.5 0 1 1 1.3 3.2" />
            <path d="M3.5 4.5V8H7" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Reset Vertical Metrics to Standard (720 / 520 / 800 / -200)"
          onClick={() =>
            updateActiveMetrics({
              unitsPerEm: 1000,
              capHeight: 720,
              xHeight: 520,
              ascender: 800,
              descender: -200
            })
          }
        >
          <span style={{ fontSize: 10, fontWeight: 600 }}>1K</span>
        </button>
      </div>
    </div>
  );
}
