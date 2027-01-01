import { postscriptNameOf } from "@ductus/font-engine";
import { useEffect, useRef, useState } from "react";
import type { FontProject } from "@ductus/shared";
import { Icon } from "../components/Icons";
import { MenuSelect } from "../components/MenuSelect";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { ValueField } from "../components/ValueField";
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

/** Parses decimal font versions (`1.5` -> `1.500`, `1,5` -> `1.500`). */
function parseFontVersion(text: string): { versionMajor: number; versionMinor: number } | null {
  const normalized = text.trim().replace(",", ".");
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(normalized);
  if (!match) return null;
  const versionMajor = Number(match[1]);
  if (!Number.isInteger(versionMajor) || versionMajor < 0 || versionMajor > 65535) return null;
  const versionMinor = match[2] ? Number(match[2].padEnd(3, "0")) : 0;
  return { versionMajor, versionMinor };
}

type StringFieldKey =
  | "familyName"
  | "styleName"
  | "postscriptName"
  | "vendorID"
  | "designer"
  | "designerURL"
  | "manufacturer"
  | "manufacturerURL"
  | "license"
  | "licenseURL"
  | "trademark"
  | "copyright"
  | "description"
  | "sampleText"
  | "note";

interface FieldSpec {
  label: string;
  key: StringFieldKey;
  placeholder?: string;
  mono?: boolean;
  maxLength?: number;
  transform?: (text: string) => string;
  multiline?: boolean;
}

const TOP_FIELDS: readonly FieldSpec[] = [
  { label: "Family", key: "familyName" },
  { label: "Style", key: "styleName" },
  { label: "PostScript", key: "postscriptName", mono: true }
];

const MIDDLE_FIELDS: readonly FieldSpec[] = [
  { label: "Vendor ID", key: "vendorID", mono: true, maxLength: 4, placeholder: "DCTS", transform: (text) => text.toUpperCase().slice(0, 4) },
  { label: "Designer", key: "designer" },
  { label: "Designer URL", key: "designerURL", placeholder: "https://..." },
  { label: "Foundry", key: "manufacturer", placeholder: "Studio / Foundry" },
  { label: "Foundry URL", key: "manufacturerURL", placeholder: "https://..." },
  { label: "License", key: "license", placeholder: "OFL-1.1 / Commercial" },
  { label: "License URL", key: "licenseURL", placeholder: "https://..." }
];

const BOTTOM_FIELDS: readonly FieldSpec[] = [
  { label: "Trademark", key: "trademark", placeholder: "Trademark notice" },
  { label: "Copyright", key: "copyright", placeholder: "© 2026" },
  { label: "Description", key: "description", placeholder: "Typeface summary" },
  { label: "Sample Text", key: "sampleText", placeholder: "Hamburgefonstiv" },
  { label: "Notes", key: "note", placeholder: "Font production notes, design brief, release changelog...", multiline: true }
];

interface MetaTextFieldProps {
  spec: FieldSpec;
  value: string;
  /** Another number for another font. */
  openedFonts: number;
  onCommit: (value: string) => void;
}

function MetaTextField({ spec, value, openedFonts, onCommit }: MetaTextFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  draftRef.current = draft;
  const fontRef = useRef(openedFonts);
  if (fontRef.current !== openedFonts) {
    // The document of the font that this was typed for is no longer the one in front
    fontRef.current = openedFonts;
    draftRef.current = null;
    setDraft(null);
  }
  const valueRef = useRef(value);
  valueRef.current = value;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const commitNow = () => {
    const current = draftRef.current;
    if (current === null) return;
    draftRef.current = null;
    setDraft(null);
    if (current !== valueRef.current) onCommitRef.current(current);
  };

  useEffect(() => () => commitNow(), []);

  const displayed = draft ?? value;
  const handleChange = (raw: string) => {
    const next = spec.transform ? spec.transform(raw) : raw;
    draftRef.current = next;
    setDraft(next);
  };

  if (spec.multiline) {
    return (
      <textarea
        className="ai-form-textarea"
        aria-label={spec.label}
        rows={5}
        placeholder={spec.placeholder}
        value={displayed}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={commitNow}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            draftRef.current = null;
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
    );
  }

  return (
    <input
      className={`ai-form-input${spec.mono ? " ai-mono" : ""}`}
      aria-label={spec.label}
      maxLength={spec.maxLength}
      placeholder={spec.placeholder}
      value={displayed}
      onChange={(e) => handleChange(e.target.value)}
      onBlur={commitNow}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          draftRef.current = null;
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function FeaturesView({ onExport }: { onExport?: () => void }) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const lastPropProjectRef = useRef<FontProject>(project);
  const latestProjectRef = useRef<FontProject>(project);
  if (lastPropProjectRef.current !== project) {
    lastPropProjectRef.current = project;
    latestProjectRef.current = project;
  }

  const updateFontInfo = (patch: Partial<FontProject>) => {
    const next = { ...latestProjectRef.current, ...patch };
    latestProjectRef.current = next;
    dispatch({
      type: "COMMIT_PROJECT",
      project: next
    });
  };

  const handleAutoSyncNames = () => {
    const current = latestProjectRef.current;
    const year = new Date().getFullYear();
    updateFontInfo({
      postscriptName: postscriptNameOf(current.familyName, current.styleName),
      copyright: current.copyright || `Copyright (c) ${year} ${current.designer || current.familyName}`,
      vendorID: current.vendorID || "DCTS"
    });
  };

  const renderField = (spec: FieldSpec) => (
    <div key={spec.key} className={`ai-form-row${spec.multiline ? " ai-form-row--top" : ""}`}>
      <span className="ai-form-label" style={spec.multiline ? { paddingTop: 5 } : undefined}>{spec.label}</span>
      <MetaTextField
        spec={spec}
        value={project[spec.key] ?? ""}
        openedFonts={state.openedFonts}
        onCommit={(next) => updateFontInfo({ [spec.key]: next })}
      />
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        {TOP_FIELDS.map(renderField)}
        <div className="ai-form-row">
          <span className="ai-form-label">Version</span>
          <ValueField
            className="ai-form-input ai-mono"
            aria-label="Version"
            value={`${project.versionMajor}.${String(project.versionMinor).padStart(3, "0")}`}
            onCommit={(text) => {
              const parsed = parseFontVersion(text);
              if (parsed && (parsed.versionMajor !== project.versionMajor || parsed.versionMinor !== project.versionMinor)) {
                updateFontInfo(parsed);
              }
            }}
          />
        </div>
        {MIDDLE_FIELDS.map(renderField)}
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
            aria-label="PANOSE"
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
        {BOTTOM_FIELDS.map(renderField)}
        <div className="ai-form-row">
          <span className="ai-form-label">Underline Pos</span>
          <ValueField
            className="ai-form-input ai-mono"
            aria-label="Underline Position"
            value={project.metrics.underlinePosition !== undefined ? String(project.metrics.underlinePosition) : ""}
            placeholder={String(Math.round((project.metrics.descender || -200) * 0.5))}
            onCommit={(text) => {
              const trimmed = text.trim();
              const value = trimmed === "" ? undefined : Number(trimmed);
              if (value === undefined || Number.isFinite(value)) {
                const next = { ...project.metrics };
                if (value === undefined) delete next.underlinePosition;
                else next.underlinePosition = Math.round(value);
                updateFontInfo({
                  metrics: next,
                  masters: project.masters.map((m) => (m.id === project.activeMasterId ? { ...m, metrics: next } : m)),
                });
              }
            }}
          />
        </div>
        <div className="ai-form-row">
          <span className="ai-form-label">Underline Thick</span>
          <ValueField
            className="ai-form-input ai-mono"
            aria-label="Underline Thickness"
            value={project.metrics.underlineThickness !== undefined ? String(project.metrics.underlineThickness) : ""}
            placeholder={String(Math.max(1, Math.round((project.metrics.unitsPerEm || 1000) * 0.05)))}
            onCommit={(text) => {
              const trimmed = text.trim();
              const value = trimmed === "" ? undefined : Number(trimmed);
              if (value === undefined || (Number.isFinite(value) && value >= 0)) {
                const next = { ...project.metrics };
                if (value === undefined) delete next.underlineThickness;
                else next.underlineThickness = Math.round(value);
                updateFontInfo({
                  metrics: next,
                  masters: project.masters.map((m) => (m.id === project.activeMasterId ? { ...m, metrics: next } : m)),
                });
              }
            }}
          />
        </div>
        <details style={{ marginTop: 6 }}>
          <summary style={{ cursor: "pointer", fontSize: 11, opacity: 0.85, padding: "4px 0" }}>Strikeout &amp; Script Metrics</summary>
          {(
            [
              ["strikeoutPosition", "Strikeout Pos"],
              ["strikeoutSize", "Strikeout Size"],
              ["superscriptXSize", "Super X Size"],
              ["superscriptYSize", "Super Y Size"],
              ["superscriptXOffset", "Super X Offset"],
              ["superscriptYOffset", "Super Y Offset"],
              ["subscriptXSize", "Sub X Size"],
              ["subscriptYSize", "Sub Y Size"],
              ["subscriptXOffset", "Sub X Offset"],
              ["subscriptYOffset", "Sub Y Offset"],
            ] as const
          ).map(([field, label]) => (
            <div key={field} className="ai-form-row">
              <span className="ai-form-label">{label}</span>
              <ValueField
                className="ai-form-input ai-mono"
                aria-label={label}
                value={project.metrics[field] !== undefined ? String(project.metrics[field]) : ""}
                placeholder="Auto"
                onCommit={(text) => {
                  const trimmed = text.trim();
                  const value = trimmed === "" ? undefined : Number(trimmed);
                  if (value === undefined || Number.isFinite(value)) {
                    const next = { ...project.metrics };
                    if (value === undefined) delete next[field];
                    else next[field] = Math.round(value);
                    updateFontInfo({
                      metrics: next,
                      masters: project.masters.map((m) => (m.id === project.activeMasterId ? { ...m, metrics: next } : m)),
                    });
                  }
                }}
              />
            </div>
          ))}
        </details>
        <details style={{ marginTop: 6 }}>
          <summary style={{ cursor: "pointer", fontSize: 11, opacity: 0.85, padding: "4px 0" }}>
            Localized Names{(project.localizedNames?.length ?? 0) > 0 ? ` (${project.localizedNames!.length})` : ""}
          </summary>
          {(project.localizedNames ?? []).map((entry, idx) => (
            <div key={idx} className="ai-form-row" style={{ gap: 4 }}>
              <input
                className="ai-form-input ai-mono"
                aria-label={`Localized name ${idx + 1} language`}
                style={{ width: 52, flex: "none" }}
                value={entry.language}
                placeholder="ja"
                onChange={(e) => {
                  const next = (project.localizedNames ?? []).map((item, i) => (i === idx ? { ...item, language: e.target.value } : item));
                  updateFontInfo({ localizedNames: next });
                }}
              />
              <select
                className="ai-form-input"
                aria-label={`Localized name ${idx + 1} field`}
                style={{ width: 72, flex: "none" }}
                value={entry.nameID}
                onChange={(e) => {
                  const next = (project.localizedNames ?? []).map((item, i) => (i === idx ? { ...item, nameID: Number(e.target.value) } : item));
                  updateFontInfo({ localizedNames: next });
                }}
              >
                <option value={1}>Family</option>
                <option value={2}>Style</option>
                <option value={4}>Full</option>
                <option value={0}>Copyright</option>
                <option value={9}>Designer</option>
                <option value={13}>License</option>
              </select>
              <input
                className="ai-form-input"
                aria-label={`Localized name ${idx + 1} text`}
                style={{ flex: 1, minWidth: 0 }}
                value={entry.value}
                onChange={(e) => {
                  const next = (project.localizedNames ?? []).map((item, i) => (i === idx ? { ...item, value: e.target.value } : item));
                  updateFontInfo({ localizedNames: next });
                }}
              />
              <button
                type="button"
                className="ai-flat-icon-btn"
                title="Remove localized name"
                aria-label={`Remove localized name ${idx + 1}`}
                onClick={() => {
                  const next = (project.localizedNames ?? []).filter((_, i) => i !== idx);
                  updateFontInfo({ localizedNames: next.length > 0 ? next : undefined });
                }}
              >
                <Icon name="trash" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="ai-kern-chip"
            style={{ marginTop: 4, cursor: "pointer" }}
            onClick={() => updateFontInfo({ localizedNames: [...(project.localizedNames ?? []), { nameID: 1, language: "ja", value: "" }] })}
          >
            Add Localized Name
          </button>
        </details>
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
        {onExport && (
          <button type="button" className="ai-flat-icon-btn" title="Export Font… Makes font files. Save Project in the menu keeps your work" aria-label="Export Font" onClick={onExport}>
            <Icon name="export" />
          </button>
        )}
      </ToolbarFooter>
    </div>
  );
}
