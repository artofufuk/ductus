import { showAlert } from "../lib/alert";
import { highlightText } from "../lib/highlight";
import { useEffect, useMemo, useState } from "react";
import type { QADiagnostic } from "@ductus/shared";
import { Windowed } from "../components/Windowed";
import { Icon, SeverityIcon } from "../components/Icons";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { diagnosticErrorCode } from "../lib/diagnostic-codes";
import { useFindings } from "../lib/outlines";
import { canFix, fixWarnings, warningLetter } from "../lib/warnings";
import { copyText } from "../lib/clipboard";
import { useStudio } from "../state/project-store";

interface DiagnosticsViewProps {
  onSelectGlyph: (name: string) => void;
}

const advice: Record<QADiagnostic["code"], string> = {
  OPEN_CONTOUR: "The path has two loose ends. Check their positions before joining them.",
  WRONG_WINDING: "The path direction can affect filled areas and holes. Check the fill and reverse the affected contour if needed.",
  MISSING_EXTREMA: "A curve reaches an outermost point between nodes. Consider adding a node there while preserving the curve.",
  ZERO_LENGTH_SEGMENT: "Two points may overlap. Check the handles before removing a duplicate.",
  NEGATIVE_ADVANCE: "The next glyph starts behind this one. Check the advance width in Metrics.",
  MASTER_CONTOUR_MISMATCH: "Compare the number and order of paths across masters before interpolating.",
  MASTER_NODE_MISMATCH: "Corresponding paths need matching point counts. Compare the same contour across masters.",
  MASTER_SEGMENT_MISMATCH: "Compare straight and curved segments and the starting point across masters.",
  MASTER_ANCHOR_MISMATCH: "Compare the anchor names across masters and add any missing anchors.",
  MISSING_COMPONENT_BASE: "A linked part is unavailable. Restore its source glyph or update the component reference.",
  SELF_INTERSECTION: "The outline crosses itself. Zoom in and check whether the overlap is intentional.",
  OFF_GRID: "A coordinate falls between grid positions. Check the intended shape before rounding.",
  EMPTY_GLYPH: "Check whether this glyph should have a drawing. Spaces may be empty.",
  KINK: "Check the handles on both sides of the point. Align them if the curve should be smooth.",
  LONG_HANDLE: "A long curve handle can cause a bulge. Inspect the curve before shortening it.",
  MASTER_KINK: "Preview intermediate styles and compare corresponding handle directions across masters.",
  SMART_MISMATCH: "Check the smart component sources and their compatibility across variations.",
  DUPLICATE_UNICODE: "Multiple glyphs share a character code. Check which glyph should own it before changing the mapping."
};

function explainIssue(issue: QADiagnostic) {
  const location = [
    issue.glyphName,
    issue.contourIndex != null && issue.contourIndex >= 0 ? `Contour ${issue.contourIndex + 1}` : "",
    issue.nodeIndex != null && issue.nodeIndex >= 0 ? `Node ${issue.nodeIndex + 1}` : ""
  ].filter(Boolean).join(" · ");
  const level = issue.severity === "error" ? "Error" : issue.severity === "warning" ? "Warning" : "Info";
  return showAlert(
    [level, location].filter(Boolean).join(" — "),
    [issue.message, advice[issue.code], diagnosticErrorCode(issue.code, issue.severity)].join("\n\n"),
    issue.severity === "error"
  );
}

const MIN_IDE_LINES = 26;

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

export function DiagnosticsView({ onSelectGlyph }: DiagnosticsViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [chosen, setChosen] = useState<QADiagnostic | null>(null);
  useEffect(() => setChosen(null), [state.openedFonts]);

  const { findings, isCurrent } = useFindings(project, state.openedFonts);
  const issues = useMemo(() => {
    if (!findings) return [];
    const raw = findings.filter((i) => i.code !== "EMPTY_GLYPH");
    return raw.sort(
      (a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3)
    );
  }, [findings]);

  const activeQuery = showFilter ? filter.trim() : "";

  const items = useMemo(() => {
    const q = activeQuery.toLowerCase();
    if (!q) return issues;
    return issues.filter((i) => {
      const errCode = diagnosticErrorCode(i.code, i.severity).toLowerCase();
      return (
        errCode.includes(q) ||
        (i.glyphName ?? "").toLowerCase().includes(q) ||
        warningLetter(project, i).toLowerCase().includes(q) ||
        i.code.toLowerCase().includes(q) ||
        i.message.toLowerCase().includes(q) ||
        i.severity.toLowerCase().includes(q)
      );
    });
  }, [issues, activeQuery, project]);

  const selected = chosen && items.find((item) =>
    item.glyphName === chosen.glyphName && item.code === chosen.code &&
    item.contourIndex === chosen.contourIndex && item.nodeIndex === chosen.nodeIndex
  );
  useEffect(() => {
    if (chosen && !selected) setChosen(null);
  }, [chosen, selected]);

  const handleCopyLog = () => {
    const lines =
      items.length === 0
        ? ["[OK] 0 problems detected"]
        : items.map(
            (i, idx) =>
              `${idx + 1}\t${diagnosticErrorCode(i.code, i.severity)}\t${i.glyphName ?? ""}\t${i.message}`
          );
    void copyText(lines.join("\n"), "Copied diagnostics log").then((message) => dispatch({ type: "SET_STATUS", message }));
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
            placeholder="Code (W101) or words…"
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
                {findings ? "0 problems detected" : "Checking outlines…"}
              </span>
            </div>
          ) : (
            <Windowed items={items}>{(issue, idx) => {
              const errCode = diagnosticErrorCode(issue.code, issue.severity);
              const isSelected = selected === issue;
              return (
                <div
                  key={`${issue.code}-${issue.glyphName ?? idx}-${idx}`}
                  className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                  style={{
                    gridTemplateColumns: "25px 20px 38px 34px minmax(0, 1fr)",
                    paddingRight: 8
                  }}
                  onClick={() => {
                    setChosen(issue);
                    void explainIssue(issue);
                    if (issue.glyphName && project.glyphs[issue.glyphName]) {
                      onSelectGlyph(issue.glyphName);
                    }
                  }}
                  title={`[${errCode}] ${issue.glyphName ? issue.glyphName + " · " : ""}${issue.message}`}
                >
                  <span className="ai-term-ln">{idx + 1}</span>
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      alignSelf: "stretch",
                      justifyContent: "center",
                      // The triangle stands on the line of the text
                      padding: "0 0 2px 4px"
                    }}
                  >
                    <SeverityIcon severity={issue.severity} width={12} height={11} label={issue.severity} />
                  </span>
                  <span
                    className={`ai-term-label ai-severity is-${issue.severity}`}
                    style={{
                      paddingLeft: 3,
                      paddingRight: 3,
                      fontWeight: 600,
                      fontSize: 10
                    }}
                  >
                    {highlightText(errCode, activeQuery)}
                  </span>
                  <span className="ai-term-label" title={issue.glyphName} style={{ padding: "0 2px", fontWeight: 600 }}>
                    {highlightText(warningLetter(project, issue), activeQuery)}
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
            }}</Windowed>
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
          disabled={!isCurrent || !selected || !canFix(selected) || !project.glyphs[selected.glyphName]}
          onClick={() => selected && fixWarnings(project, [selected], dispatch)}
        >
          <Icon name="check" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Auto-Fix All Glyphs (Winding, Extrema, Grid)"
          aria-label="Auto-Fix All"
          disabled={!isCurrent || !issues.some(canFix)}
          onClick={() => fixWarnings(project, issues, dispatch)}
        >
          <Icon name="checkAll" />
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Copy Diagnostics Log"
          aria-label="Copy Log"
          disabled={!isCurrent}
          onClick={handleCopyLog}
        >
          <Icon name="copy" />
        </button>
      </ToolbarFooter>
    </div>
  );
}
