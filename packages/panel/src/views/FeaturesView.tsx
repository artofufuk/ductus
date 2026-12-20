import React, { useMemo, useState } from "react";
import { generateFeatures } from "@ductus/font-engine";
import { useStudio } from "../state/projectStore";

export function FeaturesView() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [mode, setMode] = useState<"generated" | "manual" | "info">("generated");
  const [selectedTag, setSelectedTag] = useState(project.features[0]?.tag ?? "kern");

  const generatedFea = useMemo(() => generateFeatures(project), [project]);
  const activeFeature =
    project.features.find((f) => f.tag === selectedTag) ?? project.features[0];

  const handleFeatureCodeChange = (code: string) => {
    if (!activeFeature) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        features: project.features.map((f) =>
          f.tag === activeFeature.tag ? { ...f, code, autoGenerate: false } : f
        )
      }
    });
  };

  const handleAddFeature = () => {
    const tag = `ss${String(project.features.length + 1).padStart(2, "0")}`;
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        features: [
          ...project.features,
          {
            tag,
            title: `Stylistic Set ${tag}`,
            enabled: true,
            autoGenerate: false,
            code: `feature ${tag} {\n  # sub a by a.${tag};\n} ${tag};`
          }
        ]
      },
      message: `Added feature '${tag}'`
    });
    setSelectedTag(tag);
  };

  const updateFontInfo = (patch: Partial<typeof project>) => {
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, ...patch }
    });
  };

  const updateMetrics = (patch: Partial<typeof project.metrics>) => {
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        metrics: { ...project.metrics, ...patch }
      }
    });
  };

  return (
    <>
      <div className="ai-section">
        <div className="ai-row">
          <button
            className={`ai-btn sm ${mode === "generated" ? "primary" : ""}`}
            onClick={() => setMode("generated")}
          >
            Generated FEA
          </button>
          <button
            className={`ai-btn sm ${mode === "manual" ? "primary" : ""}`}
            onClick={() => setMode("manual")}
          >
            Manual Features
          </button>
          <button
            className={`ai-btn sm ${mode === "info" ? "primary" : ""}`}
            onClick={() => setMode("info")}
          >
            Font Info
          </button>
        </div>
      </div>

      {mode === "generated" && (
        <div className="ai-section">
          <div className="ai-section-header">
            <span>Compiled Adobe FEA Preview</span>
            <span className="ai-mono">{generatedFea.split("\n").length} lines</span>
          </div>
          <textarea
            className="ai-textarea ai-mono"
            rows={18}
            readOnly
            value={generatedFea}
          />
        </div>
      )}

      {mode === "manual" && (
        <div className="ai-section">
          <div className="ai-section-header">
            <span>Feature Blocks</span>
            <button className="ai-btn sm" onClick={handleAddFeature}>
              + Feature
            </button>
          </div>
          <div className="ai-row" style={{ flexWrap: "wrap", marginBottom: 8 }}>
            {project.features.map((f) => (
              <button
                key={f.tag}
                className={`ai-btn sm ai-mono ${f.tag === activeFeature?.tag ? "primary" : ""}`}
                onClick={() => setSelectedTag(f.tag)}
              >
                {f.tag}
              </button>
            ))}
          </div>
          {activeFeature && (
            <textarea
              className="ai-textarea ai-mono"
              rows={15}
              value={activeFeature.code}
              onChange={(e) => handleFeatureCodeChange(e.target.value)}
            />
          )}
        </div>
      )}

      {mode === "info" && (
        <>
          <div className="ai-section">
            <div className="ai-section-header">
              <span>Naming & Metadata</span>
            </div>
            <div className="ai-grid-2" style={{ marginBottom: 6 }}>
              <div className="ai-field">
                <label>Family Name</label>
                <input
                  className="ai-input"
                  value={project.familyName}
                  onChange={(e) => updateFontInfo({ familyName: e.target.value })}
                />
              </div>
              <div className="ai-field">
                <label>Style Name</label>
                <input
                  className="ai-input"
                  value={project.styleName}
                  onChange={(e) => updateFontInfo({ styleName: e.target.value })}
                />
              </div>
            </div>
            <div className="ai-grid-2" style={{ marginBottom: 6 }}>
              <div className="ai-field">
                <label>PostScript Name</label>
                <input
                  className="ai-input ai-mono"
                  value={project.postscriptName}
                  onChange={(e) => updateFontInfo({ postscriptName: e.target.value })}
                />
              </div>
              <div className="ai-field">
                <label>Designer</label>
                <input
                  className="ai-input"
                  value={project.designer ?? ""}
                  onChange={(e) => updateFontInfo({ designer: e.target.value })}
                />
              </div>
            </div>
            <div className="ai-field">
              <label>Copyright</label>
              <input
                className="ai-input"
                value={project.copyright ?? ""}
                onChange={(e) => updateFontInfo({ copyright: e.target.value })}
              />
            </div>
          </div>

          <div className="ai-section">
            <div className="ai-section-header">
              <span>Vertical Metrics (UPM)</span>
            </div>
            <div className="ai-grid-3">
              <div className="ai-field">
                <label>UPM</label>
                <input
                  type="number"
                  className="ai-input ai-mono"
                  value={project.metrics.unitsPerEm}
                  onChange={(e) => updateMetrics({ unitsPerEm: Number(e.target.value) })}
                />
              </div>
              <div className="ai-field">
                <label>Ascender</label>
                <input
                  type="number"
                  className="ai-input ai-mono"
                  value={project.metrics.ascender}
                  onChange={(e) => updateMetrics({ ascender: Number(e.target.value) })}
                />
              </div>
              <div className="ai-field">
                <label>Descender</label>
                <input
                  type="number"
                  className="ai-input ai-mono"
                  value={project.metrics.descender}
                  onChange={(e) => updateMetrics({ descender: Number(e.target.value) })}
                />
              </div>
              <div className="ai-field">
                <label>Cap Height</label>
                <input
                  type="number"
                  className="ai-input ai-mono"
                  value={project.metrics.capHeight}
                  onChange={(e) => updateMetrics({ capHeight: Number(e.target.value) })}
                />
              </div>
              <div className="ai-field">
                <label>x-Height</label>
                <input
                  type="number"
                  className="ai-input ai-mono"
                  value={project.metrics.xHeight}
                  onChange={(e) => updateMetrics({ xHeight: Number(e.target.value) })}
                />
              </div>
              <div className="ai-field">
                <label>Italic Angle</label>
                <input
                  type="number"
                  className="ai-input ai-mono"
                  value={project.metrics.italicAngle}
                  onChange={(e) => updateMetrics({ italicAngle: Number(e.target.value) })}
                />
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
