import React from "react";
import { serializeUfoSources } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

export function FeaturesView() {
  const { state, dispatch } = useStudio();
  const { project } = state;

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

  const provenanceLabel = project.aiAssisted
    ? `AI-Assisted · ${project.aiTool || "Ductus MCP"}${project.aiTimestamp ? ` (${project.aiTimestamp})` : ""}`
    : "Human-Crafted · Native Illustrator";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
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
        <div className="ai-form-row">
          <span className="ai-form-label">Designer</span>
          <input
            className="ai-form-input"
            value={project.designer ?? ""}
            onChange={(e) => updateFontInfo({ designer: e.target.value })}
          />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Designer URL</span>
          <input
            className="ai-form-input"
            placeholder="https://..."
            value={project.designerURL ?? ""}
            onChange={(e) => updateFontInfo({ designerURL: e.target.value })}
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
          <span className="ai-form-label">Foundry URL</span>
          <input
            className="ai-form-input"
            placeholder="https://..."
            value={project.manufacturerURL ?? ""}
            onChange={(e) => updateFontInfo({ manufacturerURL: e.target.value })}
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
          <span className="ai-form-label">License URL</span>
          <input
            className="ai-form-input"
            placeholder="https://..."
            value={project.licenseURL ?? ""}
            onChange={(e) => updateFontInfo({ licenseURL: e.target.value })}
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
        <div className="ai-form-row">
          <span className="ai-form-label">Description</span>
          <input
            className="ai-form-input"
            placeholder="Typeface summary / classification"
            value={project.description ?? ""}
            onChange={(e) => updateFontInfo({ description: e.target.value })}
          />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Sample Text</span>
          <input
            className="ai-form-input"
            placeholder="Hamburgefonstiv"
            value={project.sampleText ?? ""}
            onChange={(e) => updateFontInfo({ sampleText: e.target.value })}
          />
        </div>
        {/* Immutable Provenance Stamp (automatically records MCP / AI edits; locked & non-deletable) */}
        <div className="ai-form-row" title="Immutable provenance record — automatically stamped when AI/MCP tools modify this font">
          <span className="ai-form-label">Origin</span>
          <div
            className="ai-form-input"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 4,
              background: "#383838",
              borderColor: "#575757",
              color: project.aiAssisted ? "#f0d28a" : "#bdbdbd",
              cursor: "default",
              userSelect: "none"
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {provenanceLabel}
            </span>
            <svg width="10" height="10" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.75 }}>
              <rect x="3" y="6.5" width="8" height="5.5" rx="1" />
              <path d="M5 6.5V4.5a2 2 0 0 1 4 0v2" />
            </svg>
          </div>
        </div>
        <div className="ai-form-row ai-form-row--top">
          <span className="ai-form-label" style={{ paddingTop: 5 }}>Notes</span>
          <textarea
            className="ai-form-textarea"
            rows={5}
            placeholder="Font production notes, design brief, release changelog..."
            value={project.note ?? ""}
            onChange={(e) => updateFontInfo({ note: e.target.value })}
          />
        </div>
      </div>

      {/* Uniform 26px Native Footer with pure-vector 14px icons */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Generate PostScript Name, Copyright & Vendor ID"
          aria-label="Auto-Generate Names"
          onClick={handleAutoSyncNames}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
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
