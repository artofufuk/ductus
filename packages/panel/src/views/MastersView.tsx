import React, { useMemo, useState } from "react";
import {
  checkCompatibility,
  instantiateProject,
  interpolateGlyph
} from "@ductus/font-engine";
import { isRunningInIllustrator, prepareDocumentInIllustrator } from "../lib/cep";
import { getActiveGlyphLayer, useStudio } from "../state/project-store";
import { contoursToSvgPath } from "../lib/svg-path";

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

  const handleAddWeightAxis = () => {
    if (project.axes.some((a) => a.tag === "wght")) return;
    const nextAxes = [
      ...project.axes,
      { tag: "wght", name: "Weight", min: 100, default: 400, max: 900 }
    ];
    const nextMasters = project.masters.map((m, idx) => ({
      ...m,
      location: { ...m.location, wght: m.location.wght ?? (idx === 0 ? 400 : 700) }
    }));
    setLocation((prev) => ({ ...prev, wght: 400 }));
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, axes: nextAxes, masters: nextMasters }
    });
  };

  const handleSelectMaster = (masterId: string, layerName?: string) => {
    dispatch({ type: "SET_ACTIVE_MASTER", masterId });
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
    dispatch({
      type: "COMMIT_PROJECT",
      project: staticProj
    });
  };

  const interpPath = interpolated
    ? contoursToSvgPath(interpolated.contours, project.metrics.ascender)
    : "";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Variable Axes */}
      <div className="ai-prop-section">
        <div className="ai-prop-title">
          <span>Variable Axes</span>
          {project.axes.length === 0 ? (
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              onClick={handleAddWeightAxis}
            >
              <span className="spectrum-ActionButton-label">+ Weight</span>
            </button>
          ) : (
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              onClick={handleFreezeInstance}
            >
              <span className="spectrum-ActionButton-label">Instantiate</span>
            </button>
          )}
        </div>

        {project.axes.length === 0 ? (
          <div style={{ fontSize: 10.5, color: "var(--ai-text-subtle)", padding: "2px 0" }}>
            No variable axes defined.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {project.axes.map((axis) => {
              const val = Math.round(location[axis.tag] ?? axis.default);
              return (
                <div key={axis.tag} className="ai-axis-row">
                  <span className="ai-axis-label" title={`${axis.name} (${axis.tag}) [${axis.min}..${axis.max}]`}>
                    {axis.name}
                  </span>
                  <input
                    type="range"
                    className="ai-slider"
                    min={axis.min}
                    max={axis.max}
                    value={val}
                    onChange={(e) =>
                      setLocation((prev) => ({ ...prev, [axis.tag]: Number(e.target.value) }))
                    }
                  />
                  <input
                    type="number"
                    className="ai-metric-input ai-mono"
                    style={{ width: 44, flexShrink: 0 }}
                    min={axis.min}
                    max={axis.max}
                    value={val}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (!Number.isNaN(n)) {
                        const clamped = Math.max(axis.min, Math.min(axis.max, n));
                        setLocation((prev) => ({ ...prev, [axis.tag]: clamped }));
                      }
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* Compact Native Preview Box */}
        <div className="ai-interp-preview">
          {interpPath ? (
            <svg
              viewBox={`-60 -60 ${Math.max((interpolated?.advanceWidth ?? 600) + 120, 740)} ${
                project.metrics.unitsPerEm + 120
              }`}
              width="100%"
              height="84"
              preserveAspectRatio="xMidYMid meet"
            >
              <line
                x1={-60}
                y1={project.metrics.ascender}
                x2={900}
                y2={project.metrics.ascender}
                stroke="var(--ai-border-control)"
                strokeWidth="4"
                strokeDasharray="16 14"
              />
              <path d={interpPath} fill="var(--ai-text)" fillRule="nonzero" />
            </svg>
          ) : (
            <span className="ai-interp-empty">
              {activeHasContours
                ? `Incompatible contours in ${selectedGlyphName}`
                : "Draw a glyph to preview"}
            </span>
          )}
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

      {/* Quiet Native Compatibility Footer */}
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
