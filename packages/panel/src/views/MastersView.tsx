import React, { useMemo, useState } from "react";
import {
  checkCompatibility,
  instantiateProject,
  interpolateGlyph
} from "@ductus/font-engine";
import { useStudio } from "../state/project-store";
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

  const interpolated = useMemo(() => {
    if (!selectedGlyphName) return null;
    return interpolateGlyph(project, selectedGlyphName, location);
  }, [project, selectedGlyphName, location]);

  const handleAddMaster = () => {
    const id = `master_${project.masters.length + 1}`;
    const newLoc = { ...location };
    const nextMasters = [
      ...project.masters,
      {
        id,
        name: `Master ${project.masters.length + 1}`,
        illustratorLayerName: `Master_${project.masters.length + 1}`,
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
      project: { ...project, masters: nextMasters, glyphs: nextGlyphs },
      message: `Added master '${id}' duplicating default outlines.`
    });
  };

  const handleFreezeInstance = () => {
    const label = Object.entries(location)
      .map(([k, v]) => `${k}${Math.round(v)}`)
      .join("_");
    const staticProj = instantiateProject(project, location, label);
    dispatch({
      type: "COMMIT_PROJECT",
      project: staticProj,
      message: `Instantiated static style '${label}'.`
    });
  };

  const interpPath = interpolated
    ? contoursToSvgPath(interpolated.contours, project.metrics.ascender)
    : "";

  return (
    <>
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Variable Axes ({project.axes.length})</span>
          <button className="ai-btn sm" onClick={handleFreezeInstance}>
            Instantiate
          </button>
        </div>
        {project.axes.map((axis) => (
          <div key={axis.tag} className="ai-field" style={{ marginBottom: 8 }}>
            <label className="ai-mono">
              {axis.name} ({axis.tag}): {location[axis.tag] ?? axis.default} [{axis.min}..
              {axis.max}]
            </label>
            <input
              type="range"
              min={axis.min}
              max={axis.max}
              value={location[axis.tag] ?? axis.default}
              onChange={(e) =>
                setLocation((prev) => ({ ...prev, [axis.tag]: Number(e.target.value) }))
              }
            />
          </div>
        ))}

        <div className="ai-canvas-box" style={{ marginTop: 6 }}>
          <svg
            viewBox={`-60 -60 ${Math.max((interpolated?.advanceWidth ?? 600) + 120, 740)} ${
              project.metrics.unitsPerEm + 120
            }`}
            width="100%"
            height="140"
          >
            <line
              x1={-60}
              y1={project.metrics.ascender}
              x2={900}
              y2={project.metrics.ascender}
              stroke="var(--ai-guide)"
              strokeWidth="2"
            />
            {interpPath ? (
              <path d={interpPath} fill="var(--ai-text)" fillRule="nonzero" />
            ) : (
              <text x="40" y="400" fontSize="36" fill="var(--ai-text-muted)">
                Incompatible masters for {selectedGlyphName}
              </text>
            )}
          </svg>
        </div>
      </div>

      <div className="ai-section">
        <div className="ai-section-header">
          <span>Masters ({project.masters.length})</span>
          <button className="ai-btn sm" onClick={handleAddMaster}>
            + Add Master
          </button>
        </div>
        <table className="ai-table">
          <thead>
            <tr>
              <th>Master</th>
              <th>AI Layer</th>
              <th>Location</th>
            </tr>
          </thead>
          <tbody>
            {project.masters.map((m) => (
              <tr
                key={m.id}
                style={{
                  cursor: "pointer",
                  background:
                    m.id === project.activeMasterId ? "var(--ai-accent-muted)" : undefined
                }}
                onClick={() => dispatch({ type: "SET_ACTIVE_MASTER", masterId: m.id })}
              >
                <td>{m.name}</td>
                <td className="ai-mono">{m.illustratorLayerName ?? "-"}</td>
                <td className="ai-mono">
                  {Object.entries(m.location)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(" ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="ai-section">
        <div className="ai-section-header">
          <span>Compatibility Report</span>
          <span className="ai-badge">
            <span className={`ai-dot ${compatIssues.length === 0 ? "ok" : "err"}`} />
            {compatIssues.length === 0 ? "Compatible" : `${compatIssues.length} issue(s)`}
          </span>
        </div>
        {compatIssues.slice(0, 8).map((d, i) => (
          <div key={i} className="ai-mono" style={{ fontSize: 10, color: "var(--ai-error)" }}>
            {d.glyphName}: {d.message}
          </div>
        ))}
      </div>
    </>
  );
}
