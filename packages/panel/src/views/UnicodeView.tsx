import { codepointText, commitUnicode } from "../lib/codepoints";
import { highlightText } from "../lib/highlight";
import { useMemo, useState } from "react";
import { Windowed } from "../components/Windowed";
import { Icon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { codepointForGlyphName } from "@ductus/font-engine";
import { copyText } from "../lib/clipboard";
import { useDeleteLetters } from "../lib/use-delete-letters";
import { useStudio } from "../state/project-store";

interface UnicodeViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

export function UnicodeView({ onOpenGlyph }: UnicodeViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [sortByName, setSortByName] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [draftHex, setDraftHex] = useState("");

  const activeQuery = showFilter ? filter.trim() : "";

  const addedGlyphs = useMemo(() => {
    const q = activeQuery.toLowerCase();
    return Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space")
      .sort((a, b) => {
        if (sortByName) return a.name.localeCompare(b.name);
        const ua = a.unicode ?? 0x10ffff;
        const ub = b.unicode ?? 0x10ffff;
        if (ua !== ub) return ua - ub;
        return a.name.localeCompare(b.name);
      })
      .filter((g) => {
        if (!q) return true;
        const hex = codepointText(g.unicode).toLowerCase();
        const ch = (g.character ?? "").toLowerCase();
        return g.name.toLowerCase().includes(q) || hex.includes(q) || ch.includes(q);
      });
  }, [project.glyphs, activeQuery, sortByName]);

  const finishEdit = (glyphName: string) => {
    setEditingName(null);
    commitUnicode(project, glyphName, draftHex, dispatch);
  };

  const handleAutoAssignAll = () => {
    let changed = 0;
    const nextGlyphs = { ...project.glyphs };
    for (const [name, g] of Object.entries(nextGlyphs)) {
      if (name === ".notdef" || name === "space") continue;
      if (g.unicode === null) {
        const cp = codepointForGlyphName(name);
        if (cp !== null) {
          nextGlyphs[name] = {
            ...g,
            unicode: cp,
            character: String.fromCodePoint(cp)
          };
          changed++;
        }
      }
    }
    if (changed > 0) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: { ...project, glyphs: nextGlyphs },
        message: `Assigned Unicode to ${changed} glyph(s)`
      });
    }
  };

  const handleCopyTable = () => {
    const text = addedGlyphs
      .map((g) => `${codepointText(g.unicode)}\t${g.name}`)
      .join("\n");
    void copyText(text, "Copied Unicode table").then((message) => dispatch({ type: "SET_STATUS", message }));
  };

  const deleteLetters = useDeleteLetters();
  const handleDeleteSelected = () => {
    if (project.glyphs[selectedGlyphName] && selectedGlyphName !== ".notdef" && selectedGlyphName !== "space") void deleteLetters([selectedGlyphName]);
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
            placeholder="Search glyph or U+..."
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

      {/* Full-Bleed IDE / Terminal Unicode View */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          {addedGlyphs.length === 0 ? (
            <div className="ai-empty-note" style={{ fontFamily: "inherit", paddingLeft: 28 }}>
              No glyphs added yet.
            </div>
          ) : (
            <Windowed items={addedGlyphs}>{(g, idx) => {
              const ch =
                g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name);
              const hex = codepointText(g.unicode);
              const isSelected = selectedGlyphName === g.name;
              const isEditing = editingName === g.name;
              return (
                <div
                  key={g.name}
                  className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                  onClick={() => onOpenGlyph(g.name, ch, g.unicode)}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span className="ai-term-label">{highlightText(ch, activeQuery)}</span>
                  {isEditing ? (
                    <input
                      className="ai-term-edit ai-mono"
                      autoFocus
                      value={draftHex}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setDraftHex(e.target.value)}
                      onBlur={() => finishEdit(g.name)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") finishEdit(g.name);
                        if (e.key === "Escape") setEditingName(null);
                      }}
                    />
                  ) : (
                    <span
                      className="ai-term-hex"
                      title="Click to edit Unicode codepoint"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingName(g.name);
                        setDraftHex(g.unicode !== null ? hex : "");
                      }}
                    >
                      {highlightText(hex, activeQuery)}
                    </span>
                  )}
                </div>
              );
            }}</Windowed>
          )}
        </div>
      </div>

      {/* Rich Uniform 26px Footer */}
      <ToolbarFooter>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Search Unicode List"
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
          className={`ai-flat-icon-btn ${sortByName ? "is-active" : ""}`}
          title={sortByName ? "Sorted by Name (click for Unicode order)" : "Sorted by Unicode (click for Name order)"}
          aria-label="Sort Order"
          onClick={() => setSortByName((v) => !v)}
        >
          <Icon name="sort" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Assign Missing Unicode Codepoints"
          aria-label="Auto-Assign Unicode"
          onClick={handleAutoAssignAll}
        >
          <Icon name="unicode" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Unicode Mapping Table"
          aria-label="Copy Table"
          onClick={handleCopyTable}
        >
          <Icon name="copy" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Delete Selected Glyph Artboard"
          aria-label="Delete Glyph"
          disabled={!selectedGlyphName || !project.glyphs[selectedGlyphName]}
          onClick={handleDeleteSelected}
        >
          <Icon name="trash" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
