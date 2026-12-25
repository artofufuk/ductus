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

function FilterIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="7" cy="7" r="4.3" />
      <line x1="10.3" y1="10.3" x2="13.5" y2="13.5" />
    </svg>
  );
}

export function AlternatesView({ onOpenGlyph }: AlternatesViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [newTag, setNewTag] = useState("liga");
  const [newInput, setNewInput] = useState("");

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
      if ((g.name.includes(".") || g.name.includes("_")) && !map.has(g.name)) {
        if (g.name.includes(".")) {
          const [base, ext] = g.name.split(".");
          map.set(g.name, {
            tag: ext || "ss01",
            input: base,
            target: g.name,
            label: g.name,
            unicode: g.unicode
          });
        } else {
          map.set(g.name, {
            tag: "liga",
            input: g.name.split("_").join(" "),
            target: g.name,
            label: g.name.replace(/_/g, ""),
            unicode: g.unicode
          });
        }
      }
    }
    const q = showFilter ? filter.trim().toLowerCase() : "";
    return Array.from(map.values()).filter(
      (r) =>
        !q ||
        r.tag.toLowerCase().includes(q) ||
        r.input.toLowerCase().includes(q) ||
        r.target.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q)
    );
  }, [filter, showFilter, project.glyphs]);

  const handleOpenRow = (row: FeatureRow) => {
    if (!isRuleActive(row)) toggleRule(row);
    onOpenGlyph(row.target, row.label, row.unicode);
  };

  const derivedTarget = useMemo(() => {
    const tokens = newInput.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return "";
    const tag = newTag.trim() || "liga";
    if (tokens.length > 1) return tokens.join("_");
    return `${tokens[0]}.${tag}`;
  }, [newInput, newTag]);

  const handleAddRule = () => {
    const tokens = newInput.trim().split(/\s+/).filter(Boolean);
    const tag = newTag.trim() || (tokens.length > 1 ? "liga" : "ss01");
    if (tokens.length === 0 || !derivedTarget) return;
    const row: FeatureRow = {
      tag,
      input: tokens.join(" "),
      target: derivedTarget,
      label: tokens.length > 1 ? tokens.join("") : derivedTarget,
      unicode: null
    };
    handleOpenRow(row);
    setNewInput("");
    setShowAddRow(false);
  };

  const toggleFilterBar = () => {
    setShowFilter((v) => {
      if (v) setFilter("");
      return !v;
    });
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

      {showAddRow && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "46px minmax(0, 1fr) minmax(0, 1fr)",
            gap: 6,
            padding: "8px 10px 8px 10px",
            borderBottom: "1px solid var(--ai-border)",
            alignItems: "center"
          }}
        >
          <input
            className="ai-kern-val ai-mono"
            placeholder="liga"
            title="Feature tag (liga, dlig, ss01...)"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddRule();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <input
            className="ai-kern-val"
            autoFocus
            placeholder="f i  or  A"
            title="Input glyph sequence (press Enter to create)"
            value={newInput}
            onChange={(e) => setNewInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddRule();
              if (e.key === "Escape") setShowAddRow(false);
            }}
          />
          <button
            type="button"
            className="ai-kern-chip ai-mono"
            style={{
              fontSize: 10,
              cursor: derivedTarget ? "pointer" : "default",
              color: derivedTarget ? "#ffffff" : "#8e8e8e"
            }}
            onClick={handleAddRule}
            title="Click or press Enter to create artboard & rule"
          >
            {derivedTarget || "target"}
          </button>
        </div>
      )}

      {/* Clean Flat Box-Grid List (no checkboxes — click row to activate & open artboard) */}
      <div className="ai-kern-list">
        {rows.map((row) => {
          const active = isRuleActive(row);
          const isSelected = selectedGlyphName === row.target;
          return (
            <div
              key={row.target}
              className={`ai-kern-row ${isSelected ? "is-selected" : ""} ${active ? "is-active" : "is-muted"}`}
              style={{ gridTemplateColumns: "46px minmax(0, 1fr) minmax(0, 1fr)" }}
              onClick={() => handleOpenRow(row)}
              title={`Click to open '${row.target}' artboard (${row.tag})`}
            >
              <div className="ai-kern-chip ai-mono" style={{ fontSize: 10 }}>
                {row.tag}
              </div>
              <div className="ai-kern-chip">{row.input}</div>
              <div className="ai-kern-chip">{row.label}</div>
            </div>
          );
        })}
      </div>

      {/* Uniform 26px Native Footer (Filter + Add) */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Filter Ligatures & Alternates"
          aria-label="Filter"
          onClick={toggleFilterBar}
        >
          <FilterIcon />
        </button>
        <button
          type="button"
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          title="Add Ligature or Stylistic Alternate"
          aria-label="Add Rule"
          onClick={() => setShowAddRow((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <line x1="8" y1="3" x2="8" y2="13" />
            <line x1="3" y1="8" x2="13" y2="8" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
