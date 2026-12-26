import React, { useMemo, useState } from "react";
import { Icon, SeverityIcon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import {
  addExtremes,
  correctDirection,
  roundContours
} from "@ductus/font-engine";
import { diagnosticErrorCode } from "../lib/diagnostic-codes";
import { auditOnce } from "../lib/outlines";
import { changedOutlines, writeOutlinesBack } from "../lib/write-back";
import { updateActiveGlyphLayer, useStudio } from "../state/project-store";

interface DiagnosticsViewProps {
  onSelectGlyph: (name: string) => void;
}

const MIN_IDE_LINES = 26;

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

function SeverityTriangle({ severity }: { severity: "error" | "warning" | "info" }) {
  const fill =
    severity === "error"
      ? "var(--ink-ff)"
      : severity === "warning"
        ? "var(--ink-b4)"
        : "var(--ink-7e)";
  const fg = "#2b2b2b";
  return (
    <SeverityIcon fill={fill} mark={fg} width={12} height={11} label={severity} />
  );
}

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

export function DiagnosticsView({ onSelectGlyph }: DiagnosticsViewProps) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [selectedIdx, setSelectedIdx] = useState<number>(0);

  const issues = useMemo(() => {
    const raw = auditOnce(project).filter((i) => i.code !== "EMPTY_GLYPH");
    return [...raw].sort(
      (a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3)
    );
  }, [project]);

  const activeQuery = showFilter ? filter.trim() : "";

  const items = useMemo(() => {
    const q = activeQuery.toLowerCase();
    if (!q) return issues;
    return issues.filter((i) => {
      const errCode = diagnosticErrorCode(i.code, i.severity).toLowerCase();
      return (
        errCode.includes(q) ||
        (i.glyphName ?? "").toLowerCase().includes(q) ||
        i.code.toLowerCase().includes(q) ||
        i.message.toLowerCase().includes(q) ||
        i.severity.toLowerCase().includes(q)
      );
    });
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
    writeOutlinesBack(next, [targetName]);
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
      writeOutlinesBack(next, changedOutlines(project, next));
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
              `${idx + 1}\t${diagnosticErrorCode(i.code, i.severity)}\t${i.message}`
          );
    try {
      navigator.clipboard?.writeText(lines.join("\n")).catch(() => {});
      dispatch({ type: "SET_STATUS", message: "Copied diagnostics log" });
    } catch {
      // Ignore clipboard errors
    }
  };

  const occupiedCount = Math.max(1, items.length);
  const emptyLineCount = Math.max(0, MIN_IDE_LINES - occupiedCount);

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
            placeholder="Filter by code (E101, W101) or message..."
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

      {/* Full-Bleed IDE / Terminal Problems Log (left triangle icon + error code + message) */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div className="ai-term-box ai-mono">
          {items.length === 0 ? (
            <div
              className="ai-term-row"
              style={{
                gridTemplateColumns: "25px minmax(0, 1fr)",
                cursor: "default"
              }}
            >
              <span className="ai-term-ln">1</span>
              <span className="ai-term-label" style={{ color: "var(--ink-88)" }}>
                0 problems detected
              </span>
            </div>
          ) : (
            items.map((issue, idx) => {
              const errCode = diagnosticErrorCode(issue.code, issue.severity);
              const isSelected = selectedIdx === idx;
              const codeColor =
                issue.severity === "error"
                  ? "var(--ink-ff)"
                  : issue.severity === "warning"
                    ? "var(--ink-cf)"
                    : "var(--ink-9a)";
              return (
                <div
                  key={`${issue.code}-${issue.glyphName ?? idx}-${idx}`}
                  className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                  style={{
                    gridTemplateColumns: "25px 20px 38px minmax(0, 1fr)",
                    paddingRight: 8
                  }}
                  onClick={() => {
                    setSelectedIdx(idx);
                    if (issue.glyphName && project.glyphs[issue.glyphName]) {
                      onSelectGlyph(issue.glyphName);
                    }
                  }}
                  title={`[${errCode}] ${issue.message}`}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      paddingLeft: 4
                    }}
                  >
                    <SeverityTriangle severity={issue.severity} />
                  </span>
                  <span
                    className="ai-term-label"
                    style={{
                      paddingLeft: 3,
                      paddingRight: 3,
                      color: isSelected ? "var(--ink-ff)" : codeColor,
                      fontWeight: 600,
                      fontSize: 10
                    }}
                  >
                    {highlightText(errCode, activeQuery)}
                  </span>
                  <span
                    className="ai-term-label"
                    style={{
                      paddingLeft: 2,
                      color: isSelected ? "var(--ink-ff)" : "var(--ink-d0)"
                    }}
                  >
                    {highlightText(issue.message, activeQuery)}
                  </span>
                </div>
              );
            })
          )}

          {/* Continuous IDE empty numbered rows */}
          {Array.from({ length: emptyLineCount }, (_, i) => (
            <div
              key={`empty-${i}`}
              className="ai-term-row"
              style={{
                gridTemplateColumns: "25px minmax(0, 1fr)",
                cursor: "default",
                pointerEvents: "none"
              }}
            >
              <span className="ai-term-ln">{occupiedCount + i + 1}</span>
              <span className="ai-term-label" />
            </div>
          ))}
        </div>
      </div>

      {/* Uniform 26px Native Footer (Filter, Fix Selected, Fix All, Copy Log) */}
      <ToolbarFooter>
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
          <Icon name="search" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Fix Selected Glyph (Winding, Extrema, Grid)"
          aria-label="Auto-Fix Selected"
          disabled={items.length === 0}
          onClick={handleFixSelected}
        >
          <Icon name="check" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Fix All Glyphs (Winding, Extrema, Grid)"
          aria-label="Auto-Fix All"
          disabled={items.length === 0}
          onClick={handleFixAll}
        >
          <Icon name="checkAll" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Diagnostics Log"
          aria-label="Copy Log"
          onClick={handleCopyLog}
        >
          <Icon name="copy" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
