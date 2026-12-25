import React, { useMemo, useState } from "react";
import { generateFeatures, serializeUfoSources } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

export function FeaturesView() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [showFea, setShowFea] = useState(false);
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

  const handleSaveUfo = () => {
    const files = serializeUfoSources(project);
    const ds = Array.from(files.entries()).find(([k]) => k.endsWith(".designspace"));
    if (ds) {
      const blob = new Blob([ds[1]], { type: "application/xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = ds[0];
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  return (
    <div className="ai-char-panel" style={{ height: "100%", boxSizing: "border-box", overflowY: "auto" }}>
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

      {showFea && (
        <>
          <div className="ai-char-divider" />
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
        </>
      )}

      {/* Minimal Illustrator OpenType-panel style icon row pinned to bottom */}
      <div
        className="ai-char-actions-row"
        style={{
          marginTop: "auto",
          borderTop: "1px solid #494949",
          paddingTop: 6
        }}
      >
        <button
          type="button"
          className={`ai-char-tile-btn ${hasFeatureTag("liga") ? "is-active" : ""}`}
          title="Standard Ligatures (liga)"
          onClick={() => toggleFeatureStub("liga")}
        >
          <span style={{ fontFamily: "Georgia, serif", fontSize: 12 }}>fi</span>
        </button>
        <button
          type="button"
          className={`ai-char-tile-btn ${hasFeatureTag("kern") ? "is-active" : ""}`}
          title="Kerning (kern)"
          onClick={() => toggleFeatureStub("kern")}
        >
          <span style={{ fontSize: 10.5, letterSpacing: "-0.04em", fontWeight: 600 }}>AV</span>
        </button>
        <button
          type="button"
          className={`ai-char-tile-btn ${hasFeatureTag("smcp") ? "is-active" : ""}`}
          title="Small Caps (smcp)"
          onClick={() => toggleFeatureStub("smcp")}
        >
          <span style={{ fontFamily: "Georgia, serif", fontSize: 11 }}>Tt</span>
        </button>
        <button
          type="button"
          className={`ai-char-tile-btn ${hasFeatureTag("tnum") ? "is-active" : ""}`}
          title="Tabular Figures (tnum)"
          onClick={() => toggleFeatureStub("tnum")}
        >
          <span className="ai-mono" style={{ fontSize: 10.5 }}>12</span>
        </button>
        <button
          type="button"
          className={`ai-char-tile-btn ${showFea ? "is-active" : ""}`}
          title="OpenType FEA Code"
          onClick={() => setShowFea((v) => !v)}
        >
          <span className="ai-mono" style={{ fontSize: 10 }}>&lt;/&gt;</span>
        </button>
        <button
          type="button"
          className="ai-char-tile-btn"
          title="Save UFO / Designspace"
          onClick={handleSaveUfo}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round">
            <path d="M2.5 2.5 H11.5 L13.5 4.5 V13.5 H2.5 Z" />
            <rect x="5" y="2.5" width="5" height="3.5" />
            <rect x="4.5" y="9" width="7" height="4.5" />
          </svg>
        </button>
      </div>
    </div>
  );
}
