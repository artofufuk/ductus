import { postscriptNameOf } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useState } from "react";
import { TextInput } from "../../components/NumberInput";

const FIELDS = [
  ["designer", "Designer:", ""],
  ["copyright", "Copyright:", "\u00a9 2026"],
  ["license", "License:", "OFL-1.1"],
  ["licenseURL", "License URL:", "https://"]
] as const;

interface MetadataPageProps {
  project: FontProject;
  /** The style that is exported, or how many there are. */
  style: string;
  onChange: (fields: Partial<FontProject>) => void;
}

/** What every program shows about the font. An edit is one of the font, and stays when the dialog is cancelled. */
export function MetadataPage({ project, style, onChange }: MetadataPageProps) {
  // What is no version leaves the field as it was
  const [attempt, setAttempt] = useState(0);
  const { familyName, styleName, postscriptName, versionMajor, versionMinor } = project;
  return (
    <>
      <div className="ai-dialog-row">
        <span className="ai-dialog-label is-wide">Family:</span>
        <TextInput
          title="Family"
          value={familyName}
          onCommit={(next) => next && onChange({ familyName: next, ...(postscriptName === postscriptNameOf(familyName, styleName) && { postscriptName: postscriptNameOf(next, styleName) }) })}
        />
      </div>
      <div className="ai-dialog-row">
        <span className="ai-dialog-label is-wide">Style:</span>
        <span className="ai-dialog-value">{style}</span>
        <span className="ai-dialog-label">Version:</span>
        <TextInput
          key={attempt}
          title="Version"
          value={`${versionMajor}.${String(versionMinor).padStart(3, "0")}`}
          onCommit={(text) => {
            const found = /^(\d{1,5})(?:\.(\d{1,3}))?$/.exec(text);
            if (!found) return setAttempt(attempt + 1);
            onChange({ versionMajor: Number(found[1]), versionMinor: Number((found[2] ?? "0").padEnd(3, "0")) });
          }}
        />
      </div>
      {FIELDS.map(([key, label, placeholder]) => (
        <div key={key} className="ai-dialog-row">
          <span className="ai-dialog-label is-wide">{label}</span>
          <TextInput title={label.slice(0, -1)} placeholder={placeholder} value={project[key] ?? ""} onCommit={(next) => onChange({ [key]: next })} />
        </div>
      ))}
      <p className="ai-parts-head">Edits are kept in the font at once. The Metadata panel has all fields.</p>
    </>
  );
}
