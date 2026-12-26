import React, { useMemo, useState } from "react";
import { Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { buildAllComposites } from "@ductus/font-engine";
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

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="ai-fea-match">
        {p}
      </mark>
    ) : (
      <React.Fragment key={i}>{p}</React.Fragment>
    )
  );
}

export function AccentsView({ onOpenGlyph }: AccentsViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");

  const activeQuery = showFilter ? filter.trim() : "";

  const visibleRows = useMemo(() => {
    const q = activeQuery.toLowerCase();
    if (!q) return DIACRITIC_ROWS;
    return DIACRITIC_ROWS.filter(
      (r) =>
        r.char.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.recipe.toLowerCase().includes(q)
    );
  }, [activeQuery]);

  const handleBuildAll = () => {
    const res = buildAllComposites(project);
    if (res.built.length > 0) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: res.project,
        message: `Built ${res.built.length} composite(s)`
      });
    }
  };

  const handleCopyRecipes = () => {
    const text = DIACRITIC_ROWS.map((r) => `${r.name}\t${r.recipe}`).join("\n");
    try {
      navigator.clipboard?.writeText(text).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied diacritic recipes" });
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      {showFilter && (
        <div
          className="ai-kern-filter-wrap"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "7px 8px",
            borderBottom: "1px solid var(--ai-border)"
          }}
        >
          <input
            className="ai-kern-filter-input"
            autoFocus
            style={{ flex: 1, minWidth: 0 }}
            placeholder="Search diacritic or recipe..."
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

      {/* Full-Bleed IDE / Terminal Diacritics List */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          {visibleRows.map((row, idx) => {
            const g = project.glyphs[row.name];
            const drawn = Boolean(
              g && (g.contours.length > 0 || (g.components?.length ?? 0) > 0)
            );
            const isSelected = selectedGlyphName === row.name;
            return (
              <div
                key={row.name}
                className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                style={{ gridTemplateColumns: "25px minmax(0, 1fr)" }}
                onClick={() => onOpenGlyph(row.name, row.char, row.unicode)}
                title={`${row.name} (${row.recipe}) — click to open artboard`}
              >
                <span className="ai-term-ln">{idx + 1}</span>
                <span
                  className="ai-term-label"
                  style={{ color: drawn || isSelected ? "var(--ink-ff)" : "var(--ink-d0)" }}
                >
                  {highlightText(row.name, activeQuery)}
                </span>
              </div>
            );
          })}
          {Array.from(
            { length: Math.max(0, 26 - visibleRows.length) },
            (_, i) => (
              <div
                key={`acc-empty-${i}`}
                className="ai-term-row"
                style={{
                  gridTemplateColumns: "25px minmax(0, 1fr)",
                  cursor: "default",
                  pointerEvents: "none"
                }}
              >
                <span className="ai-term-ln">{visibleRows.length + i + 1}</span>
                <span className="ai-term-label" />
              </div>
            )
          )}
        </div>
      </div>

      {/* Uniform 26px Native Footer (Filter + Copy + Build All) */}
      <ToolbarFooter>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Search Diacritics"
          aria-label="Filter"
          onClick={() =>
            setShowFilter((v) => {
              if (v) setFilter("");
              return !v;
            })
          }
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Diacritic Recipes"
          aria-label="Copy Recipes"
          onClick={handleCopyRecipes}
        >
          <Icon name="copy" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Build All Accented Composites"
          aria-label="Build All"
          onClick={handleBuildAll}
        >
          <Icon name="plus" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
