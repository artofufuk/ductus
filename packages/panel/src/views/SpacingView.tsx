import React, { useEffect, useMemo, useState } from "react";
import { applyMetricsKeys, autoKernProject, autoSpaceProject, codepointForGlyphName } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { isRunningInIllustrator, readAutoFitSetting, writeAutoFitSetting } from "../lib/cep";
import { defaultAdvanceForGlyph, defaultSidebearingsForGlyph } from "../lib/glyph-metrics";
import { setAutoFitInIllustrator } from "../lib/illustrator";
import { useKernMaster } from "../lib/kern-master";
import { sideBounds, useAudit } from "../lib/outlines";
import { settlePanel } from "../lib/panel-window";
import { withSpacing } from "../lib/spacing";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { writeChangesBack } from "../lib/write-back";
import { copyText } from "../lib/clipboard";
import { getActiveGlyphLayer, useStudio } from "../state/project-store";
import { FactTable } from "./spacing/FactTable";
import { LetterTable } from "./spacing/LetterTable";
import { PairTable } from "./spacing/PairTable";
import { factRows, letterRows, lettersWith, pairRows, pairsWith, reportOf } from "./spacing/rows";
import { SpacingStrip } from "./spacing/SpacingStrip";
import { SpacingTools } from "./spacing/SpacingTools";
import { useLiveGlyph } from "./spacing/use-live-glyph";

type MetricsKeyField = "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey";

/** From this height on there are tables below the strip, and from this width on they stand side by side. */
const HEIGHT_FOR_TABLES = 76;
const WIDTH_FOR_COLUMNS = 540;

function usePanelSize(): { w: number; h: number } {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const measure = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return size;
}

/** The sidebearings of the letter that is worked on, and tables of all letters and its pairs when there is room for them. */
export function SpacingView() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const { masterId, view } = useKernMaster(project);
  useIllustratorTheme();
  useEffect(() => settlePanel("spacing"), []);

  const panelSize = usePanelSize();
  const isExpanded = panelSize.h >= HEIGHT_FOR_TABLES;
  const isWide = panelSize.w >= WIDTH_FOR_COLUMNS;
  const [autoFitArtboard, setAutoFitArtboard] = useState(readAutoFitSetting);
  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [narrowTab, setNarrowTab] = useState<"glyphs" | "kerning" | "telemetry">("glyphs");

  // Illustrator knows what is drawn a moment before the font does
  const liveGlyph = useLiveGlyph(setAutoFitArtboard);
  const activeGlyphName = liveGlyph?.glyphName ?? state.selectedGlyphName;
  const activeGlyph = activeGlyphName ? project.glyphs[activeGlyphName] : undefined;
  const activeLayer = useMemo(() => (activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null), [project, activeGlyph]);
  const bounds = useMemo(() => (activeLayer ? sideBounds(project, activeLayer.contours) : null), [project, activeLayer]);

  const unicode = activeGlyph?.unicode ?? (activeGlyphName ? codepointForGlyphName(activeGlyphName) : null);
  const character = activeGlyph?.character ?? (unicode !== null ? String.fromCodePoint(unicode) : activeGlyphName);
  const { unitsPerEm } = project.metrics;
  const live = liveGlyph?.hasArtwork ? liveGlyph : null;
  const seenWidth = Math.round(liveGlyph?.advanceWidth ?? activeLayer?.advanceWidth ?? defaultAdvanceForGlyph(character, unicode, unitsPerEm));
  /** What was set here, until Illustrator is looked at again: it still shows the letter as it was. */
  const [set, setSet] = useState<{ project: FontProject; seen: typeof liveGlyph; lsb: number | null; rsb: number | null; width: number } | null>(null);
  const now =
    set && set.project === project && set.seen === liveGlyph
      ? set
      : { lsb: live?.lsb ?? (bounds ? Math.round(bounds.minX) : null), rsb: live?.rsb ?? (bounds ? Math.round(seenWidth - bounds.maxX) : null), width: seenWidth };
  const { lsb: currentLsb, rsb: currentRsb, width: currentWidth } = now;
  const usual = defaultSidebearingsForGlyph(character, unicode, unitsPerEm);

  const commit = (next: FontProject, message?: string) => {
    writeChangesBack(project, next);
    dispatch({ type: "COMMIT_PROJECT", project: next, ...(message !== undefined && { message }) });
  };
  const setWidth = (width: number, deltaLsb = 0, from = project) => {
    if (!activeGlyph) return;
    const next = withSpacing(from, activeGlyphName, { width, deltaLsb });
    setSet({ project: next, seen: liveGlyph, lsb: currentLsb === null ? null : currentLsb + deltaLsb, rsb: currentRsb === null ? null : currentRsb + (width - currentWidth) - deltaLsb, width });
    commit(next);
  };
  /** A number, or a key such as "=H" that takes the metric from another letter. */
  const commitField = (field: MetricsKeyField, text: string) => {
    const entered = text.trim();
    if (!activeGlyph) return;
    const withKey = (key: string | undefined): FontProject => {
      const { [field]: _old, ...glyph } = activeGlyph;
      return { ...project, glyphs: { ...project.glyphs, [activeGlyphName]: key ? { ...glyph, [field]: key } : glyph } };
    };
    if (entered.startsWith("=")) return commit(applyMetricsKeys(withKey(entered), undefined, project.activeMasterId).project);
    // A number, or nothing, takes the place of a key
    const isKeyed = Boolean(activeGlyph[field]);
    const from = isKeyed ? withKey(undefined) : project;
    const now = { leftMetricsKey: currentLsb, rightMetricsKey: currentRsb, widthMetricsKey: currentWidth }[field];
    const number = Math.round(Number(entered));
    if (entered === "" || now === null || Number.isNaN(number)) return void (isKeyed && entered === "" && commit(from));
    const delta = number - now;
    if (delta !== 0) setWidth(currentWidth + delta, field === "leftMetricsKey" ? delta : 0, from);
    else if (isKeyed) commit(from);
  };

  const equalizeSides = () => {
    if (currentLsb === null || currentRsb === null) return;
    const side = Math.round((currentLsb + currentRsb) / 2);
    setWidth(currentWidth + 2 * side - currentLsb - currentRsb, side - currentLsb);
  };

  const toggleAutoFit = () => {
    const isOn = !autoFitArtboard;
    setAutoFitArtboard(isOn);
    writeAutoFitSetting(isOn);
    if (isRunningInIllustrator()) setAutoFitInIllustrator(isOn).catch(() => {});
  };

  const spaceAll = () => {
    const { project: next, spaced, keptMarks, keptTabular } = autoSpaceProject(project, { masterId: project.activeMasterId });
    if (spaced.length === 0) return;
    const kept = [keptMarks > 0 ? `${keptMarks} marks` : "", keptTabular ? "the width of the figures" : ""].filter(Boolean);
    commit(next, `Spaced ${spaced.length} letters${kept.length > 0 ? `, kept ${kept.join(" and ")}` : ""}`);
  };
  const kernAll = () => dispatch({ type: "COMMIT_PROJECT", project: autoKernProject(project, { masterId }).project });

  // The tables, and what the filter leaves of them
  const query = showFilter ? filter.trim() : "";
  const allLetters = useMemo(() => letterRows(project, view.kerning), [project, view.kerning]);
  const allPairs = useMemo(() => (activeGlyphName ? pairRows(project.glyphs, view, activeGlyphName) : []), [project.glyphs, view, activeGlyphName]);
  const letters = useMemo(() => lettersWith(allLetters, query), [allLetters, query]);
  const pairs = useMemo(() => pairsWith(allPairs, query), [allPairs, query]);
  const findings = useAudit(project);
  const facts = useMemo(() => {
    const issues = findings.filter(({ glyphName, code }) => activeGlyphName && glyphName === activeGlyphName && code !== "EMPTY_GLYPH");
    return factRows(activeGlyphName, activeGlyph, activeLayer, issues);
  }, [findings, activeGlyphName, activeGlyph, activeLayer]);

  const copyReport = () => {
    void copyText(reportOf(letters, activeGlyphName, pairs), "Copied the tables").then((message) => dispatch({ type: "SET_STATUS", message }));
  };

  /** A letter as it looks, a class by its short name. */
  const labelOf = (name: string) => project.glyphs[name]?.character ?? name.replace(/^@MMK_[LR]_/, "@");

  const letterTable = <LetterTable activeGlyphName={activeGlyphName} activeQuery={query} rows={letters} dispatch={dispatch} />;
  const pairTable = <PairTable activeGlyphName={activeGlyphName} rows={pairs} activeQuery={query} dispatch={dispatch} labelOf={labelOf} masterId={masterId} project={project} />;
  const factTable = <FactTable rows={facts} />;

  const column = (content: React.ReactNode, isLast: boolean) => (
    <div style={{ display: "flex", minHeight: 0, minWidth: 0, borderRight: isLast ? "none" : "1px solid var(--line-2b)" }}>{content}</div>
  );

  return (
    <div className="ai-shell" style={{ display: "flex", flexDirection: "column", height: "100%", justifyContent: "flex-start" }}>
      <SpacingStrip
        activeGlyph={activeGlyph}
        activeGlyphName={activeGlyphName}
        autoFitArtboard={autoFitArtboard}
        commitMetricsKeyOrNumber={commitField}
        lsb={currentLsb}
        rsb={currentRsb}
        usual={usual}
        width={currentWidth}
        handleAutoSpaceAll={spaceAll}
        isExpanded={isExpanded}
        panelSize={panelSize}
        toggleAutoFit={toggleAutoFit}
      />

      {isExpanded && (
        <>
          {showFilter && (
            <div className="ai-kern-filter-wrap" style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px", borderBottom: "1px solid var(--ai-border)", flexShrink: 0 }}>
              <input
                className="ai-kern-filter-input"
                autoFocus
                style={{ flex: 1, minWidth: 0 }}
                placeholder="Filter glyphs or kerning pairs..."
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  setFilter("");
                  setShowFilter(false);
                }}
              />
            </div>
          )}

          {isWide ? (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "grid",
                gridTemplateColumns: showTelemetry ? "minmax(220px, 1.25fr) minmax(170px, 1fr) minmax(170px, 0.9fr)" : "minmax(240px, 1.3fr) minmax(200px, 1fr)",
                overflow: "hidden"
              }}
            >
              {column(letterTable, false)}
              {column(pairTable, !showTelemetry)}
              {showTelemetry && column(factTable, true)}
            </div>
          ) : (
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>{{ glyphs: letterTable, kerning: pairTable, telemetry: factTable }[narrowTab]}</div>
          )}

          <SpacingTools
            currentLsb={currentLsb}
            currentRsb={currentRsb}
            handleAutoKernAll={kernAll}
            handleCopyReport={copyReport}
            handleEqualizeSb={equalizeSides}
            isWide={isWide}
            narrowTab={narrowTab}
            setFilter={setFilter}
            setNarrowTab={setNarrowTab}
            setShowFilter={setShowFilter}
            setShowTelemetry={setShowTelemetry}
            showFilter={showFilter}
            showTelemetry={showTelemetry}
          />
        </>
      )}
    </div>
  );
}
