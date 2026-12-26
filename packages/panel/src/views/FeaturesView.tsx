import React from "react";
import { Icon } from "../components/Icons";
import { MenuSelect } from "../components/MenuSelect";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { useStudio } from "../state/project-store";

/** What the font lets documents do with it, as OS/2 has it. */
const EMBEDDING = [
  { value: "0", label: "Installable: No Limits" },
  { value: "8", label: "Editable Documents" },
  { value: "4", label: "Preview and Print" },
  { value: "2", label: "No Embedding" }
];

/** Chinese, Japanese and Korean are also set from top to bottom. */
const DIRECTIONS = [
  { value: "", label: "Lines of Text" },
  { value: "vertical", label: "Lines and Vertical Text" }
];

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
          <span className="ai-form-label">Embedding</span>
          <MenuSelect className="ai-menu-select--char" width="100%" value={String(project.embedding ?? 0)} options={EMBEDDING} onChange={(value) => updateFontInfo({ embedding: Number(value) || undefined })} />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Direction</span>
          <MenuSelect className="ai-menu-select--char" width="100%" value={project.verticalText ? "vertical" : ""} options={DIRECTIONS} onChange={(value) => updateFontInfo({ verticalText: value === "vertical" || undefined })} />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">PANOSE</span>
          <input
            className="ai-form-input ai-mono"
            placeholder="0 0 0 0 0 0 0 0 0 0"
            title="Ten numbers that say what kind of typeface it is"
            defaultValue={(project.panose ?? []).join(" ")}
            key={(project.panose ?? []).join(" ")}
            onBlur={(e) => {
              const numbers = e.target.value.split(/[\s,]+/).filter(Boolean).map(Number);
              const isWhole = numbers.length === 10 && numbers.every((value) => Number.isInteger(value) && value >= 0 && value <= 15);
              if (numbers.length === 0) updateFontInfo({ panose: undefined });
              else if (isWhole) updateFontInfo({ panose: numbers });
              else e.target.value = (project.panose ?? []).join(" ");
            }}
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
      <ToolbarFooter>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Generate PostScript Name, Copyright & Vendor ID"
          aria-label="Auto-Generate Names"
          onClick={handleAutoSyncNames}
        >
          <Icon name="sync" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
