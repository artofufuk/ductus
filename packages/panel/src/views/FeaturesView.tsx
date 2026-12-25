import React, { useMemo, useState } from "react";
import { generateFeatures } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

const COMMON_FEATURES = [
  { tag: "liga", label: "liga", title: "Standard Ligatures" },
  { tag: "kern", label: "kern", title: "Kerning" },
  { tag: "calt", label: "calt", title: "Contextual Alternates" },
  { tag: "smcp", label: "smcp", title: "Small Capitals" },
  { tag: "onum", label: "onum", title: "Oldstyle Figures" },
  { tag: "tnum", label: "tnum", title: "Tabular Figures" }
];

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

  const hasFeatureTag = (tag: string) =>
    (project.rawFeaHeader ?? "").includes(`feature ${tag}`) ||
    generatedFea.includes(`feature ${tag}`);

  const toggleFeatureStub = (tag: string) => {
    const current = project.rawFeaHeader ?? "";
    const blockRegex = new RegExp(`feature ${tag}\\s*\\{[\\s\\S]*?\\}\\s*${tag};\\n?`, "g");
    if (blockRegex.test(current)) {
      updateFontInfo({ rawFeaHeader: current.replace(blockRegex, "").trim() });
    } else {
      const stub = `feature ${tag} {\n  # ${tag} rules\n} ${tag};`;
      updateFontInfo({ rawFeaHeader: current ? `${current.trim()}\n\n${stub}` : stub });
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Native Illustrator Recessed Segmented Control (no bright blue web tabs) */}
      <div className="ai-seg-bar" role="tablist">
        <button
          role="tab"
          aria-selected={tab === "info"}
          className={`ai-seg-btn ${tab === "info" ? "is-active" : ""}`}
          onClick={() => setTab("info")}
        >
          Info
        </button>
        <button
          role="tab"
          aria-selected={tab === "fea"}
          className={`ai-seg-btn ${tab === "fea" ? "is-active" : ""}`}
          onClick={() => setTab("fea")}
        >
          OpenType
        </button>
      </div>

      {tab === "info" ? (
        <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
          <div className="ai-form-row">
            <span className="ai-form-label">Family</span>
            <input
              className="ai-form-input"
              value={project.familyName}
              onChange={(e) => updateFontInfo({ familyName: e.target.value })}
            />
          </div>
          <div className="ai-form-row">
            <span className="ai-form-label">Style</span>
            <input
              className="ai-form-input"
              value={project.styleName}
              onChange={(e) => updateFontInfo({ styleName: e.target.value })}
            />
          </div>
          <div className="ai-form-row">
            <span className="ai-form-label">PostScript</span>
            <input
              className="ai-form-input ai-mono"
              value={project.postscriptName}
              onChange={(e) => updateFontInfo({ postscriptName: e.target.value })}
            />
          </div>
          <div className="ai-form-row">
            <span className="ai-form-label">Version</span>
            <input
              className="ai-form-input ai-mono"
              value={`${project.versionMajor}.${String(project.versionMinor).padStart(3, "0")}`}
              onChange={(e) => {
                const [maj, min] = e.target.value.split(".");
                const vmaj = Number(maj);
                const vmin = Number(min ?? 0);
                if (!Number.isNaN(vmaj) && !Number.isNaN(vmin)) {
                  updateFontInfo({ versionMajor: vmaj, versionMinor: vmin });
                }
              }}
            />
          </div>
          <div className="ai-form-row">
            <span className="ai-form-label">Designer</span>
            <input
              className="ai-form-input"
              value={project.designer ?? ""}
              onChange={(e) => updateFontInfo({ designer: e.target.value })}
            />
          </div>
          <div className="ai-form-row">
            <span className="ai-form-label">Copyright</span>
            <input
              className="ai-form-input"
              placeholder="© 2026"
              value={project.copyright ?? ""}
              onChange={(e) => updateFontInfo({ copyright: e.target.value })}
            />
          </div>

          <div className="ai-char-divider" />

          <div className="ai-char-subhead">
            <span>OpenType Features</span>
          </div>
          <div className="ai-ot-grid">
            {COMMON_FEATURES.map((f) => (
              <button
                key={f.tag}
                type="button"
                className={`ai-ot-tile ai-mono ${hasFeatureTag(f.tag) ? "is-active" : ""}`}
                title={f.title}
                onClick={() => toggleFeatureStub(f.tag)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
          <div className="ai-char-subhead">
            <span>Custom FEA</span>
            <span className="ai-mono" style={{ fontSize: 10, color: "#9c9c9c" }}>
              editable
            </span>
          </div>
          <textarea
            className="ai-textarea ai-mono"
            style={{
              minHeight: 110,
              borderRadius: 3,
              background: "#454545",
              borderColor: "#636363",
              color: "#f0f0f0"
            }}
            placeholder={"feature liga {\n  sub f i by f_i;\n} liga;"}
            value={project.rawFeaHeader ?? ""}
            onChange={(e) => updateFontInfo({ rawFeaHeader: e.target.value })}
          />

          <div className="ai-char-divider" />

          <div className="ai-char-subhead">
            <span>Compiled FEA</span>
            <span className="ai-mono" style={{ fontSize: 10, color: "#9c9c9c" }}>
              {generatedFea.split("\n").length} lines
            </span>
          </div>
          <textarea
            className="ai-textarea ai-mono"
            style={{
              flex: 1,
              minHeight: 170,
              borderRadius: 3,
              background: "#3e3e3e",
              borderColor: "#575757",
              color: "#cccccc"
            }}
            readOnly
            value={generatedFea}
          />
        </div>
      )}
    </div>
  );
}
