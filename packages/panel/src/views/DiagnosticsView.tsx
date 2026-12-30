import { askUser, showAlert } from "../lib/alert";
import { isRunningInIllustrator } from "../lib/cep";
import { MOST_ARTBOARDS } from "../lib/letters";
import { explainProblem, problemText } from "../lib/problem-texts";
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
  /** Selects a letter and goes to its artboard. */
  onSelectGlyph: (name: string) => void;
  /** The same for one that has no artboard: it gets one. */
  onOpenGlyph: (name: string, character: string, unicode: number | null) => void;
}

/** Problems of one kind in one letter, which are one row. The first stands for all of them. */
interface Problem extends QADiagnostic {
  places: QADiagnostic[];
}

const isSameProblem = (a: QADiagnostic, b: QADiagnostic) => a.glyphName === b.glyphName && a.code === b.code;

function groupedProblems(findings: readonly QADiagnostic[]): Problem[] {
  const byKind = new Map<string, Problem>();
  for (const finding of findings) {
    const key = `${finding.glyphName ?? ""} ${finding.code}`;
    const known = byKind.get(key);
    if (known) known.places.push(finding);
    else byKind.set(key, { ...finding, places: [finding] });
  }
  return [...byKind.values()];
}

const MIN_IDE_LINES = 26;

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

export function DiagnosticsView({ onSelectGlyph, onOpenGlyph }: DiagnosticsViewProps) {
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
    return groupedProblems(raw).sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3));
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
        i.places.some(({ message }) => message.toLowerCase().includes(q)) ||
        problemText(i).toLowerCase().includes(q) ||
        i.severity.toLowerCase().includes(q)
      );
    });
  }, [issues, activeQuery, project]);

  const selected = chosen && items.find((item) => isSameProblem(item, chosen));
  useEffect(() => {
    if (chosen && !selected) setChosen(null);
  }, [chosen, selected]);

  /** Goes to the letter, says what is wrong with it and changes nothing. */
  const show = async (problem: Problem) => {
    setChosen(problem);
    const glyph = problem.glyphName ? project.glyphs[problem.glyphName] : undefined;
    if (glyph) onSelectGlyph(glyph.name);
    const { title, text } = explainProblem(problem, problem.places, warningLetter(project, problem));
    if (!glyph || glyph.sourceDrawing || !isRunningInIllustrator()) return showAlert(title, text, problem.severity === "error");
    const isFull = Object.values(project.glyphs).filter(({ sourceDrawing }) => sourceDrawing).length >= MOST_ARTBOARDS;
    const room = isFull ? ` The document has ${MOST_ARTBOARDS} artboards, so a letter that nobody has worked on makes room for it and stays in the font.` : "";
    if (await askUser(title, `${text}\n\n${glyph.name} has no artboard in this document. Open one to look at it?${room}`)) onOpenGlyph(glyph.name, glyph.character ?? glyph.name, glyph.unicode);
  };

  const handleCopyLog = () => {
    const lines =
      items.length === 0
        ? ["[OK] 0 problems detected"]
        : items.flatMap(({ places }) => places).map(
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
                  onClick={() => void show(issue)}
                  title={`${issue.glyphName ? `${issue.glyphName}: ` : ""}${problemText(issue)}`}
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
                    {highlightText(problemText(issue), activeQuery)}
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
