import React, { useMemo, useState } from "react";
import { generateFeatures } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

export function FeaturesView() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [tab, setTab] = useState<"info" | "fea">("info");
  const generatedFea = useMemo(() => generateFeatures(project), [project]);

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
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-prop-tabs">
        <button
          className={`ai-prop-tab ${tab === "info" ? "is-active" : ""}`}
          onClick={() => setTab("info")}
        >
          Font Info
        </button>
        <button
          className={`ai-prop-tab ${tab === "fea" ? "is-active" : ""}`}
          onClick={() => setTab("fea")}
        >
          OpenType FEA
        </button>
      </div>

      {tab === "info" ? (
        <div style={{ flex: 1, overflowY: "auto" }}>
          <div className="ai-prop-section">
            <div className="ai-prop-title">Naming</div>
            <div className="ai-prop-row">
              <span className="ai-prop-label">Family</span>
              <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
                <input
                  className="spectrum-Textfield-input"
                  value={project.familyName}
                  onChange={(e) => updateFontInfo({ familyName: e.target.value })}
                />
              </div>
            </div>
            <div className="ai-prop-row">
              <span className="ai-prop-label">Style</span>
              <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
                <input
                  className="spectrum-Textfield-input"
                  value={project.styleName}
                  onChange={(e) => updateFontInfo({ styleName: e.target.value })}
                />
              </div>
            </div>
            <div className="ai-prop-row">
              <span className="ai-prop-label">PostScript</span>
              <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
                <input
                  className="spectrum-Textfield-input ai-mono"
                  value={project.postscriptName}
                  onChange={(e) => updateFontInfo({ postscriptName: e.target.value })}
                />
              </div>
            </div>
            <div className="ai-prop-row">
              <span className="ai-prop-label">Designer</span>
              <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
                <input
                  className="spectrum-Textfield-input"
                  value={project.designer ?? ""}
                  onChange={(e) => updateFontInfo({ designer: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="ai-prop-section" style={{ borderBottom: "none" }}>
            <div className="ai-prop-title">Vertical Metrics (UPM)</div>
            {(
              [
                ["UPM", "unitsPerEm"],
                ["Ascender", "ascender"],
                ["Cap Height", "capHeight"],
                ["x-Height", "xHeight"],
                ["Descender", "descender"]
              ] as [string, keyof typeof project.metrics][]
            ).map(([label, key]) => (
              <div key={key} className="ai-prop-row">
                <span className="ai-prop-label">{label}</span>
                <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
                  <input
                    type="number"
                    className="spectrum-Textfield-input ai-mono"
                    value={project.metrics[key]}
                    onChange={(e) => updateMetrics({ [key]: Number(e.target.value) })}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflowY: "auto" }}>
          <div className="ai-prop-section">
            <div className="ai-prop-title">
              <span>Custom FEA</span>
              <span className="ai-mono" style={{ fontSize: 10, color: "#a8a8a8", fontWeight: 400 }}>
                editable
              </span>
            </div>
            <textarea
              className="ai-textarea ai-mono"
              style={{ minHeight: 110, borderRadius: 2 }}
              placeholder={"feature liga {\n  sub f i by f_i;\n} liga;"}
              value={project.rawFeaHeader ?? ""}
              onChange={(e) => updateFontInfo({ rawFeaHeader: e.target.value })}
            />
          </div>

          <div className="ai-prop-section" style={{ flex: 1, borderBottom: "none" }}>
            <div className="ai-prop-title">
              <span>Compiled FEA</span>
              <span className="ai-mono" style={{ fontSize: 10, color: "#a8a8a8", fontWeight: 400 }}>
                {generatedFea.split("\n").length} lines
              </span>
            </div>
            <textarea
              className="ai-textarea ai-mono"
              style={{ flex: 1, minHeight: 180, borderRadius: 2 }}
              readOnly
              value={generatedFea}
            />
          </div>
        </div>
      )}
    </div>
  );
}
