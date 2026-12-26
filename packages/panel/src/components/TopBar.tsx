import type { FontProject, QADiagnostic } from "@ductus/shared";
import type { useDrawers } from "../lib/use-drawers";
import type { useStageSequence } from "../lib/use-stage-sequence";
import type { StudioAction, StudioState } from "../state/project-store";
import type { GlyphSlot } from "../views/GlyphsView";
import { CodepointReadout, type HoverListener } from "./CodepointReadout";
import type { MenuOption } from "./MenuSelect";
import { focusExistingGlyphArtboardInIllustrator } from "../lib/cep";
import { diagnosticErrorCode } from "../lib/diagnostic-codes";
import { SeverityIcon } from "./Icons";
import { LettersMenu } from "./LettersMenu";
import { MenuSelect } from "./MenuSelect";
import React from "react";

interface TopBarProps {
  blockId: string;
  dispatch: React.Dispatch<StudioAction>;
  drawers: Pick<ReturnType<typeof useDrawers>, "show">;
  handleAutoFixWarnings: () => void;
  hoverListener: React.RefObject<HoverListener | null>;
  project: FontProject;
  selectedSlot: GlyphSlot | null;
  setBlockId: React.Dispatch<React.SetStateAction<string>>;
  setWarningsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  showOptions: MenuOption[];
  stage: Pick<ReturnType<typeof useStageSequence>, "chosenNames" | "setChosenNames">;
  state: StudioState;
  warnings: QADiagnostic[];
  warningsOpen: boolean;
  warningsRef: React.RefObject<HTMLDivElement | null>;
}

/** What the sheet shows, the letter that is pointed at, commands for the chosen letters, and warnings. */
export function TopBar({ blockId, dispatch, drawers, handleAutoFixWarnings, hoverListener, project, selectedSlot, setBlockId, setWarningsOpen, showOptions, stage, state, warnings, warningsOpen, warningsRef }: TopBarProps) {
  return (
    <header className="ai-native-topbar">
      <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
        <span style={{ color: "var(--ai-text-muted)", fontSize: 11 }}>Show:</span>
        <MenuSelect
          value={blockId}
          options={showOptions}
          onChange={setBlockId}
          width={148}
        />
        <CodepointReadout selectedSlot={selectedSlot} message={state.statusMessage} hoverListener={hoverListener} />
      </div>
      <LettersMenu names={stage.chosenNames.length > 0 ? stage.chosenNames : selectedSlot ? [selectedSlot.name] : []} onDeleted={() => stage.setChosenNames([])} />

      {warnings.length > 0 && (() => {
        const hasErrors = warnings.some((w) => w.severity === "error");
        const triFill = hasErrors ? "var(--ink-ff)" : "var(--ink-b4)";
        const triFg = "#2b2b2b";
        return (
        <div ref={warningsRef} className="ai-warning-wrap">
          <button
            type="button"
            className="ai-warning-trigger"
            onClick={() => setWarningsOpen((v) => !v)}
            title={hasErrors ? "View font errors & warnings" : "View font preflight warnings"}
          >
            <SeverityIcon fill={triFill} mark={triFg} width={13} height={12} />
            <span className="ai-warning-text" style={hasErrors ? { color: "var(--ink-ff)" } : undefined}>
              {warnings.length} {hasErrors ? (warnings.length === 1 ? "Error" : "Issues") : (warnings.length === 1 ? "Warning" : "Warnings")}
            </span>
          </button>

          {warningsOpen && (
            <div className="ai-warning-popover">
              <div className="ai-warning-list">
                {warnings.slice(0, 12).map((w, idx) => {
                  const errCode = diagnosticErrorCode(w.code, w.severity);
                  return (
                  <button
                    key={`${w.code}-${w.glyphName ?? idx}-${idx}`}
                    type="button"
                    className="ai-warning-item"
                    onClick={() => {
                      setWarningsOpen(false);
                      if (w.glyphName && project.glyphs[w.glyphName]) {
                        dispatch({ type: "SELECT_GLYPH", name: w.glyphName });
                        focusExistingGlyphArtboardInIllustrator(w.glyphName);
                      }
                      drawers.show("problems");
                    }}
                  >
                    <span
                      className="ai-warning-glyph ai-mono"
                      style={{
                        color: w.severity === "error" ? "var(--ink-ff)" : "var(--ink-cf)",
                        minWidth: 32
                      }}
                    >
                      {errCode}
                    </span>
                    <span className="ai-warning-msg">{w.message}</span>
                  </button>
                  );
                })}
              </div>
              <div className="ai-warning-foot" style={{ justifyContent: "space-between" }}>
                <button
                  type="button"
                  className="ai-warning-link"
                  onClick={handleAutoFixWarnings}
                >
                  Fix All
                </button>
                <button
                  type="button"
                  className="ai-warning-link"
                  onClick={() => {
                    setWarningsOpen(false);
                    drawers.show("problems");
                  }}
                >
                  Problems Log…
                </button>
              </div>
            </div>
          )}
        </div>
        );
      })()}
    </header>
  );
}
