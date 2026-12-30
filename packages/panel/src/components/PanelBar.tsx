import type { QADiagnostic } from "@ductus/shared";
import type { useDrawers } from "../lib/use-drawers";
import { panelOf, type PanelView } from "../panels";
import type { ToolIconName } from "./icon-paths";
import { openPanel } from "../lib/panel-window";
import { Icon } from "./Icons";
import { ToolbarFooter } from "./ToolbarFooter";
import React from "react";

interface PanelButtonExtra {
  isGroupStart?: boolean;
  style?: React.CSSProperties;
}

interface PanelBarProps {
  drawers: Pick<ReturnType<typeof useDrawers>, "sideOf" | "toggle">;
  /** Whether the font has letters; most panels are of no use before. */
  hasLetters: boolean;
  warnings: readonly QADiagnostic[];
  /** Notes of the team that nobody has settled. */
  openNotes: number;
  isAdding: boolean;
  isExporting: boolean;
  isStageOpen: boolean;
  isTypingInStage: boolean;
  onToggleAdding: () => void;
  onToggleStage: () => void;
  onToggleTyping: () => void;
  onTypeOnArtboard: () => void;
  onSync: () => void;
  onOpenFont: () => void;
  onExport: () => void;
}

/** The bar at the bottom, with a button for every panel. */
export function PanelBar({
  drawers, hasLetters, warnings, openNotes, isAdding, isExporting, isStageOpen, isTypingInStage,
  onToggleAdding, onToggleStage, onToggleTyping, onTypeOnArtboard, onSync, onOpenFont, onExport
}: PanelBarProps) {
  /** A button of the bar at the bottom that opens a panel. */
  const panelButton = (view: PanelView, icon: ToolIconName, title: string, label: string, extra: PanelButtonExtra = {}) => (
    <button
      className={`ai-flat-icon-btn ${extra.isGroupStart ? "is-group-start" : ""} ${drawers.sideOf(view) ? "is-active" : ""}`}
      disabled={!hasLetters && !panelOf(view).worksWithoutGlyphs}
      onClick={() => drawers.toggle(view)}
      title={title}
      aria-label={label}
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
        className={`ai-flat-icon-btn ${isAdding ? "is-active" : ""}`}
        onClick={onToggleAdding}
        title="Add a Character (letter, name or U+XXXX)"
        aria-label="Add Character"
      >
        <Icon name="plus" />
      </button>
      {panelButton("accents", "accents", "Diacritics: Accented Letters from Anchors", "Accents")}
      {panelButton("alternates", "alternates", "Ligatures and Alternates", "Ligatures & Alternates")}
      {panelButton("languages", "languages", "Languages and Countries the Font Supports", "Languages")}
      {panelButton("outline", "outline", "Outline: Weight, Cleanup and Transform", "Outline", { isGroupStart: true })}
      {panelButton("anchors", "anchors", "Anchors for Marks (top / bottom)", "Anchors")}
      <button
        className="ai-flat-icon-btn is-group-start"
        disabled={!hasLetters}
        onClick={() => openPanel("spacing")}
        title="Spacing Panel (LSB / RSB / Width)"
        aria-label="Spacing"
      >
        <Icon name="spacing" />
      </button>
      {panelButton("metrics", "metrics", "Metrics: Optical Spacing and Metrics Keys", "Metrics")}
      {panelButton("kerning", "kerning", "Kerning Pairs List", "Kerning")}
      <button
        className={`ai-flat-icon-btn ${isStageOpen ? "is-active" : ""}`}
        disabled={!hasLetters}
        onClick={onToggleStage}
        title={hasLetters ? "Toggle Bottom Kerning Panel" : "Kerning Panel (open a glyph first)"}
        aria-label="Kerning Stage"
      >
        <Icon name={isStageOpen ? "kernStageOpen" : "kernStage"} />
      </button>
      <button
        className={`ai-flat-icon-btn is-group-start ${isTypingInStage ? "is-active" : ""}`}
        disabled={!hasLetters}
        onClick={onToggleTyping}
        title="Type in the Kerning Stage"
        aria-label="Live Type in Stage"
      >
        <Icon name="stageType" />
      </button>
      <button
        className="ai-flat-icon-btn"
        disabled={!hasLetters}
        onClick={onTypeOnArtboard}
        title="Live Type on the Artboard"
        aria-label="Live Type"
      >
        <Icon name="typeTool" />
      </button>
      {panelButton("proof", "proof", "Proof: Text in Your Font", "Type Tester")}
      {panelButton("masters", "masters", "Masters and Variable Font", "Masters", { isGroupStart: true })}
      {panelButton("features", "openType", "OpenType Features", "OpenType")}
      {panelButton("info", "info", "Metadata: Names, Credits and License", "Metadata")}
      {panelButton("notes", "notes", openNotes > 0 ? `Notes of the Team (${openNotes} Open)` : "Notes of the Team about Letters", "Notes")}
      {panelButton("problems", "problems", warnings.length > 0 ? `Problems Log (${warnings.length})` : "Problems & Warnings Log", "Problems Log", {
        isGroupStart: true,
        style: { marginLeft: "auto", ...(warnings.length > 0 && { color: warnings.some(({ severity }) => severity === "error") ? "var(--ink-ff)" : "var(--ai-warning-text)" }) }
      })}
      <button
        className="ai-flat-icon-btn"
        disabled={!hasLetters}
        onClick={onSync}
        title="Read the Artboards Again"
        aria-label="Sync"
      >
        <Icon name="sync" />
      </button>
      <button className="ai-flat-icon-btn" onClick={onOpenFont} title="Open Font…" aria-label="Open Font">
        <Icon name="open" />
      </button>
      <button
        className={`ai-flat-icon-btn ${isExporting ? "is-active" : ""}`}
        onClick={onExport}
        title="Export Font… Makes font files. Save Project in the menu keeps your work"
        aria-label="Export"
      >
        <Icon name="export" />
      </button>
    </ToolbarFooter>
  );
}
