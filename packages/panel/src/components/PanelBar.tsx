import type { QADiagnostic } from "@ductus/shared";
import type { useDrawers } from "../lib/use-drawers";
import type { useStageSequence } from "../lib/use-stage-sequence";
import { panelOf, type PanelView } from "../panels";
import type { ToolIconName } from "./icon-paths";
import { openPanel } from "../lib/panel-window";
import { Icon } from "./Icons";
import { ToolbarFooter } from "./ToolbarFooter";
import React from "react";

interface PanelButtonExtra {
  isGroupStart?: boolean;
  /** Buttons with a number leave the bar when it is narrow, the lowest first. */
  overflow?: number;
  style?: React.CSSProperties;
}

interface PanelBarProps {
  bottomKernOpen: boolean;
  exportOpen: boolean;
  handleExport: () => void;
  handleLiveTypeOnArtboard: () => Promise<void>;
  handleOpenFont: () => Promise<void>;
  handleSyncFromIllustrator: () => Promise<void>;
  hasOpenGlyphs: boolean;
  drawers: Pick<ReturnType<typeof useDrawers>, "sideOf" | "toggle">;
  setShowAddBar: React.Dispatch<React.SetStateAction<boolean>>;
  showAddBar: boolean;
  stage: Pick<ReturnType<typeof useStageSequence>, "isTyping">;
  toggleBottomKern: () => void;
  toggleStageType: () => void;
  warnings: QADiagnostic[];
}

/** The bar at the bottom, with a button for every panel. */
export function PanelBar({ bottomKernOpen, exportOpen, handleExport, handleLiveTypeOnArtboard, handleOpenFont, handleSyncFromIllustrator, hasOpenGlyphs, setShowAddBar, showAddBar, stage, toggleBottomKern, toggleStageType, warnings, drawers }: PanelBarProps) {
  /** A button of the bar at the bottom that opens a panel. */
  const panelButton = (view: PanelView, icon: ToolIconName, title: string, label: string, extra: PanelButtonExtra = {}) => (
    <button
      className={`ai-flat-icon-btn ${extra.isGroupStart ? "is-group-start" : ""} ${drawers.sideOf(view) ? "is-active" : ""}`}
      disabled={!hasOpenGlyphs && !panelOf(view).worksWithoutGlyphs}
      onClick={() => drawers.toggle(view)}
      title={title}
      aria-label={label}
      data-overflow={extra.overflow}
      style={extra.style}
    >
      <Icon name={icon} />
    </button>
  );

  return (
    <ToolbarFooter>
      {/* In the order of the work: which letters, their shapes, the room between them, trying them, the font as a whole, out */}
      {panelButton("unicode", "unicode", "Unicode List (Added Glyphs)", "Unicode List")}
      <button
        className={`ai-flat-icon-btn ${showAddBar ? "is-active" : ""}`}
        onClick={() => setShowAddBar((v) => !v)}
        title="Add a Character (letter, name or U+XXXX)"
        aria-label="Add Character"
      >
        <Icon name="plus" />
      </button>
      {panelButton("accents", "accents", "Diacritics: Accented Letters from Anchors", "Accents")}
      {panelButton("alternates", "alternates", "Ligatures and Alternates", "Ligatures & Alternates")}
      {panelButton("languages", "languages", "Languages and Countries the Font Supports", "Languages", { overflow: 3 })}
      {panelButton("outline", "outline", "Outline: Weight, Cleanup and Transform", "Outline", { isGroupStart: true })}
      {panelButton("anchors", "anchors", "Anchors for Marks (top / bottom)", "Anchors")}
      <button
        className="ai-flat-icon-btn is-group-start"
        disabled={!hasOpenGlyphs}
        onClick={() => openPanel("spacing")}
        title="Spacing Panel (LSB / RSB / Width)"
        aria-label="Spacing"
      >
        <Icon name="spacing" />
      </button>
      {panelButton("metrics", "metrics", "Metrics: Optical Spacing and Metrics Keys", "Metrics")}
      {panelButton("kerning", "kerning", "Kerning Pairs List", "Kerning")}
      <button
        className={`ai-flat-icon-btn ${bottomKernOpen ? "is-active" : ""}`}
        disabled={!hasOpenGlyphs}
        onClick={toggleBottomKern}
        title={hasOpenGlyphs ? "Toggle Bottom Kerning Panel" : "Kerning Panel (open a glyph first)"}
        aria-label="Kerning Stage"
      >
        <Icon name={bottomKernOpen ? "kernStageOpen" : "kernStage"} />
      </button>
      <button
        className={`ai-flat-icon-btn is-group-start ${bottomKernOpen && stage.isTyping ? "is-active" : ""}`}
        disabled={!hasOpenGlyphs}
        onClick={toggleStageType}
        title="Type in the Kerning Stage"
        aria-label="Live Type in Stage"
        data-overflow={6}
      >
        <Icon name="stageType" />
      </button>
      <button
        className="ai-flat-icon-btn"
        disabled={!hasOpenGlyphs}
        onClick={handleLiveTypeOnArtboard}
        title="Live Type on the Artboard"
        aria-label="Live Type"
      >
        <Icon name="typeTool" />
      </button>
      {panelButton("proof", "proof", "Proof: Text in Your Font", "Type Tester")}
      {panelButton("masters", "masters", "Masters and Variable Font", "Masters", { isGroupStart: true })}
      {panelButton("features", "openType", "OpenType Features", "OpenType")}
      {panelButton("info", "info", "Metadata: Names, Credits and License", "Metadata", { overflow: 5 })}
      {panelButton("problems", "problems", warnings.length > 0 ? `Problems Log (${warnings.length})` : "Problems & Warnings Log", "Problems Log", {
        isGroupStart: true,
        overflow: 4,
        style: { marginLeft: "auto", ...(warnings.some((w) => w.severity === "error") && { color: "var(--ink-ff)" }) }
      })}
      <button
        className="ai-flat-icon-btn"
        disabled={!hasOpenGlyphs}
        onClick={handleSyncFromIllustrator}
        title="Read the Artboards Again"
        aria-label="Sync"
        data-overflow={1}
      >
        <Icon name="sync" />
      </button>
      <button className="ai-flat-icon-btn" onClick={() => void handleOpenFont()} title="Open Font…" aria-label="Open Font" data-overflow={2}>
        <Icon name="open" />
      </button>
      <button
        className={`ai-flat-icon-btn ${exportOpen ? "is-active" : ""}`}
        onClick={handleExport}
        title="Export Font…"
        aria-label="Export"
      >
        <Icon name="export" />
      </button>
    </ToolbarFooter>
  );
}
