import React, { useState } from "react";
import { buildAllComposites } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

interface AccentsViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

const DIACRITIC_MARKS = [
  { name: "acute", char: "´", unicode: 0x00b4 },
  { name: "grave", char: "`", unicode: 0x0060 },
  { name: "circumflex", char: "ˆ", unicode: 0x02c6 },
  { name: "dieresis", char: "¨", unicode: 0x00a8 },
  { name: "cedilla", char: "¸", unicode: 0x00b8 },
  { name: "breve", char: "˘", unicode: 0x02d8 },
  { name: "dotaccent", char: "˙", unicode: 0x02d9 },
  { name: "tilde", char: "˜", unicode: 0x02dc }
];

const TURKISH_COMPOSITES = [
  { name: "Ccedilla", char: "Ç", unicode: 0x00c7 },
  { name: "Gbreve", char: "Ğ", unicode: 0x011e },
  { name: "Idotaccent", char: "İ", unicode: 0x0130 },
  { name: "Odieresis", char: "Ö", unicode: 0x00d6 },
  { name: "Scedilla", char: "Ş", unicode: 0x015e },
  { name: "Udieresis", char: "Ü", unicode: 0x00dc },
  { name: "ccedilla", char: "ç", unicode: 0x00e7 },
  { name: "gbreve", char: "ğ", unicode: 0x011f },
  { name: "dotlessi", char: "ı", unicode: 0x0131 },
  { name: "odieresis", char: "ö", unicode: 0x00f6 },
  { name: "scedilla", char: "ş", unicode: 0x015f },
  { name: "udieresis", char: "ü", unicode: 0x00fc }
];

export function AccentsView({ onOpenGlyph }: AccentsViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const [builtMsg, setBuiltMsg] = useState<string | null>(null);

  const handleBuildAll = () => {
    const res = buildAllComposites(project);
    if (res.built.length > 0) {
      dispatch({ type: "COMMIT_PROJECT", project: res.project });
      setBuiltMsg(`Built ${res.built.length} accented glyph(s)`);
    } else {
      setBuiltMsg("Draw base letters + marks first");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        <div className="ai-char-subhead">
          <span>Diacritic Marks</span>
          <span style={{ fontSize: 10, color: "#9c9c9c" }}>click to open</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4 }}>
          {DIACRITIC_MARKS.map((m) => {
            const g = project.glyphs[m.name];
            const drawn = Boolean(g && g.contours.length > 0);
            return (
              <button
                key={m.name}
                type="button"
                className={`ai-ot-tile ${drawn ? "is-active" : ""}`}
                style={{ height: 28, fontSize: 14 }}
                title={`${m.name} (${drawn ? "drawn" : "click to create artboard"})`}
                onClick={() => onOpenGlyph(m.name, m.char, m.unicode)}
              >
                {m.char}
              </button>
            );
          })}
        </div>

        <div className="ai-char-divider" />

        <div className="ai-char-subhead">
          <span>Turkish &amp; Accented</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4 }}>
          {TURKISH_COMPOSITES.map((c) => {
            const g = project.glyphs[c.name];
            const drawn = Boolean(
              g && (g.contours.length > 0 || (g.components?.length ?? 0) > 0)
            );
            return (
              <button
                key={c.name}
                type="button"
                className={`ai-ot-tile ${drawn ? "is-active" : ""}`}
                style={{ height: 28, fontSize: 13 }}
                title={`${c.name} — click to open artboard`}
                onClick={() => onOpenGlyph(c.name, c.char, c.unicode)}
              >
                {c.char}
              </button>
            );
          })}
        </div>

        {builtMsg && (
          <div style={{ fontSize: 10.5, color: "#b8b8b8", paddingTop: 2 }}>{builtMsg}</div>
        )}
      </div>

      {/* Exact 26px Native Footer */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className="ai-flat-icon-btn"
          style={{ width: "auto", padding: "0 6px", fontSize: 10.5 }}
          title="Auto-Build All Accented Composites from Base Letters + Marks"
          onClick={handleBuildAll}
        >
          Build All
        </button>
      </footer>
    </div>
  );
}
