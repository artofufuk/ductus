import React, { useMemo, useState } from "react";
import { codepointForGlyphName } from "@ductus/font-engine";
import { deleteGlyphArtboardInIllustrator, isRunningInIllustrator } from "../lib/cep";
import { useStudio } from "../state/project-store";

interface UnicodeViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

function formatHex(cp: number | null): string {
  if (cp === null || cp === undefined) return "----";
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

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
        const hex = formatHex(g.unicode).toLowerCase();
        const ch = (g.character ?? "").toLowerCase();
        return g.name.toLowerCase().includes(q) || hex.includes(q) || ch.includes(q);
      });
  }, [project.glyphs, activeQuery, sortByName]);

  const commitUnicode = (glyphName: string, raw: string) => {
    setEditingName(null);
    const glyph = project.glyphs[glyphName];
    if (!glyph) return;
    const cleaned = raw.trim().replace(/^U\+/i, "").replace(/^0x/i, "");
    if (!cleaned || cleaned === "----") {
      if (glyph.unicode !== null) {
        dispatch({
          type: "COMMIT_PROJECT",
          project: {
            ...project,
            glyphs: {
              ...project.glyphs,
              [glyphName]: { ...glyph, unicode: null }
            }
          }
        });
      }
      return;
    }
    if (!/^[0-9a-fA-F]{1,6}$/.test(cleaned)) return;
    const cp = parseInt(cleaned, 16);
    if (Number.isNaN(cp) || cp < 0 || cp > 0x10ffff) return;
    if (cp === glyph.unicode) return;
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        glyphs: {
          ...project.glyphs,
          [glyphName]: {
            ...glyph,
            unicode: cp,
            character: String.fromCodePoint(cp)
          }
        }
      },
      message: `${glyphName} → ${formatHex(cp)}`
    });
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
      .map((g) => `${formatHex(g.unicode)}\t${g.name}`)
      .join("\n");
    try {
      navigator.clipboard?.writeText(text).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied Unicode table" });
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleDeleteSelected = () => {
    if (!selectedGlyphName || !project.glyphs[selectedGlyphName]) return;
    if (selectedGlyphName === ".notdef" || selectedGlyphName === "space") return;
    const nextGlyphs = { ...project.glyphs };
    delete nextGlyphs[selectedGlyphName];
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, glyphs: nextGlyphs },
      message: `Deleted '${selectedGlyphName}'`
    });
    if (isRunningInIllustrator()) {
      deleteGlyphArtboardInIllustrator({ glyphName: selectedGlyphName }).catch(() => {});
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      {showFilter && (
        <div
          className="ai-kern-filter-wrap"
          style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 8px 6px 8px" }}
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

      {/* Unified IDE / Terminal Unicode Box */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          padding: showFilter ? "0 8px 8px 8px" : "8px",
          display: "flex"
        }}
      >
        <div className="ai-term-box ai-mono">
          {addedGlyphs.length === 0 ? (
            <div className="ai-empty-note" style={{ fontFamily: "inherit", paddingLeft: 28 }}>
              No glyphs added yet.
            </div>
          ) : (
            addedGlyphs.map((g, idx) => {
              const ch =
                g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name);
              const label = g.name === ch ? ch : `${ch} ${g.name}`;
              const hex = formatHex(g.unicode);
              const isSelected = selectedGlyphName === g.name;
              const isEditing = editingName === g.name;
              return (
                <div
                  key={g.name}
                  className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                  onClick={() => onOpenGlyph(g.name, ch, g.unicode)}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span className="ai-term-label">{highlightText(label, activeQuery)}</span>
                  {isEditing ? (
                    <input
                      className="ai-term-edit ai-mono"
                      autoFocus
                      value={draftHex}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setDraftHex(e.target.value)}
                      onBlur={() => commitUnicode(g.name, draftHex)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") commitUnicode(g.name, draftHex);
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
            })
          )}
        </div>
      </div>

      {/* Rich Uniform 26px Footer */}
      <footer className="ai-native-footer">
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="7" cy="7" r="4.3" />
            <line x1="10.3" y1="10.3" x2="13.5" y2="13.5" />
          </svg>
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${sortByName ? "is-active" : ""}`}
          title={sortByName ? "Sorted by Name (click for Unicode order)" : "Sorted by Unicode (click for Name order)"}
          aria-label="Sort Order"
          onClick={() => setSortByName((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 3.5 V12.5 M3 10.5 L5 12.5 L7 10.5" />
            <path d="M11 12.5 V3.5 M9 5.5 L11 3.5 L13 5.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Assign Missing Unicode Codepoints"
          aria-label="Auto-Assign Unicode"
          onClick={handleAutoAssignAll}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Unicode Mapping Table"
          aria-label="Copy Table"
          onClick={handleCopyTable}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5.5" y="5.5" width="7.5" height="8" rx="1" />
            <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h1.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Delete Selected Glyph Artboard"
          aria-label="Delete Glyph"
          disabled={!selectedGlyphName || !project.glyphs[selectedGlyphName]}
          onClick={handleDeleteSelected}
        >
          <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6.6 4.8V3.7c0-.9.7-1.5 1.6-1.5h1.6c.9 0 1.6.6 1.6 1.5v1.1" />
            <path d="M3.2 4.9h11.6" />
            <path d="M4.6 5.2v9.2c0 .6.5 1.1 1.1 1.1h6.6c.6 0 1.1-.5 1.1-1.1V5.2" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
