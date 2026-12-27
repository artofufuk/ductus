import React, { useEffect, useMemo, useRef, useState } from "react";
import { applyMetricsKeys, autoKernProject, autoSpaceProject, codepointForGlyphName } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { isRunningInIllustrator, readAutoFitSetting, writeAutoFitSetting } from "../lib/cep";
import { defaultAdvanceForGlyph, defaultSidebearingsForGlyph, shiftContoursX } from "../lib/glyph-metrics";
import { setAutoFitInIllustrator } from "../lib/illustrator";
import { useKernMaster } from "../lib/kern-master";
import { sideBounds, useAudit } from "../lib/outlines";
import { settlePanel } from "../lib/panel-window";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { writeChangesBack } from "../lib/write-back";
import { getActiveGlyphLayer, updateActiveGlyphLayer, useStudio } from "../state/project-store";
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
  const currentWidth = Math.round(liveGlyph?.advanceWidth ?? activeLayer?.advanceWidth ?? defaultAdvanceForGlyph(character, unicode, unitsPerEm));
  const live = liveGlyph?.hasArtwork ? liveGlyph : null;
  const currentLsb = live?.lsb ?? (bounds ? Math.round(bounds.minX) : null);
  const currentRsb = live?.rsb ?? (bounds ? Math.round(currentWidth - bounds.maxX) : null);

  // What the fields show: the number, or the key that gives it, unless somebody is typing there
  const usual = defaultSidebearingsForGlyph(character, unicode, unitsPerEm);
  const focusedFieldRef = useRef<string | null>(null);
  const [lsbDraft, setLsbDraft] = useState("");
  const [rsbDraft, setRsbDraft] = useState("");
  const [widthDraft, setWidthDraft] = useState("");
  const lsbShown = activeGlyph?.leftMetricsKey || String(currentLsb ?? usual.lsb);
  const rsbShown = activeGlyph?.rightMetricsKey || String(currentRsb ?? usual.rsb);
  const widthShown = activeGlyph?.widthMetricsKey || String(currentWidth);
  useEffect(() => {
    if (focusedFieldRef.current !== "lsb") setLsbDraft(lsbShown);
  }, [activeGlyphName, lsbShown]);
  useEffect(() => {
    if (focusedFieldRef.current !== "rsb") setRsbDraft(rsbShown);
  }, [activeGlyphName, rsbShown]);
  useEffect(() => {
    if (focusedFieldRef.current !== "width") setWidthDraft(widthShown);
  }, [activeGlyphName, widthShown]);

  const commit = (next: FontProject) => {
    writeChangesBack(project, next);
    dispatch({ type: "COMMIT_PROJECT", project: next });
  };
  /** Letters whose metrics follow others change with them. */
  const commitWithKeys = (next: FontProject) => commit(applyMetricsKeys(next, undefined, project.activeMasterId).project);

  const setWidth = (width: number, deltaLsb = 0) => {
    if (!activeGlyph) return;
    commitWithKeys(
      updateActiveGlyphLayer(project, activeGlyphName, (layer) => ({
        ...layer,
        advanceWidth: Math.max(0, Math.round(width)),
        contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
      }))
    );
  };
  const setLsb = (lsb: number) => {
    if (currentLsb === null || Number.isNaN(lsb)) return;
    const delta = Math.round(lsb) - currentLsb;
    if (delta !== 0) setWidth(currentWidth + delta, delta);
  };
  const setRsb = (rsb: number) => {
    if (currentRsb === null || Number.isNaN(rsb)) return;
    const delta = Math.round(rsb) - currentRsb;
    if (delta !== 0) setWidth(currentWidth + delta);
  };
  const changeWidth = (width: number) => {
    if (!Number.isNaN(width)) setWidth(width);
  };

  /** A number, or a key such as "=H" that takes the metric from another letter. */
  const commitField = (field: MetricsKeyField, text: string) => {
    const entered = text.trim();
    if (entered.startsWith("=") && activeGlyph) {
      commitWithKeys({ ...project, glyphs: { ...project.glyphs, [activeGlyphName]: { ...activeGlyph, [field]: entered } } });
      return;
    }
    if (entered === "") return;
    const change = { leftMetricsKey: setLsb, rightMetricsKey: setRsb, widthMetricsKey: changeWidth }[field];
    change(Number(entered));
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
    const { project: next, spaced } = autoSpaceProject(project, { masterId: project.activeMasterId });
    if (spaced.length > 0) commit(next);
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
    try {
      navigator.clipboard?.writeText(reportOf(letters, activeGlyphName, pairs)).catch(() => {});
    } catch {
      // Ignore clipboard errors
    }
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
        currentLsb={currentLsb}
        currentRsb={currentRsb}
        currentWidth={currentWidth}
        focusedFieldRef={focusedFieldRef}
        handleAutoSpaceAll={spaceAll}
        handleChangeLsb={setLsb}
        handleChangeRsb={setRsb}
        handleChangeWidth={changeWidth}
        isExpanded={isExpanded}
        lsbDraft={lsbDraft}
        panelSize={panelSize}
        rsbDraft={rsbDraft}
        setLsbDraft={setLsbDraft}
        setRsbDraft={setRsbDraft}
        setWidthDraft={setWidthDraft}
        toggleAutoFit={toggleAutoFit}
        widthDraft={widthDraft}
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
