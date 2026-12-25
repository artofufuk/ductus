import React, { useMemo, useState } from "react";
import {
  addExtremes,
  auditProject,
  correctDirection,
  roundContours
} from "@ductus/font-engine";
import { updateActiveGlyphLayer, useStudio } from "../state/project-store";

interface DiagnosticsViewProps {
  onSelectGlyph: (name: string) => void;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const parts = text.split(new RegExp(`(${escapeRegExp(q)})`, "gi"));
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

function SeverityIcon({ severity }: { severity: "error" | "warning" | "info" }) {
  if (severity === "error") {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" aria-label="Error">
        <circle cx="8" cy="8" r="6.5" fill="#e5534b" />
        <rect x="7.2" y="4.2" width="1.6" height="4.8" rx="0.6" fill="#ffffff" />
        <circle cx="8" cy="11.2" r="0.95" fill="#ffffff" />
      </svg>
    );
  }
  if (severity === "warning") {
    return (
      <svg width="13" height="12" viewBox="0 0 16 14" aria-label="Warning">
        <path
          d="M7.15 1.15a1 1 0 0 1 1.7 0l6.25 10.9A1 1 0 0 1 14.25 13.5H1.75a1 1 0 0 1-.85-1.45L7.15 1.15Z"
          fill="#f5a623"
        />
        <rect x="7.25" y="4.8" width="1.5" height="4.4" rx="0.6" fill="#232323" />
        <circle cx="8" cy="11.1" r="0.9" fill="#232323" />
      </svg>
    );
  }
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-label="Info">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="#8a8a8a" strokeWidth="1.3" />
      <rect x="7.3" y="6.8" width="1.4" height="4.4" rx="0.5" fill="#9a9a9a" />
      <circle cx="8" cy="4.7" r="0.85" fill="#9a9a9a" />
    </svg>
  );
}

function fixHintForCode(code: string): string {
  switch (code) {
    case "OPEN_CONTOUR":
      return "Close this path in Illustrator (Cmd+J) so the font compiler can export it.";
    case "WRONG_WINDING":
      return "Click Fix below to reverse contour direction (CW outer / CCW inner).";
    case "MISSING_EXTREMA":
      return "Click Fix below to insert horizontal/vertical extrema nodes.";
    case "OFF_GRID":
      return "Click Fix below to snap coordinates to integer UPM grid.";
    case "SELF_INTERSECTION":
      return "Remove overlapping path segments in Illustrator (Pathfinder → Unite).";
    case "ZERO_LENGTH_SEGMENT":
      return "Remove duplicate coincident anchor points on this contour.";
    case "NEGATIVE_ADVANCE":
      return "Increase advance width (W) in Spacing to >= 0.";
    default:
      return "Inspect this glyph and run Auto-Fix if applicable.";
  }
}

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

export function DiagnosticsView({ onSelectGlyph }: DiagnosticsViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);

  const issues = useMemo(() => {
    const raw = auditProject(project).filter((i) => i.code !== "EMPTY_GLYPH");
    return [...raw].sort(
      (a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3)
    );
  }, [project]);

  const activeQuery = showFilter ? filter.trim() : "";

  const items = useMemo(() => {
    const q = activeQuery.toLowerCase();
    if (!q) return issues;
    return issues.filter(
      (i) =>
        (i.glyphName ?? "font").toLowerCase().includes(q) ||
        i.code.toLowerCase().includes(q) ||
        i.message.toLowerCase().includes(q) ||
        i.severity.toLowerCase().includes(q)
    );
  }, [issues, activeQuery]);

  const handleFixSelected = () => {
    const targetName = items[selectedIdx]?.glyphName ?? selectedGlyphName;
    if (!targetName || !project.glyphs[targetName]) return;
    const next = updateActiveGlyphLayer(project, targetName, (layer) => {
      if (layer.contours.length === 0) return layer;
      return {
        ...layer,
        contours: roundContours(addExtremes(correctDirection(layer.contours)))
      };
    });
    dispatch({
      type: "COMMIT_PROJECT",
      project: next,
      message: `Fixed geometry on '${targetName}'`
    });
  };

  const handleFixAll = () => {
    let next = project;
    let fixed = 0;
    for (const g of Object.values(project.glyphs)) {
      if (g.name === ".notdef" || g.name === "space") continue;
      if (g.contours.length === 0) continue;
      next = updateActiveGlyphLayer(next, g.name, (layer) => ({
        ...layer,
        contours: roundContours(addExtremes(correctDirection(layer.contours)))
      }));
      fixed++;
    }
    if (fixed > 0) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: next,
        message: `Auto-fixed ${fixed} glyph(s)`
      });
    }
  };

  const handleCopyLog = () => {
    const lines =
      items.length === 0
        ? ["[OK] 0 problems detected"]
        : items.map(
            (i, idx) =>
              `${idx + 1}\t[${i.severity.toUpperCase()}]\t${i.glyphName ?? "Font"}\t${i.code}\t${i.message}`
          );
    try {
      navigator.clipboard?.writeText(lines.join("\n")).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied diagnostics log" });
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
            placeholder="Filter diagnostics (glyph, code, message)..."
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

      {/* Full-Bleed IDE / Terminal Problems Log */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div
          className="ai-term-box ai-term-box--right-gutter ai-mono"
          style={{ ["--rg-w" as string]: "28px" }}
        >
          {items.length === 0 ? (
            <div
              className="ai-term-row"
              style={{
                gridTemplateColumns: "25px minmax(0, 1fr) 29px",
                paddingRight: 0,
                cursor: "default"
              }}
            >
              <span className="ai-term-ln">1</span>
              <span className="ai-term-label" style={{ color: "#989898" }}>
                0 problems detected
              </span>
              <span className="ai-term-rg" style={{ color: "#7cc68d", fontSize: 9.5 }}>
                OK
              </span>
            </div>
          ) : (
            items.map((issue, idx) => {
              const glyphLabel = issue.glyphName ?? "Font";
              const rowKey = `${issue.code}-${glyphLabel}-${idx}`;
              const isSelected = selectedIdx === idx;
              const isExpanded = expandedKey === rowKey || (expandedKey === null && idx === 0);
              return (
                <React.Fragment key={rowKey}>
                  <div
                    className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                    style={{
                      gridTemplateColumns: "25px 46px minmax(0, 1fr) 29px",
                      paddingRight: 0
                    }}
                    onClick={() => {
                      setSelectedIdx(idx);
                      setExpandedKey((prev) => (prev === rowKey ? "__none__" : rowKey));
                      if (issue.glyphName && project.glyphs[issue.glyphName]) {
                        onSelectGlyph(issue.glyphName);
                      }
                    }}
                    title={`[${issue.code}] ${glyphLabel}: ${issue.message}`}
                  >
                    <span className="ai-term-ln">{idx + 1}</span>
                    <span
                      className="ai-term-label"
                      style={{
                        paddingLeft: 7,
                        paddingRight: 4,
                        color: isSelected ? "#ffffff" : "#e4e4e4",
                        fontWeight: 600
                      }}
                    >
                      {highlightText(glyphLabel, activeQuery)}
                    </span>
                    <span
                      className="ai-term-label"
                      style={{
                        paddingLeft: 2,
                        color:
                          issue.severity === "error"
                            ? "#ff9b96"
                            : issue.severity === "warning"
                              ? "#f6c978"
                              : "#bdbdbd"
                      }}
                    >
                      {highlightText(issue.code, activeQuery)}
                    </span>
                    <span
                      className="ai-term-rg"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center"
                      }}
                    >
                      <SeverityIcon severity={issue.severity} />
                    </span>
                  </div>

                  {isExpanded && (
                    <div
                      style={{
                        marginLeft: 25,
                        marginRight: 29,
                        padding: "5px 8px 7px 8px",
                        background: "#333333",
                        borderTop: "1px solid #454545",
                        borderBottom: "1px solid #454545",
                        fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
                        fontSize: 10.5,
                        lineHeight: 1.45,
                        color: "#e6e6e6",
                        whiteSpace: "normal",
                        wordBreak: "break-word"
                      }}
                    >
                      <div style={{ marginBottom: 3 }}>
                        {highlightText(issue.message, activeQuery)}
                      </div>
                      <div style={{ fontSize: 10, color: "#9a9a9a" }}>
                        {fixHintForCode(issue.code)}
                      </div>
                    </div>
                  )}
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>

      {/* Uniform 26px Native Footer (Filter, Fix Selected, Fix All, Copy Log) */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
          title="Filter Diagnostics Log"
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
          title="Auto-Fix Selected Glyph (Winding, Extrema, Grid)"
          aria-label="Auto-Fix Selected"
          disabled={items.length === 0}
          onClick={handleFixSelected}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3,8.5 6.5,12 13,4.5" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Fix All Glyphs (Winding, Extrema, Grid)"
          aria-label="Auto-Fix All"
          disabled={items.length === 0}
          onClick={handleFixAll}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Diagnostics Log"
          aria-label="Copy Log"
          onClick={handleCopyLog}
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
