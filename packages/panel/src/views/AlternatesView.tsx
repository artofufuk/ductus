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

export function AlternatesView({ onOpenGlyph }: AlternatesViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [newTag, setNewTag] = useState("liga");
  const [newInput, setNewInput] = useState("");

  const activeQuery = showFilter ? filter.trim() : "";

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
    const q = activeQuery.toLowerCase();
    return Array.from(map.values()).filter(
      (r) =>
        !q ||
        r.tag.toLowerCase().includes(q) ||
        r.input.toLowerCase().includes(q) ||
        r.target.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q)
    );
  }, [activeQuery, project.glyphs]);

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

  const handleEnableStandardLiga = () => {
    let current = project.rawFeaHeader ?? "";
    for (const row of DEFAULT_LIGATURES.filter((r) => r.tag === "liga")) {
      const rule = `sub ${row.input} by ${row.target};`;
      if (!current.includes(rule)) {
        const block = `feature ${row.tag} {\n  ${rule}\n} ${row.tag};`;
        current = current ? `${current.trim()}\n\n${block}` : block;
      }
    }
    dispatch({
      type: "COMMIT_PROJECT",
      project: { ...project, rawFeaHeader: current },
      message: "Enabled standard ligatures"
    });
  };

  const handleCopyFea = () => {
    const text = rows
      .map((r) => `feature ${r.tag} { sub ${r.input} by ${r.target}; } ${r.tag};`)
      .join("\n");
    try {
      navigator.clipboard?.writeText(text).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied ligature rules" });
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
            placeholder="Search ligature or tag..."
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
            padding: "7px 8px",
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

      {/* Full-Bleed IDE / Terminal Ligatures View */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          {rows.map((row, idx) => {
            const active = isRuleActive(row);
            const isSelected = selectedGlyphName === row.target;
            return (
              <div
                key={row.target}
                className={`ai-term-row ${isSelected || active ? "is-selected" : ""}`}
                style={{ gridTemplateColumns: "25px 40px minmax(0, 1fr)" }}
                onClick={() => handleOpenRow(row)}
                title={`sub ${row.input} by ${row.target}; — click to open artboard`}
              >
                <span className="ai-term-ln">{idx + 1}</span>
                <span
                  style={{
                    paddingLeft: 7,
                    fontSize: 10,
                    color: active ? "#ffffff" : "#969696"
                  }}
                >
                  {highlightText(row.tag, activeQuery)}
                </span>
                <span
                  className="ai-term-label"
                  style={{ color: active ? "#ffffff" : "#c8c8c8" }}
                >
                  {highlightText(row.input, activeQuery)}
                </span>
              </div>
            );
          })}
          {Array.from(
            { length: Math.max(0, 26 - rows.length) },
            (_, i) => (
              <div
                key={`alt-empty-${i}`}
                className="ai-term-row"
                style={{
                  gridTemplateColumns: "25px minmax(0, 1fr)",
                  cursor: "default",
                  pointerEvents: "none"
                }}
              >
                <span className="ai-term-ln">{rows.length + i + 1}</span>
                <span className="ai-term-label" />
              </div>
            )
          )}
        </div>
      </div>

      {/* Rich Uniform 26px Footer */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Search Ligatures & Alternates"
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
          className={`ai-flat-icon-btn ${showAddRow ? "is-active" : ""}`}
          title="Add Custom Ligature or Alternate"
          aria-label="Add Rule"
          onClick={() => setShowAddRow((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <line x1="8" y1="3" x2="8" y2="13" />
            <line x1="3" y1="8" x2="13" y2="8" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Enable Standard Ligatures (fi, fl, ff, ffi, ffl)"
          aria-label="Enable Standard"
          onClick={handleEnableStandardLiga}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Ligature FEA Rules"
          aria-label="Copy FEA"
          onClick={handleCopyFea}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5.5" y="5.5" width="7.5" height="8" rx="1" />
            <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h1.5" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
