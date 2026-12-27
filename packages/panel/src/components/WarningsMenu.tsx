import React, { useEffect, useMemo, useRef, useState } from "react";
import type { QADiagnostic } from "@ductus/shared";
import { focusExistingGlyphArtboardInIllustrator } from "../lib/illustrator";
import { diagnosticErrorCode } from "../lib/diagnostic-codes";
import { withoutWarnings } from "../lib/warnings";
import { writeChangesBack } from "../lib/write-back";
import { useStudio } from "../state/project-store";
import { SeverityIcon } from "./Icons";

const MOST_SHOWN = 12;

interface WarningsMenuProps {
  warnings: readonly QADiagnostic[];
  onShowProblems: () => void;
}

/** How many warnings there are, and the first of them in a list. */
export function WarningsMenu({ warnings, onShowProblems }: WarningsMenuProps) {
  const { state: { project }, dispatch } = useStudio();
  const [isOpen, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement | null>(null);
  const hasErrors = useMemo(() => warnings.some(({ severity }) => severity === "error"), [warnings]);

  useEffect(() => {
    if (!isOpen) return;
    const closeOutside = ({ target }: MouseEvent) => {
      if (menu.current && !menu.current.contains(target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", closeOutside);
    return () => window.removeEventListener("mousedown", closeOutside);
  }, [isOpen]);

  if (warnings.length === 0) return null;

  const fixAll = () => {
    const { project: fixed, count } = withoutWarnings(project, warnings);
    if (count > 0) {
      writeChangesBack(project, fixed);
      dispatch({ type: "COMMIT_PROJECT", project: fixed, message: `Auto-fixed ${count} glyph(s)` });
    }
    setOpen(false);
  };
  const showProblems = () => {
    setOpen(false);
    onShowProblems();
  };
  const showWarning = ({ glyphName }: QADiagnostic) => {
    if (glyphName && project.glyphs[glyphName]) {
      dispatch({ type: "SELECT_GLYPH", name: glyphName });
      focusExistingGlyphArtboardInIllustrator(glyphName);
    }
    showProblems();
  };
  const [one, many] = hasErrors ? ["Error", "Issues"] : ["Warning", "Warnings"];

  return (
    <div ref={menu} className="ai-warning-wrap">
      <button
        type="button"
        className="ai-warning-trigger"
        onClick={() => setOpen((v) => !v)}
        title={hasErrors ? "View font errors & warnings" : "View font preflight warnings"}
      >
        <SeverityIcon fill={hasErrors ? "var(--ink-ff)" : "var(--ink-b4)"} mark="#2b2b2b" width={13} height={12} />
        <span className="ai-warning-text" style={hasErrors ? { color: "var(--ink-ff)" } : undefined}>
          {warnings.length} {warnings.length === 1 ? one : many}
        </span>
      </button>

      {isOpen && (
        <div className="ai-warning-popover">
          <div className="ai-warning-list">
            {warnings.slice(0, MOST_SHOWN).map((warning, i) => (
              <button key={`${warning.code}-${warning.glyphName ?? i}-${i}`} type="button" className="ai-warning-item" onClick={() => showWarning(warning)}>
                <span className="ai-warning-glyph ai-mono" style={{ color: warning.severity === "error" ? "var(--ink-ff)" : "var(--ink-cf)", minWidth: 32 }}>
                  {diagnosticErrorCode(warning.code, warning.severity)}
                </span>
                <span className="ai-warning-msg">{warning.message}</span>
              </button>
            ))}
          </div>
          <div className="ai-warning-foot" style={{ justifyContent: "space-between" }}>
            <button type="button" className="ai-warning-link" onClick={fixAll}>
              Fix All
            </button>
            <button type="button" className="ai-warning-link" onClick={showProblems}>
              Problems Log…
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
