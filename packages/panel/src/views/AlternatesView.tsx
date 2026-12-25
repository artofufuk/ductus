import React, { useMemo, useState } from "react";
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

const DEFAULT_LIGATURES: FeatureRow[] = [
  { tag: "liga", input: "f i", target: "f_i", label: "fi", unicode: 0xfb01 },
  { tag: "liga", input: "f l", target: "f_l", label: "fl", unicode: 0xfb02 },
  { tag: "liga", input: "f f", target: "f_f", label: "ff", unicode: 0xfb00 },
  { tag: "liga", input: "f f i", target: "f_f_i", label: "ffi", unicode: 0xfb03 },
  { tag: "liga", input: "f f l", target: "f_f_l", label: "ffl", unicode: 0xfb04 },
  { tag: "liga", input: "i j", target: "i_j", label: "ij", unicode: 0x0133 },
  { tag: "liga", input: "T h", target: "T_h", label: "Th", unicode: null },
  { tag: "dlig", input: "c t", target: "c_t", label: "ct", unicode: null },
  { tag: "dlig", input: "s t", target: "s_t", label: "st", unicode: 0xfb06 },
  { tag: "dlig", input: "s p", target: "s_p", label: "sp", unicode: null },
  { tag: "dlig", input: "c k", target: "c_k", label: "ck", unicode: null },
  { tag: "dlig", input: "c h", target: "c_h", label: "ch", unicode: null },
  { tag: "calt", input: "hyphen greater", target: "arrowright", label: "→", unicode: 0x2192 },
  { tag: "calt", input: "exclam equal", target: "notequal", label: "≠", unicode: 0x2260 },
  { tag: "calt", input: "period period period", target: "ellipsis", label: "…", unicode: 0x2026 }
];

export function AlternatesView({ onOpenGlyph }: AlternatesViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [filter, setFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [newTag, setNewTag] = useState("ss01");
  const [newInput, setNewInput] = useState("A");

  const isRuleActive = (row: FeatureRow) => {
    const rule = `sub ${row.input} by ${row.target};`;
    return (project.rawFeaHeader ?? "").includes(rule);
  };

  const toggleRule = (row: FeatureRow) => {
    const current = project.rawFeaHeader ?? "";
    const rule = `sub ${row.input} by ${row.target};`;
    if (current.includes(rule)) {
      const escaped = rule.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const nextFea = current
        .replace(new RegExp(`feature ${row.tag}\\s*\\{\\s*${escaped}\\s*\\}\\s*${row.tag};\\n?`, "g"), "")
        .trim();
      dispatch({
        type: "COMMIT_PROJECT",
        project: { ...project, rawFeaHeader: nextFea }
      });
    } else {
      const block = `feature ${row.tag} {\n  ${rule}\n} ${row.tag};`;
      dispatch({
        type: "COMMIT_PROJECT",
        project: {
          ...project,
          rawFeaHeader: current ? `${current.trim()}\n\n${block}` : block
        }
      });
    }
  };

  const rows = useMemo<FeatureRow[]>(() => {
    const map = new Map<string, FeatureRow>();
    for (const r of DEFAULT_LIGATURES) map.set(r.target, r);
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
    if (!isRuleActive(row)) toggleRule(row);
    onOpenGlyph(row.target, row.label, row.unicode);
  };

  const handleAddAlternate = () => {
    const base = newInput.trim();
    const tag = newTag.trim() || "ss01";
    if (!base) return;
    const row: FeatureRow = {
      tag,
      input: base,
      target: `${base}.${tag}`,
      label: `${base}.${tag}`,
      unicode: null
    };
    handleOpenRow(row);
    setShowAddRow(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div
        className="ai-kern-filter-wrap"
        style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 10px 6px 10px" }}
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
          style={{
            display: "grid",
            gridTemplateColumns: "48px 1fr 1fr 22px",
            gap: 6,
            padding: "0 10px 6px 10px",
            borderBottom: "1px solid var(--ai-border)",
            marginBottom: 6,
            alignItems: "center"
          }}
        >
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

      {/* Clean Flat Box-Grid List (no pen or trash clutter — click row to draw artboard) */}
      <div className="ai-kern-list">
        {rows.map((row) => {
          const active = isRuleActive(row);
          const isSelected = selectedGlyphName === row.target;
          return (
            <div
              key={row.target}
              className={`ai-kern-row ${isSelected ? "is-selected" : ""}`}
              style={{ gridTemplateColumns: "16px 46px 1fr 1fr" }}
              onClick={() => handleOpenRow(row)}
              title={`Click to open '${row.target}' artboard`}
            >
              <button
                type="button"
                className="ai-kern-plus"
                title={active ? `Disable ${row.tag} rule` : `Enable ${row.tag} rule`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleRule(row);
                }}
              >
                <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                  <rect
                    x="1.2"
                    y="1.2"
                    width="9.6"
                    height="9.6"
                    rx="1.5"
                    stroke={active ? "#dcdcdc" : "#787878"}
                    strokeWidth="1.15"
                    fill={active ? "#555555" : "transparent"}
                  />
                  {active && (
                    <path
                      d="M3.2 6.2L5.1 8.1L8.8 3.9"
                      stroke="#ffffff"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                </svg>
              </button>
              <div className="ai-kern-chip ai-mono" style={{ fontSize: 10, color: "#b5b5b5" }}>
                {row.tag}
              </div>
              <div className="ai-kern-chip">{row.input}</div>
              <div className="ai-kern-chip">{row.label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
