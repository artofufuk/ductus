import { useEffect, useMemo, useRef, useState } from "react";
import type { QADiagnostic } from "@ductus/shared";
import { focusExistingGlyphArtboardInIllustrator } from "../lib/illustrator";
import { diagnosticErrorCode } from "../lib/diagnostic-codes";
import { canFix, fixWarnings, warningLetter } from "../lib/warnings";
import { problemText } from "../lib/problem-texts";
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
    fixWarnings(project, warnings, dispatch);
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
        <SeverityIcon severity={hasErrors ? "error" : "warning"} width={13} height={12} />
        <span className={`ai-warning-text ai-severity ${hasErrors ? "is-error" : "is-warning"}`}>
          {warnings.length} {warnings.length === 1 ? one : many}
        </span>
      </button>

      {isOpen && (
        <div className="ai-warning-popover">
          <div className="ai-warning-list">
            {warnings.slice(0, MOST_SHOWN).map((warning, i) => (
              <button key={`${warning.code}-${warning.glyphName ?? i}-${i}`} type="button" className="ai-warning-item" onClick={() => showWarning(warning)}>
                <span className={`ai-warning-glyph ai-mono ai-severity is-${warning.severity}`}>
                  {diagnosticErrorCode(warning.code, warning.severity)}
                </span>
                <span className="ai-warning-letter ai-mono" title={warning.glyphName}>{warningLetter(project, warning)}</span>
                <span className="ai-warning-msg" title={warning.message}>{problemText(warning)}</span>
              </button>
            ))}
          </div>
          <div className="ai-warning-foot" style={{ justifyContent: "space-between" }}>
            <button type="button" className="ai-warning-link" disabled={!warnings.some(canFix)} onClick={fixAll}>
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
