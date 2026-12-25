import React, { useState } from "react";
import { useStudio } from "../state/project-store";

interface AlternatesViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

const STANDARD_LIGATURES = [
  { name: "f_i", label: "fi", sub: "f i", unicode: 0xfb01 },
  { name: "f_l", label: "fl", sub: "f l", unicode: 0xfb02 },
  { name: "f_f", label: "ff", sub: "f f", unicode: 0xfb00 },
  { name: "f_f_i", label: "ffi", sub: "f f i", unicode: 0xfb03 },
  { name: "f_f_l", label: "ffl", sub: "f f l", unicode: 0xfb04 },
  { name: "c_t", label: "ct", sub: "c t", unicode: null }
];

export function AlternatesView({ onOpenGlyph }: AlternatesViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const [altBase, setAltBase] = useState("A");
  const [altSet, setAltSet] = useState("ss01");

  const ensureFeaRule = (feature: string, rule: string) => {
    const current = project.rawFeaHeader ?? "";
    if (current.includes(rule)) return;
    const block = `feature ${feature} {\n  ${rule}\n} ${feature};`;
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        rawFeaHeader: current ? `${current.trim()}\n\n${block}` : block
      }
    });
  };

  const handleOpenLigature = (lig: (typeof STANDARD_LIGATURES)[number]) => {
    ensureFeaRule("liga", `sub ${lig.sub} by ${lig.name};`);
    onOpenGlyph(lig.name, lig.label, lig.unicode);
  };

  const handleAddAlternate = () => {
    const base = altBase.trim();
    if (!base) return;
    const targetName = `${base}.${altSet}`;
    ensureFeaRule(altSet, `sub ${base} by ${targetName};`);
    onOpenGlyph(targetName, targetName, null);
  };

  const existingAlts = Object.values(project.glyphs).filter((g) => g.name.includes("."));

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        <div className="ai-char-subhead">
          <span>Ligatures (liga)</span>
          <span style={{ fontSize: 10, color: "#9c9c9c" }}>click to draw</span>
        </div>

        <div className="ai-ot-grid">
          {STANDARD_LIGATURES.map((lig) => {
            const exists = Boolean(project.glyphs[lig.name]);
            return (
              <button
                key={lig.name}
                type="button"
                className={`ai-ot-tile ${exists ? "is-active" : ""}`}
                style={{ fontFamily: "Georgia, serif", fontSize: 12.5 }}
                title={`Ligature ${lig.label} (${lig.name})`}
                onClick={() => handleOpenLigature(lig)}
              >
                {lig.label}
              </button>
            );
          })}
        </div>

        <div className="ai-char-divider" />

        <div className="ai-char-subhead">
          <span>Stylistic Alternates</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 58px 26px", gap: 4 }}>
          <input
            className="ai-form-input ai-mono"
            placeholder="A"
            value={altBase}
            onChange={(e) => setAltBase(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddAlternate();
            }}
          />
          <input
            className="ai-form-input ai-mono"
            value={altSet}
            onChange={(e) => setAltSet(e.target.value)}
          />
          <button
            type="button"
            className="ai-ot-tile"
            style={{ height: 22 }}
            title="Create Alternate Artboard & OpenType Rule"
            onClick={handleAddAlternate}
          >
            +
          </button>
        </div>

        {existingAlts.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 2 }}>
            {existingAlts.map((g) => (
              <button
                key={g.name}
                type="button"
                className="ai-ot-tile ai-mono"
                style={{ padding: "0 7px", fontSize: 10.5 }}
                onClick={() => onOpenGlyph(g.name, g.character ?? g.name, g.unicode)}
              >
                {g.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Exact 26px Native Footer */}
      <footer className="ai-native-footer">
        <span style={{ fontSize: 10, color: "var(--ai-text-muted)", marginRight: "auto", paddingLeft: 4 }}>
          {existingAlts.length} alternates
        </span>
      </footer>
    </div>
  );
}
