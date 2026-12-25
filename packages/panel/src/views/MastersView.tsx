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

  const commitCoord = (tag: string, raw: string, min: number, max: number) => {
    const n = Number(raw);
    if (Number.isNaN(n)) return;
    const clamped = Math.max(min, Math.min(max, n));
    setLocation((prev) => ({ ...prev, [tag]: clamped }));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Masters List (Illustrator Layers-style) */}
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
                height: 26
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

      {/* Compact Native Properties Inspector (Axes + Vertical Metrics) */}
      <div className="ai-prop-section" style={{ borderTop: "1px solid var(--ai-border)", gap: 6 }}>
        {project.axes.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "5px 10px" }}>
            {project.axes.map((axis) => {
              const val = location[axis.tag] ?? axis.default;
              return (
                <label
                  key={axis.tag}
                  className="ai-metric-cell"
                  title={`${axis.name} (${axis.min}..${axis.max})`}
                >
                  <span style={{ minWidth: 38 }}>{axis.name}</span>
                  <input
                    type="number"
                    className="ai-metric-input ai-mono"
                    value={val}
                    min={axis.min}
                    max={axis.max}
                    step={axis.tag === "wght" ? 10 : 1}
                    onChange={(e) => commitCoord(axis.tag, e.target.value, axis.min, axis.max)}
                  />
                </label>
              );
            })}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "5px 10px" }}>
          <label className="ai-metric-cell" title="Cap Height (UPM)">
            <span style={{ minWidth: 38 }}>Cap</span>
            <input
              type="number"
              className="ai-metric-input ai-mono"
              value={project.metrics.capHeight}
              step={10}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (!Number.isNaN(n)) updateActiveMetrics({ capHeight: n });
              }}
            />
          </label>
          <label className="ai-metric-cell" title="x-Height (UPM)">
            <span style={{ minWidth: 38 }}>x-H</span>
            <input
              type="number"
              className="ai-metric-input ai-mono"
              value={project.metrics.xHeight}
              step={10}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (!Number.isNaN(n)) updateActiveMetrics({ xHeight: n });
              }}
            />
          </label>
          <label className="ai-metric-cell" title="Ascender (UPM)">
            <span style={{ minWidth: 38 }}>Asc</span>
            <input
              type="number"
              className="ai-metric-input ai-mono"
              value={project.metrics.ascender}
              step={10}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (!Number.isNaN(n)) updateActiveMetrics({ ascender: n });
              }}
            />
          </label>
          <label className="ai-metric-cell" title="Descender (UPM)">
            <span style={{ minWidth: 38 }}>Desc</span>
            <input
              type="number"
              className="ai-metric-input ai-mono"
              value={project.metrics.descender}
              step={10}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (!Number.isNaN(n)) updateActiveMetrics({ descender: n });
              }}
            />
          </label>
        </div>
      </div>

      {/* Native Borderless Footer (Compatibility + Flat Icons) */}
      <div className="ai-kern-footer">
        <span style={{ color: compatIssues.length === 0 ? "var(--ai-text-muted)" : "var(--ai-error)" }}>
          {compatIssues.length === 0 ? "Compatible" : `${compatIssues.length} issue(s)`}
        </span>
        <div className="ai-row" style={{ gap: 2 }}>
          {!project.axes.some((a) => a.tag === "slnt") && (
            <button
              className="ai-flat-icon-btn"
              style={{ width: 22, height: 20 }}
              title="Add Slant Axis"
              aria-label="Add Slant Axis"
              onClick={() => handleAddAxis("slnt")}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
                <path d="M5.5 13L10.5 3M6 3h5M5 13h5" />
              </svg>
            </button>
          )}
          <button
            className="ai-flat-icon-btn"
            style={{ width: 22, height: 20 }}
            title="Instantiate Static Font at Current Coordinates"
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
