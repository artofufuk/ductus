import React, { useMemo, useState } from "react";
import { deleteGlyphArtboardInIllustrator, isRunningInIllustrator } from "../lib/cep";
import { useStudio } from "../state/project-store";

interface AlternatesViewProps {
  onOpenGlyph: (name: string, char: string, unicode: number | null) => void;
}

interface FeatureRow {
  tag: string;
  input: string;
  target: string;
  label: string;
  unicode: number | null;
}

const DEFAULT_FEATURES: FeatureRow[] = [
  { tag: "liga", input: "f i", target: "f_i", label: "fi", unicode: 0xfb01 },
  { tag: "liga", input: "f l", target: "f_l", label: "fl", unicode: 0xfb02 },
  { tag: "liga", input: "f f", target: "f_f", label: "ff", unicode: 0xfb00 },
  { tag: "liga", input: "f f i", target: "f_f_i", label: "ffi", unicode: 0xfb03 },
  { tag: "liga", input: "f f l", target: "f_f_l", label: "ffl", unicode: 0xfb04 },
  { tag: "dlig", input: "c t", target: "c_t", label: "ct", unicode: null }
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

export function AlternatesView({ onOpenGlyph }: AlternatesViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [filter, setFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [newTag, setNewTag] = useState("ss01");
  const [newInput, setNewInput] = useState("A");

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

  const rows = useMemo<FeatureRow[]>(() => {
    const map = new Map<string, FeatureRow>();
    for (const r of DEFAULT_FEATURES) map.set(r.target, r);
    for (const g of Object.values(project.glyphs)) {
      if (g.name.includes(".") && !map.has(g.name)) {
        const [base, ext] = g.name.split(".");
        map.set(g.name, {
          tag: ext || "ss01",
          input: base,
          target: g.name,
          label: g.name,
          unicode: g.unicode
        });
      }
    }
    const q = filter.trim().toLowerCase();
    return Array.from(map.values()).filter(
      (r) =>
        !q ||
        r.tag.toLowerCase().includes(q) ||
        r.input.toLowerCase().includes(q) ||
        r.target.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q)
    );
  }, [filter, project.glyphs]);

  const handleOpenRow = (row: FeatureRow) => {
    ensureFeaRule(row.tag, `sub ${row.input} by ${row.target};`);
    onOpenGlyph(row.target, row.label, row.unicode);
  };

  const handleAddAlternate = () => {
    const base = newInput.trim();
    const tag = newTag.trim() || "ss01";
    if (!base) return;
    const target = `${base}.${tag}`;
    ensureFeaRule(tag, `sub ${base} by ${target};`);
    onOpenGlyph(target, target, null);
    setShowAddRow(false);
  };

  const handleDeleteRow = (row: FeatureRow) => {
    const nextGlyphs = { ...project.glyphs };
    delete nextGlyphs[row.target];
    const rule = `sub ${row.input} by ${row.target};`;
    const nextFea = (project.rawFeaHeader ?? "")
      .replace(new RegExp(`feature ${row.tag}\\s*\\{\\s*${rule.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\}\\s*${row.tag};\\n?`, "g"), "")
      .trim();
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, glyphs: nextGlyphs, rawFeaHeader: nextFea }
    });
    if (isRunningInIllustrator()) {
      deleteGlyphArtboardInIllustrator({ glyphName: row.target }).catch(() => {});
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Clean Filter + Add Row (matching Kerning) */}
      <div
        className="ai-kern-filter-wrap"
        style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 10px 6px 10px" }}
      >
        <input
          className="ai-kern-filter-input"
          style={{ flex: 1, minWidth: 0 }}
          placeholder="Filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          style={{ width: 22, height: 22, flexShrink: 0 }}
          title="Add Alternate Rule"
          aria-label="Add Alternate"
          onClick={() => setShowAddRow((v) => !v)}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <line x1="8" y1="3" x2="8" y2="13" />
            <line x1="3" y1="8" x2="13" y2="8" />
          </svg>
        </button>
      </div>

      {showAddRow && (
        <div
          className="ai-kern-row"
          style={{ paddingBottom: 6, borderBottom: "1px solid var(--ai-border)" }}
        >
          <span />
          <input
            className="ai-kern-val"
            placeholder="ss01"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
          />
          <input
            className="ai-kern-val"
            autoFocus
            placeholder="A"
            value={newInput}
            onChange={(e) => setNewInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddAlternate();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <div className="ai-kern-chip" style={{ fontSize: 10, color: "#b5b5b5" }}>
            {newInput || "A"}.{newTag || "ss01"}
          </div>
          <button className="ai-kern-plus" title="Create Alternate" onClick={handleAddAlternate}>
            +
          </button>
        </div>
      )}

      {/* Dense Flat Box-Grid List (matching Kerning) */}
      <div className="ai-kern-list">
        {rows.map((row) => {
          const isSelected = selectedGlyphName === row.target;
          return (
            <div
              key={row.target}
              className={`ai-kern-row ${isSelected ? "is-selected" : ""}`}
              onClick={() => handleOpenRow(row)}
            >
              <button
                className="ai-kern-plus"
                title={`Open '${row.target}' artboard`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenRow(row);
                }}
              >
                +
              </button>
              <div className="ai-kern-chip ai-mono" style={{ fontSize: 10, color: "#b5b5b5" }}>
                {row.tag}
              </div>
              <div className="ai-kern-chip">{row.input}</div>
              <div className="ai-kern-chip">{row.label}</div>
              <button
                className="ai-kern-trash"
                title={`Delete '${row.target}'`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteRow(row);
                }}
              >
                <TrashIcon />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
