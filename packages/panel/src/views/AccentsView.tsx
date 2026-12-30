import { highlightText } from "../lib/highlight";
import { useMemo, useState } from "react";
import { Icon } from "../components/Icons";
import { ListRow } from "../components/ListRow";
import { ComponentParts } from "../components/ComponentParts";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { buildAllComposites, DIACRITIC_RECIPES, hasOutline } from "@ductus/font-engine";
import { copyText } from "../lib/clipboard";
import { useStudio } from "../state/project-store";

interface AccentsViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

interface DiacriticRow {
  name: string;
  char: string;
  /** The letter and its marks, as they stand by themselves. */
  parts: string;
  unicode: number;
}

const MARKS: Record<string, string> = {
  gravecomb: "`", acutecomb: "´", circumflexcomb: "ˆ", tildecomb: "˜", dieresiscomb: "¨", ringcomb: "˚", cedillacomb: "¸",
  macroncomb: "¯", brevecomb: "˘", ogonekcomb: "˛", dotaccentcomb: "˙", caroncomb: "ˇ", hungarumlautcomb: "˝", commaaccentcomb: ","
};
/** Letters of Turkish come first, then those of the other languages. */
const FIRST = "ÇĞİÖŞÜçğıöşü";
const rankOf = (char: string) => (FIRST.includes(char) ? FIRST.indexOf(char) : FIRST.length);
const letterOf = (glyph: string) => (glyph === "dotlessi" ? "ı" : glyph === "dotlessj" ? "ȷ" : glyph);

const DIACRITIC_ROWS: DiacriticRow[] = [
  ...DIACRITIC_RECIPES.map(({ name, unicode, base, marks }) => ({
    name,
    unicode,
    char: String.fromCodePoint(unicode),
    parts: [letterOf(base), ...marks.map(({ glyph }) => MARKS[glyph] ?? glyph)].join("  ")
  })),
  { name: "dotlessi", char: "ı", parts: "ı", unicode: 0x0131 }
].sort((a, b) => rankOf(a.char) - rankOf(b.char));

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
        r.parts.toLowerCase().includes(q)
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
    } else {
      dispatch({ type: "SET_STATUS", message: "No new letters built. Check for existing drawings or missing base letters and marks." });
    }
  };

  const handleCopyRecipes = () => {
    const text = DIACRITIC_ROWS.map((r) => `${r.name}\t${r.parts}`).join("\n");
    void copyText(text, "Copied diacritic recipes").then((message) => dispatch({ type: "SET_STATUS", message }));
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
        <div role="listbox" className="ai-term-box ai-mono">
          {(() => {
            const focusIndex = Math.max(0, visibleRows.findIndex((row) => row.name === selectedGlyphName));
            return visibleRows.map((row, idx) => {
              const g = project.glyphs[row.name];
              const drawn = Boolean(
                g && (hasOutline(g) || (g.components?.length ?? 0) > 0)
              );
              const isSelected = selectedGlyphName === row.name;
              return (
                <ListRow
                  key={row.name}
                  selected={isSelected}
                  focusable={idx === focusIndex}
                  style={{ gridTemplateColumns: "25px minmax(0, 1fr) 56px" }}
                  onClick={() => onOpenGlyph(row.name, row.char, row.unicode)}
                  title={`${row.name} — click to open its artboard`}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span
                    className="ai-term-label"
                    style={{ color: drawn || isSelected ? "var(--ink-ff)" : "var(--ink-d0)" }}
                  >
                    {highlightText(row.parts, activeQuery)}
                  </span>
                  <span className="ai-term-result" style={{ color: drawn || isSelected ? "var(--ink-ff)" : "var(--ink-88)" }}>
                    {row.char}
                  </span>
                </ListRow>
              );
            });
          })()}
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

      <ComponentParts project={project} glyphName={selectedGlyphName} onChange={(next, message) => dispatch({ type: "COMMIT_PROJECT", project: next, message })} />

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
