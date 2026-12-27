import { LetterTable } from "./spacing/LetterTable";
import { PairTable } from "./spacing/PairTable";
import { FactTable } from "./spacing/FactTable";
import { SpacingStrip } from "./spacing/SpacingStrip";
import { SpacingTools } from "./spacing/SpacingTools";
import { sideBounds } from "../lib/outlines";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { settlePanel } from "../lib/panel-window";
import { useKernMaster } from "../lib/kern-master";
import {
  applyMetricsKeys,
  autoKernProject,
  autoSpaceProject,
  codepointForGlyphName,
  contoursBounds,
  getKerningValue
} from "@ductus/font-engine";
import {
  getActiveGlyphFromIllustrator,
  isRunningInIllustrator,
  readAutoFitSetting,
  setAutoFitInIllustrator,
  updateGlyphArtboardMetricsInIllustrator,
  writeAutoFitSetting,
  type ActiveIllustratorGlyph
} from "../lib/cep";
import { diagnosticErrorCode } from "../lib/diagnostic-codes";
import { useAudit } from "../lib/outlines";
import {
  defaultAdvanceForGlyph,
  defaultSidebearingsForGlyph,
  shiftContoursX
} from "../lib/glyph-metrics";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";

const MIN_IDE_LINES = 20;

export function SpacingView() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const { masterId, view } = useKernMaster(project);
  useIllustratorTheme();

  const [autoFitArtboard, setAutoFitArtboard] = useState<boolean>(() => readAutoFitSetting());
  const [liveGlyph, setLiveGlyph] = useState<ActiveIllustratorGlyph | null>(null);
  const [panelSize, setPanelSize] = useState<{ w: number; h: number }>(() =>
    typeof window !== "undefined"
      ? { w: window.innerWidth, h: window.innerHeight }
      : { w: 340, h: 44 }
  );
  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState("");
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [narrowTab, setNarrowTab] = useState<"glyphs" | "kerning" | "telemetry">("glyphs");
  const focusedFieldRef = useRef<string | null>(null);

  useEffect(() => settlePanel("spacing"), []);

  useEffect(() => {
    const onResize = () =>
      setPanelSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    let busy = false;
    let initialCheck = true;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await getActiveGlyphFromIllustrator(project.metrics.unitsPerEm);
        if (res.glyphName) {
          initialCheck = false;
          // Every tick gives a new object; the panel is drawn again only for new values
          setLiveGlyph((prev) => (prev && JSON.stringify(prev) === JSON.stringify(res) ? prev : res));
          if (typeof res.autoFit === "boolean") setAutoFitArtboard(res.autoFit);
          if (res.glyphName !== state.selectedGlyphName) {
            dispatch({ type: "SELECT_GLYPH", name: res.glyphName });
          }
        } else if (initialCheck) {
          initialCheck = false;
          window.__adobe_cep__?.closeExtension?.();
        }
      } catch {
        // Ignore transient busy states during drag
      } finally {
        busy = false;
      }
    };
    poll();
    const id = window.setInterval(poll, 350);
    return () => window.clearInterval(id);
  }, [dispatch, project.metrics.unitsPerEm, state.selectedGlyphName]);

  const activeGlyphName = liveGlyph?.glyphName ?? state.selectedGlyphName;
  const activeGlyph = activeGlyphName ? project.glyphs[activeGlyphName] : undefined;
  const activeLayer = activeGlyph ? getActiveGlyphLayer(project, activeGlyph) : null;
  const activeBounds = useMemo(
    () => (activeLayer ? sideBounds(project, activeLayer.contours) : null),
    [activeLayer]
  );
  const fullBounds = useMemo(
    () => (activeLayer && activeLayer.contours.length > 0 ? contoursBounds(activeLayer.contours) : null),
    [activeLayer]
  );

  const resolvedUnicode =
    activeGlyph?.unicode ?? (activeGlyphName ? codepointForGlyphName(activeGlyphName) : null);
  const resolvedChar =
    activeGlyph?.character ??
    (resolvedUnicode !== null ? String.fromCodePoint(resolvedUnicode) : activeGlyphName);

  const currentWidth = Math.round(
    liveGlyph?.advanceWidth ??
      activeLayer?.advanceWidth ??
      defaultAdvanceForGlyph(resolvedChar, resolvedUnicode, project.metrics.unitsPerEm)
  );
  const defaultSb = defaultSidebearingsForGlyph(
    resolvedChar,
    resolvedUnicode,
    project.metrics.unitsPerEm
  );
  const currentLsb =
    liveGlyph?.hasArtwork && liveGlyph.lsb !== null && liveGlyph.lsb !== undefined
      ? liveGlyph.lsb
      : activeBounds
        ? Math.round(activeBounds.minX)
        : null;
  const currentRsb =
    liveGlyph?.hasArtwork && liveGlyph.rsb !== null && liveGlyph.rsb !== undefined
      ? liveGlyph.rsb
      : activeBounds
        ? Math.round(currentWidth - activeBounds.maxX)
        : null;

  const [lsbDraft, setLsbDraft] = useState("");
  const [rsbDraft, setRsbDraft] = useState("");
  const [widthDraft, setWidthDraft] = useState("");

  useEffect(() => {
    if (focusedFieldRef.current !== "lsb") {
      setLsbDraft(
        activeGlyph?.leftMetricsKey || String(currentLsb !== null ? currentLsb : defaultSb.lsb)
      );
    }
  }, [activeGlyphName, activeGlyph?.leftMetricsKey, currentLsb, defaultSb.lsb]);

  useEffect(() => {
    if (focusedFieldRef.current !== "rsb") {
      setRsbDraft(
        activeGlyph?.rightMetricsKey || String(currentRsb !== null ? currentRsb : defaultSb.rsb)
      );
    }
  }, [activeGlyphName, activeGlyph?.rightMetricsKey, currentRsb, defaultSb.rsb]);

  useEffect(() => {
    if (focusedFieldRef.current !== "width") {
      setWidthDraft(activeGlyph?.widthMetricsKey || String(currentWidth));
    }
  }, [activeGlyphName, activeGlyph?.widthMetricsKey, currentWidth]);

  const applyDirectSpacingForGlyph = (
    targetName: string,
    nextWidth: number,
    deltaLsb = 0
  ) => {
    if (!targetName) return;
    const clampedWidth = Math.max(0, Math.round(nextWidth));
    if (project.glyphs[targetName]) {
      const updated = updateActiveGlyphLayer(project, targetName, (layer) => ({
        ...layer,
        advanceWidth: clampedWidth,
        contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
      }));
      const cascaded = applyMetricsKeys(updated, undefined, project.activeMasterId);
      dispatch({ type: "COMMIT_PROJECT", project: cascaded.project });
    }
    if (isRunningInIllustrator()) {
      updateGlyphArtboardMetricsInIllustrator({
        glyphName: targetName,
        advanceWidth: clampedWidth,
        deltaLsb,
        unitsPerEm: project.metrics.unitsPerEm
      }).catch(() => {});
    }
  };

  const applyDirectSpacing = (nextWidth: number, deltaLsb = 0) => {
    if (!activeGlyphName) return;
    applyDirectSpacingForGlyph(activeGlyphName, nextWidth, deltaLsb);
  };

  const commitMetricsKeyOrNumber = (
    field: "leftMetricsKey" | "rightMetricsKey" | "widthMetricsKey",
    raw: string
  ) => {
    if (!activeGlyphName) return;
    const trimmed = raw.trim();
    if (trimmed.startsWith("=") && activeGlyph) {
      const withKey = {
        ...project,
        glyphs: {
          ...project.glyphs,
          [activeGlyphName]: {
            ...activeGlyph,
            [field]: trimmed
          }
        }
      };
      const applied = applyMetricsKeys(withKey, undefined, project.activeMasterId);
      dispatch({ type: "COMMIT_PROJECT", project: applied.project });
      if (isRunningInIllustrator()) {
        for (const name of applied.changed) {
          const g = applied.project.glyphs[name];
          if (!g) continue;
          const layer = getActiveGlyphLayer(applied.project, g);
          updateGlyphArtboardMetricsInIllustrator({
            glyphName: name,
            advanceWidth: layer.advanceWidth,
            deltaLsb: 0,
            unitsPerEm: applied.project.metrics.unitsPerEm
          }).catch(() => {});
        }
      }
      return;
    }

    const num = Number(trimmed);
    if (trimmed === "" || Number.isNaN(num)) return;
    if (field === "leftMetricsKey" && currentLsb !== null) {
      const dx = Math.round(num) - currentLsb;
      if (dx !== 0) applyDirectSpacing(currentWidth + dx, dx);
    } else if (field === "rightMetricsKey" && currentRsb !== null) {
      const dr = Math.round(num) - currentRsb;
      if (dr !== 0) applyDirectSpacing(currentWidth + dr, 0);
    } else if (field === "widthMetricsKey") {
      applyDirectSpacing(num, 0);
    }
  };

  const handleChangeLsb = (nextLsb: number) => {
    if (currentLsb === null || Number.isNaN(nextLsb)) return;
    const dx = Math.round(nextLsb) - currentLsb;
    if (dx === 0) return;
    applyDirectSpacing(currentWidth + dx, dx);
  };

  const handleChangeRsb = (nextRsb: number) => {
    if (currentRsb === null || Number.isNaN(nextRsb)) return;
    const dr = Math.round(nextRsb) - currentRsb;
    if (dr === 0) return;
    applyDirectSpacing(currentWidth + dr, 0);
  };

  const handleChangeWidth = (nextWidth: number) => {
    if (Number.isNaN(nextWidth)) return;
    applyDirectSpacing(nextWidth, 0);
  };

  const handleEqualizeSb = () => {
    if (currentLsb === null || currentRsb === null) return;
    const avg = Math.round((currentLsb + currentRsb) / 2);
    const dx = avg - currentLsb;
    const nextWidth = currentWidth + dx + (avg - currentRsb);
    applyDirectSpacing(nextWidth, dx);
  };

  const toggleAutoFit = () => {
    setAutoFitArtboard((prev) => {
      const next = !prev;
      writeAutoFitSetting(next);
      if (isRunningInIllustrator()) {
        setAutoFitInIllustrator(next).catch(() => {});
      }
      return next;
    });
  };

  const handleAutoSpaceAll = () => {
    const res = autoSpaceProject(project, { masterId: project.activeMasterId });
    if (res.spaced.length === 0) return;
    dispatch({ type: "COMMIT_PROJECT", project: res.project });
    if (isRunningInIllustrator()) {
      for (const name of res.spaced) {
        const g = res.project.glyphs[name];
        if (!g) continue;
        updateGlyphArtboardMetricsInIllustrator({
          glyphName: name,
          advanceWidth: getActiveGlyphLayer(res.project, g).advanceWidth,
          deltaLsb: 0,
          unitsPerEm: res.project.metrics.unitsPerEm
        }).catch(() => {});
      }
    }
  };

  const handleAutoKernAll = () => {
    const next = autoKernProject(project, { masterId });
    dispatch({ type: "COMMIT_PROJECT", project: next.project });
  };

  const activeQuery = showFilter ? filter.trim() : "";

  // All open glyphs matrix for per-glyph inspection
  const allGlyphRows = useMemo(() => {
    const q = activeQuery.toLowerCase();
    const pairCounts = new Map<string, number>();
    for (const { left, right } of view.kerning) {
      for (const name of new Set([left, right])) pairCounts.set(name, (pairCounts.get(name) ?? 0) + 1);
    }
    const list = Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space")
      .map((g) => {
        const layer = getActiveGlyphLayer(project, g);
        const bounds = sideBounds(project, layer.contours);
        const width = Math.round(layer.advanceWidth);
        const defSb = defaultSidebearingsForGlyph(
          g.character ?? g.name,
          g.unicode,
          project.metrics.unitsPerEm
        );
        const lsb = bounds ? Math.round(bounds.minX) : defSb.lsb;
        const rsb = bounds ? Math.round(width - bounds.maxX) : defSb.rsb;
        const uHex =
          g.unicode !== null
            ? `U+${g.unicode.toString(16).toUpperCase().padStart(4, "0")}`
            : "----";
        const pairs = pairCounts.get(g.name) ?? 0;
        return {
          name: g.name,
          char: g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name),
          uHex,
          lsb,
          rsb,
          width,
          hasOutline: Boolean(bounds),
          pairs
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    if (!q) return list;
    return list.filter(
      (r) =>
        r.name.toLowerCase().includes(q) || r.char.toLowerCase().includes(q) || r.uHex.toLowerCase().includes(q)
    );
  }, [project, view.kerning, activeQuery]);

  // Live kerning pairs for the active glyph against every other open glyph
  const activeGlyphPairs = useMemo(() => {
    if (!activeGlyphName) return [];
    const seen = new Set<string>();
    const pairs: Array<{ left: string; right: string; value: number; isExplicit: boolean }> = [];

    // 1. Existing explicit pairs involving activeGlyphName
    for (const k of view.kerning) {
      if (k.left === activeGlyphName || k.right === activeGlyphName) {
        const key = `${k.left}/${k.right}`;
        if (!seen.has(key)) {
          seen.add(key);
          pairs.push({ left: k.left, right: k.right, value: k.value, isExplicit: true });
        }
      }
    }

    // 2. Pair activeGlyphName with every other open glyph so user can inspect & adjust any pair directly
    const openNames = Object.keys(project.glyphs).filter(
      (n) => n !== ".notdef" && n !== "space"
    );
    for (const other of openNames) {
      const k1 = `${activeGlyphName}/${other}`;
      if (!seen.has(k1)) {
        seen.add(k1);
        pairs.push({
          left: activeGlyphName,
          right: other,
          value: getKerningValue(view, activeGlyphName, other).value,
          isExplicit: false
        });
      }
      if (other !== activeGlyphName) {
        const k2 = `${other}/${activeGlyphName}`;
        if (!seen.has(k2)) {
          seen.add(k2);
          pairs.push({
            left: other,
            right: activeGlyphName,
            value: getKerningValue(view, other, activeGlyphName).value,
            isExplicit: false
          });
        }
      }
    }

    const q = activeQuery.toLowerCase();
    if (!q) return pairs;
    return pairs.filter(
      (p) =>
        p.left.toLowerCase().includes(q) ||
        p.right.toLowerCase().includes(q) ||
        `${p.left} ${p.right}`.toLowerCase().includes(q)
    );
  }, [project.glyphs, view, activeGlyphName, activeQuery]);

  const findings = useAudit(project);
  const glyphIssues = useMemo(() => {
    if (!activeGlyphName) return [];
    return findings.filter(
      (i) => i.glyphName === activeGlyphName && i.code !== "EMPTY_GLYPH"
    );
  }, [findings, activeGlyphName]);

  const techRows = useMemo(() => {
    const uHex =
      resolvedUnicode !== null
        ? `U+${resolvedUnicode.toString(16).toUpperCase().padStart(4, "0")}`
        : "----";
    const contoursCount = activeLayer?.contours.length ?? 0;
    const nodesCount = activeLayer
      ? activeLayer.contours.reduce((acc, c) => acc + c.nodes.length, 0)
      : 0;
    const bboxW = fullBounds ? Math.round(fullBounds.xMax - fullBounds.xMin) : 0;
    const bboxH = fullBounds ? Math.round(fullBounds.yMax - fullBounds.yMin) : 0;
    const anchors = activeLayer?.anchors ?? [];
    const anchorStr = anchors.length > 0 ? anchors.map((a) => a.name).join(",") : "0";
    const keysStr =
      [
        activeGlyph?.leftMetricsKey ? `L${activeGlyph.leftMetricsKey}` : "",
        activeGlyph?.rightMetricsKey ? `R${activeGlyph.rightMetricsKey}` : "",
        activeGlyph?.widthMetricsKey ? `W${activeGlyph.widthMetricsKey}` : ""
      ]
        .filter(Boolean)
        .join(" ") || "none";
    const firstIssue = glyphIssues[0];
    const preflightVal = firstIssue
      ? `${diagnosticErrorCode(firstIssue.code, firstIssue.severity)} (${glyphIssues.length})`
      : "OK";
    const preflightTone = firstIssue
      ? firstIssue.severity === "error"
        ? "var(--ink-ff)"
        : "var(--ink-d8)"
      : "var(--ink-9e)";

    return [
      { key: "glyph", val: activeGlyphName || "—", tone: "var(--ink-ff)" },
      { key: "unicode", val: uHex, tone: "var(--ink-d8)" },
      {
        key: "bbox.x",
        val: fullBounds ? `${Math.round(fullBounds.xMin)}..${Math.round(fullBounds.xMax)}` : "—",
        tone: "var(--ink-bd)"
      },
      {
        key: "bbox.y",
        val: fullBounds ? `${Math.round(fullBounds.yMin)}..${Math.round(fullBounds.yMax)}` : "—",
        tone: "var(--ink-bd)"
      },
      { key: "size", val: `${bboxW}×${bboxH}`, tone: "var(--ink-bd)" },
      { key: "topology", val: `${contoursCount}c · ${nodesCount}n`, tone: "var(--ink-bd)" },
      { key: "keys", val: keysStr, tone: "var(--ink-bd)" },
      { key: "anchors", val: anchorStr, tone: "var(--ink-bd)" },
      { key: "preflight", val: preflightVal, tone: preflightTone }
    ];
  }, [
    activeGlyphName,
    resolvedUnicode,
    fullBounds,
    activeLayer,
    activeGlyph,
    glyphIssues
  ]);

  const isExpanded = panelSize.h >= 76;
  const isWide = panelSize.w >= 540;

  const handleCopyReport = () => {
    const lines = [
      "# Glyphs Metrics",
      ...allGlyphRows.map((r) => `${r.name}\t${r.uHex}\tLSB:${r.lsb}\tRSB:${r.rsb}\tW:${r.width}`),
      "",
      `# Kerning (${activeGlyphName ?? ""})`,
      ...activeGlyphPairs
        .filter((p) => p.value !== 0 || p.isExplicit)
        .map((p) => `${p.left}/${p.right}\t${p.value}`)
    ];
    try {
      navigator.clipboard?.writeText(lines.join("\n")).catch(() => {});
    } catch {
      // Ignore clipboard errors
    }
  };

  const renderGlyphsMatrix = () => {
    const emptyCount = Math.max(0, MIN_IDE_LINES - Math.max(1, allGlyphRows.length));
    return (
      <LetterTable
        activeGlyphName={activeGlyphName}
        activeQuery={activeQuery}
        allGlyphRows={allGlyphRows}
        dispatch={dispatch}
        emptyCount={emptyCount}
      />
    );
  };

  /** A letter as it looks, a class by its short name. */
  const labelOf = (name: string) => project.glyphs[name]?.character ?? name.replace(/^@MMK_[LR]_/, "@");

  const renderKerningInspector = () => {
    const emptyCount = Math.max(0, MIN_IDE_LINES - Math.max(1, activeGlyphPairs.length));
    return (
      <PairTable
        activeGlyphName={activeGlyphName}
        activeGlyphPairs={activeGlyphPairs}
        activeQuery={activeQuery}
        dispatch={dispatch}
        emptyCount={emptyCount}
        labelOf={labelOf}
        masterId={masterId}
        project={project}
      />
    );
  };

  const renderTelemetry = () => (
    <FactTable
      techRows={techRows}
    />
  );

  return (
    <div
      className="ai-shell"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        justifyContent: "flex-start"
      }}
    >
      <SpacingStrip
        activeGlyph={activeGlyph}
        activeGlyphName={activeGlyphName}
        autoFitArtboard={autoFitArtboard}
        commitMetricsKeyOrNumber={commitMetricsKeyOrNumber}
        currentLsb={currentLsb}
        currentRsb={currentRsb}
        currentWidth={currentWidth}
        focusedFieldRef={focusedFieldRef}
        handleAutoSpaceAll={handleAutoSpaceAll}
        handleChangeLsb={handleChangeLsb}
        handleChangeRsb={handleChangeRsb}
        handleChangeWidth={handleChangeWidth}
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

      {/* Expanded Multi-Column IDE Technical Metrics & Per-Glyph Kerning Workspace */}
      {isExpanded && (
        <>
          {showFilter && (
            <div
              className="ai-kern-filter-wrap"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 8px",
                borderBottom: "1px solid var(--ai-border)",
                flexShrink: 0
              }}
            >
              <input
                className="ai-kern-filter-input"
                autoFocus
                style={{ flex: 1, minWidth: 0 }}
                placeholder="Filter glyphs or kerning pairs..."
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

          {isWide ? (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "grid",
                gridTemplateColumns: showTelemetry
                  ? "minmax(220px, 1.25fr) minmax(170px, 1fr) minmax(170px, 0.9fr)"
                  : "minmax(240px, 1.3fr) minmax(200px, 1fr)",
                overflow: "hidden"
              }}
            >
              <div style={{ display: "flex", minHeight: 0, minWidth: 0, borderRight: "1px solid var(--line-2b)" }}>
                {renderGlyphsMatrix()}
              </div>
              <div
                style={{
                  display: "flex",
                  minHeight: 0,
                  minWidth: 0,
                  borderRight: showTelemetry ? "1px solid var(--line-2b)" : "none"
                }}
              >
                {renderKerningInspector()}
              </div>
              {showTelemetry && (
                <div style={{ display: "flex", minHeight: 0, minWidth: 0 }}>
                  {renderTelemetry()}
                </div>
              )}
            </div>
          ) : (
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
              {narrowTab === "glyphs" && renderGlyphsMatrix()}
              {narrowTab === "kerning" && renderKerningInspector()}
              {narrowTab === "telemetry" && renderTelemetry()}
            </div>
          )}

          <SpacingTools
            currentLsb={currentLsb}
            currentRsb={currentRsb}
            handleAutoKernAll={handleAutoKernAll}
            handleCopyReport={handleCopyReport}
            handleEqualizeSb={handleEqualizeSb}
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
