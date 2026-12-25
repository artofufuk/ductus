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

  const handleAutoSyncNames = () => {
    const cleanFamily = (project.familyName || "Untitled").replace(/\s+/g, "");
    const cleanStyle = (project.styleName || "Regular").replace(/\s+/g, "");
    const year = new Date().getFullYear();
    updateFontInfo({
      postscriptName: `${cleanFamily}-${cleanStyle}`,
      copyright: project.copyright || `Copyright (c) ${year} ${project.designer || project.familyName}`,
      vendorID: project.vendorID || "DCTS"
    });
  };

  const handleCopyFea = () => {
    try {
      navigator.clipboard?.writeText(generatedFea).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied OpenType FEA to clipboard" });
    } catch {
      // Ignore clipboard errors in restricted contexts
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
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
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
          <span className="ai-form-label">Vendor ID</span>
          <input
            className="ai-form-input ai-mono"
            maxLength={4}
            placeholder="DCTS"
            value={project.vendorID ?? ""}
            onChange={(e) => updateFontInfo({ vendorID: e.target.value.toUpperCase().slice(0, 4) })}
          />
        </div>

        <div className="ai-char-divider" />

        <div className="ai-form-row">
          <span className="ai-form-label">Designer</span>
          <input
            className="ai-form-input"
            value={project.designer ?? ""}
            onChange={(e) => updateFontInfo({ designer: e.target.value })}
          />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Foundry</span>
          <input
            className="ai-form-input"
            placeholder="Studio / Foundry"
            value={project.manufacturer ?? ""}
            onChange={(e) => updateFontInfo({ manufacturer: e.target.value })}
          />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Website</span>
          <input
            className="ai-form-input"
            placeholder="https://..."
            value={project.designerURL ?? ""}
            onChange={(e) => updateFontInfo({ designerURL: e.target.value })}
          />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">License</span>
          <input
            className="ai-form-input"
            placeholder="OFL-1.1 / Commercial"
            value={project.license ?? ""}
            onChange={(e) => updateFontInfo({ license: e.target.value })}
          />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Trademark</span>
          <input
            className="ai-form-input"
            placeholder="Trademark notice"
            value={project.trademark ?? ""}
            onChange={(e) => updateFontInfo({ trademark: e.target.value })}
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
                minHeight: 96,
                borderRadius: 2,
                background: "#404040",
                borderColor: "#636363",
                color: "#f0f0f0"
              }}
              placeholder={"feature liga {\n  sub f i by f_i;\n} liga;"}
              value={project.rawFeaHeader ?? ""}
              onChange={(e) => updateFontInfo({ rawFeaHeader: e.target.value })}
            />
          </>
        )}
      </div>

      {/* Uniform 26px Native Footer with pure-vector 14px icons */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Generate PostScript Name & Vendor ID"
          aria-label="Auto-Generate Names"
          onClick={handleAutoSyncNames}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
          </svg>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFea ? "is-active" : ""}`}
          title="Edit OpenType FEA Code"
          aria-label="Edit OpenType FEA"
          onClick={() => setShowFea((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5.5 4.5L2.2 8l3.3 3.5M10.5 4.5L13.8 8l-3.3 3.5M8.8 3.5L7.2 12.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Compiled OpenType FEA"
          aria-label="Copy FEA"
          onClick={handleCopyFea}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5.5" y="5.5" width="7.5" height="8" rx="1" />
            <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h1.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Save UFO / Designspace"
          aria-label="Save UFO"
          onClick={handleSaveUfo}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 2.5 H11.5 L13.5 4.5 V13.5 H2.5 Z" />
            <rect x="5" y="2.5" width="5" height="3.5" />
            <rect x="4.5" y="9" width="7" height="4.5" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
