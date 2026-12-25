import React, { useMemo, useState } from "react";
import { buildAllComposites } from "@ductus/font-engine";
import { deleteGlyphArtboardInIllustrator, isRunningInIllustrator } from "../lib/cep";
import { useStudio } from "../state/project-store";

interface AccentsViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

interface DiacriticRow {
  name: string;
  char: string;
  recipe: string;
  unicode: number;
}

const DIACRITIC_ROWS: DiacriticRow[] = [
  { name: "Ccedilla", char: "Ç", recipe: "C + ¸", unicode: 0x00c7 },
  { name: "Gbreve", char: "Ğ", recipe: "G + ˘", unicode: 0x011e },
  { name: "Idotaccent", char: "İ", recipe: "I + ˙", unicode: 0x0130 },
  { name: "Odieresis", char: "Ö", recipe: "O + ¨", unicode: 0x00d6 },
  { name: "Scedilla", char: "Ş", recipe: "S + ¸", unicode: 0x015e },
  { name: "Udieresis", char: "Ü", recipe: "U + ¨", unicode: 0x00dc },
  { name: "ccedilla", char: "ç", recipe: "c + ¸", unicode: 0x00e7 },
  { name: "gbreve", char: "ğ", recipe: "g + ˘", unicode: 0x011f },
  { name: "dotlessi", char: "ı", recipe: "base", unicode: 0x0131 },
  { name: "odieresis", char: "ö", recipe: "o + ¨", unicode: 0x00f6 },
  { name: "scedilla", char: "ş", recipe: "s + ¸", unicode: 0x015f },
  { name: "udieresis", char: "ü", recipe: "u + ¨", unicode: 0x00fc },
  { name: "acute", char: "´", recipe: "mark", unicode: 0x00b4 },
  { name: "grave", char: "`", recipe: "mark", unicode: 0x0060 },
  { name: "circumflex", char: "ˆ", recipe: "mark", unicode: 0x02c6 },
  { name: "dieresis", char: "¨", recipe: "mark", unicode: 0x00a8 },
  { name: "cedilla", char: "¸", recipe: "mark", unicode: 0x00b8 },
  { name: "breve", char: "˘", recipe: "mark", unicode: 0x02d8 },
  { name: "dotaccent", char: "˙", recipe: "mark", unicode: 0x02d9 },
  { name: "tilde", char: "˜", recipe: "mark", unicode: 0x02dc }
];

function TrashIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M6.6 4.8V3.7c0-.9.7-1.5 1.6-1.5h1.6c.9 0 1.6.6 1.6 1.5v1.1" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      <path d="M3.2 4.9h11.6" stroke="currentColor" strokeWidth="1.45" strokeLinecap="square" />
      <path d="M4.6 5.2v9.2c0 .6.5 1.1 1.1 1.1h6.6c.6 0 1.1-.5 1.1-1.1V5.2" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" />
      <path d="M6.9 7.5v5.6M9 7.5v5.6M11.1 7.5v5.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="square" />
    </svg>
  );
}

export function AccentsView({ onOpenGlyph }: AccentsViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");

  const visibleRows = useMemo(() => {
    const q = showFilter ? filter.trim().toLowerCase() : "";
    if (!q) return DIACRITIC_ROWS;
    return DIACRITIC_ROWS.filter(
      (r) =>
        r.char.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.recipe.toLowerCase().includes(q)
    );
  }, [filter, showFilter]);

  const handleBuildAll = () => {
    const res = buildAllComposites(project);
    if (res.built.length > 0) {
      dispatch({ type: "COMMIT_PROJECT", project: res.project });
    }
  };

  const handleDelete = (name: string) => {
    if (!project.glyphs[name]) return;
    const nextGlyphs = { ...project.glyphs };
    delete nextGlyphs[name];
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, glyphs: nextGlyphs }
    });
    if (isRunningInIllustrator()) {
      deleteGlyphArtboardInIllustrator({ glyphName: name }).catch(() => {});
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      {showFilter && (
        <div
          className="ai-kern-filter-wrap"
          style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 10px 6px 10px" }}
        >
          <input
            className="ai-kern-filter-input"
            autoFocus
            style={{ flex: 1, minWidth: 0 }}
            placeholder="Filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilter("");
                setShowFilter(false);
              }
            }}
          />
        </div>
      )}

      {/* Dense Flat Box-Grid List (matching Kerning) */}
      <div className="ai-kern-list">
        {visibleRows.map((row) => {
          const g = project.glyphs[row.name];
          const drawn = Boolean(
            g && (g.contours.length > 0 || (g.components?.length ?? 0) > 0)
          );
          const isSelected = selectedGlyphName === row.name;
          return (
            <div
              key={row.name}
              className={`ai-kern-row ${isSelected ? "is-selected" : ""}`}
              onClick={() => onOpenGlyph(row.name, row.char, row.unicode)}
            >
              <button
                className="ai-kern-plus"
                title={`Open '${row.name}' artboard`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenGlyph(row.name, row.char, row.unicode);
                }}
              >
                +
              </button>
              <div className="ai-kern-chip" title={row.name}>
                {row.char}
              </div>
              <div className="ai-kern-chip" style={{ color: "#b5b5b5", fontSize: 10 }}>
                {row.recipe}
              </div>
              <div
                className="ai-kern-chip"
                style={{
                  color: drawn ? "#ececec" : "#8e8e8e",
                  fontSize: 10
                }}
              >
                {drawn ? "ready" : "empty"}
              </div>
              <button
                className="ai-kern-trash"
                title={`Delete '${row.name}' artboard`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete(row.name);
                }}
              >
                <TrashIcon />
              </button>
            </div>
          );
        })}
      </div>

      {/* Uniform 26px Native Footer (Filter + Build All) */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Filter Diacritics"
          aria-label="Filter"
          onClick={() =>
            setShowFilter((v) => {
              if (v) setFilter("");
              return !v;
            })
          }
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="7" cy="7" r="4.3" />
            <line x1="10.3" y1="10.3" x2="13.5" y2="13.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Build All Accented Composites"
          aria-label="Build All"
          onClick={handleBuildAll}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 3V13M3 8H13" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
