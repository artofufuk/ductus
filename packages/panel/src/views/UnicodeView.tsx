import React, { useMemo, useState } from "react";
import { codepointForGlyphName } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

interface UnicodeViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

function formatHex(cp: number | null): string {
  if (cp === null || cp === undefined) return "";
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

export function UnicodeView({ onOpenGlyph }: UnicodeViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [editingName, setEditingName] = useState<string | null>(null);
  const [draftHex, setDraftHex] = useState("");

  const addedGlyphs = useMemo(() => {
    const q = showFilter ? filter.trim().toLowerCase() : "";
    return Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space")
      .sort((a, b) => {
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
  }, [project.glyphs, filter, showFilter]);

  const commitUnicode = (glyphName: string, raw: string) => {
    setEditingName(null);
    const glyph = project.glyphs[glyphName];
    if (!glyph) return;
    const cleaned = raw.trim().replace(/^U\+/i, "").replace(/^0x/i, "");
    if (!cleaned) {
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
            placeholder="Filter glyph or U+..."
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

      <div className="ai-kern-list">
        {addedGlyphs.length === 0 ? (
          <div className="ai-empty-note">
            Added glyphs and their Unicode codepoints will appear here.
          </div>
        ) : (
          addedGlyphs.map((g) => {
            const ch =
              g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name);
            const isSelected = selectedGlyphName === g.name;
            const isEditing = editingName === g.name;
            return (
              <div
                key={g.name}
                className={`ai-kern-row ${isSelected ? "is-selected" : ""}`}
                style={{ gridTemplateColumns: "28px minmax(0, 1fr) 68px" }}
                onClick={() => onOpenGlyph(g.name, ch, g.unicode)}
                title={`${g.name} · ${formatHex(g.unicode) || "Unencoded"}`}
              >
                <div className="ai-kern-chip" style={{ fontWeight: 500 }}>
                  {ch}
                </div>
                <div
                  className="ai-kern-chip"
                  style={{ justifyContent: "flex-start", padding: "0 6px", color: "#d4d4d4" }}
                >
                  {g.name}
                </div>
                {isEditing ? (
                  <input
                    className="ai-kern-val ai-mono"
                    style={{ fontSize: 10 }}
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
                  <button
                    type="button"
                    className="ai-kern-chip ai-mono"
                    style={{
                      fontSize: 10,
                      color: g.unicode !== null ? "#e4e4e4" : "#888888",
                      cursor: "text"
                    }}
                    title="Click to edit Unicode hex"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingName(g.name);
                      setDraftHex(formatHex(g.unicode));
                    }}
                  >
                    {formatHex(g.unicode) || "—"}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      <footer className="ai-native-footer">
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Filter Added Glyphs"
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
          title="Auto-Assign Missing Unicode Codepoints"
          aria-label="Auto-Assign Unicode"
          onClick={handleAutoAssignAll}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
