import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  applyMetricsKeys,
  auditProject,
  autoKernProject,
  autoSpaceProject,
  codepointForGlyphName,
  contoursBounds,
  getKerningValue,
  setKerningPair
} from "@ductus/font-engine";
import {
  focusExistingGlyphArtboardInIllustrator,
  getActiveGlyphFromIllustrator,
  isRunningInIllustrator,
  readAutoFitSetting,
  setAutoFitInIllustrator,
  updateGlyphArtboardMetricsInIllustrator,
  writeAutoFitSetting,
  type ActiveIllustratorGlyph
} from "../lib/cep";
import { diagnosticErrorCode } from "../lib/diagnostic-codes";
import {
  defaultAdvanceForGlyph,
  defaultSidebearingsForGlyph,
  getContoursHorizontalBounds,
  shiftContoursX
} from "../lib/glyph-metrics";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import {
  getActiveGlyphLayer,
  updateActiveGlyphLayer,
  useStudio
} from "../state/project-store";

const MIN_IDE_LINES = 20;

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const parts = text.split(new RegExp(`(${escapeRegExp(q)})`, "gi"));
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="ai-fea-match">
        {p}
      </mark>
    ) : (
      <React.Fragment key={i}>{p}</React.Fragment>
    )
  );
}

export function SpacingView() {
  const { state, dispatch } = useStudio();
  const { project } = state;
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
          setLiveGlyph(res);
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
    () => (activeLayer ? getContoursHorizontalBounds(activeLayer.contours) : null),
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
      const cascaded = applyMetricsKeys(updated);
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
      const applied = applyMetricsKeys(withKey);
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
    const res = autoSpaceProject(project);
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
    const next = autoKernProject(project);
    dispatch({ type: "COMMIT_PROJECT", project: next.project });
  };

  const activeQuery = showFilter ? filter.trim() : "";

  // All open glyphs matrix for per-glyph inspection
  const allGlyphRows = useMemo(() => {
    const q = activeQuery.toLowerCase();
    const list = Object.values(project.glyphs)
      .filter((g) => g.name !== ".notdef" && g.name !== "space")
      .map((g) => {
        const layer = getActiveGlyphLayer(project, g);
        const bounds = getContoursHorizontalBounds(layer.contours);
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
        const pairs = project.kerning.filter(
          (k) => k.left === g.name || k.right === g.name
        ).length;
        return {
          name: g.name,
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
        r.name.toLowerCase().includes(q) || r.uHex.toLowerCase().includes(q)
    );
  }, [project, activeQuery]);

  // Live kerning pairs for the active glyph against every other open glyph
  const activeGlyphPairs = useMemo(() => {
    if (!activeGlyphName) return [];
    const seen = new Set<string>();
    const pairs: Array<{ left: string; right: string; value: number; isExplicit: boolean }> = [];

    // 1. Existing explicit pairs involving activeGlyphName
    for (const k of project.kerning) {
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
          value: getKerningValue(project, activeGlyphName, other).value,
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
            value: getKerningValue(project, other, activeGlyphName).value,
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
  }, [project, activeGlyphName, activeQuery]);

  const glyphIssues = useMemo(() => {
    if (!activeGlyphName) return [];
    return auditProject(project).filter(
      (i) => i.glyphName === activeGlyphName && i.code !== "EMPTY_GLYPH"
    );
  }, [project, activeGlyphName]);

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
        ? "#ff7b72"
        : "#f5a623"
      : "#7cc68d";

    return [
      { key: "glyph", val: activeGlyphName || "—", tone: "#ffffff" },
      { key: "unicode", val: uHex, tone: "#d8d8d8" },
      {
        key: "bbox.x",
        val: fullBounds ? `${Math.round(fullBounds.xMin)}..${Math.round(fullBounds.xMax)}` : "—",
        tone: "#bdbdbd"
      },
      {
        key: "bbox.y",
        val: fullBounds ? `${Math.round(fullBounds.yMin)}..${Math.round(fullBounds.yMax)}` : "—",
        tone: "#bdbdbd"
      },
      { key: "size", val: `${bboxW}×${bboxH}`, tone: "#bdbdbd" },
      { key: "topology", val: `${contoursCount}c · ${nodesCount}n`, tone: "#bdbdbd" },
      { key: "keys", val: keysStr, tone: "#bdbdbd" },
      { key: "anchors", val: anchorStr, tone: "#bdbdbd" },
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
      <div
        className="ai-term-box ai-term-box--right-gutter ai-mono"
        style={{ ["--rg-w" as string]: "118px" }}
      >
        {allGlyphRows.length === 0 ? (
          <div
            className="ai-term-row"
            style={{ gridTemplateColumns: "25px minmax(0, 1fr) 119px", paddingRight: 0, cursor: "default" }}
          >
            <span className="ai-term-ln">1</span>
            <span className="ai-term-label" style={{ color: "#808080" }}>
              no open glyphs
            </span>
            <span className="ai-term-rg" />
          </div>
        ) : (
          allGlyphRows.map((row, idx) => {
            const isSelected = row.name === activeGlyphName;
            return (
              <div
                key={row.name}
                className={`ai-term-row ${isSelected ? "is-selected" : ""}`}
                style={{ gridTemplateColumns: "25px minmax(0, 1fr) 54px 119px", paddingRight: 0 }}
                onClick={() => {
                  dispatch({ type: "SELECT_GLYPH", name: row.name });
                  focusExistingGlyphArtboardInIllustrator(row.name);
                }}
                title={`${row.name} (${row.uHex}) — LSB ${row.lsb} / RSB ${row.rsb} / W ${row.width}`}
              >
                <span className="ai-term-ln">{idx + 1}</span>
                <span
                  className="ai-term-label"
                  style={{
                    color: isSelected ? "#ffffff" : "#dcdcdc",
                    fontWeight: isSelected ? 600 : 400
                  }}
                >
                  {highlightText(row.name, activeQuery)}
                </span>
                <span
                  style={{
                    fontSize: 9.5,
                    color: isSelected ? "#d0d0d0" : "#7e7e7e",
                    textAlign: "right",
                    paddingRight: 6
                  }}
                >
                  {row.uHex}
                </span>
                <span
                  className="ai-term-rg"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr 1fr",
                    gap: 2,
                    padding: "0 5px",
                    fontSize: 10
                  }}
                >
                  <span style={{ textAlign: "right", color: isSelected ? "#ffffff" : "#9e9e9e" }} title="LSB">
                    {row.lsb}
                  </span>
                  <span style={{ textAlign: "right", color: isSelected ? "#ffffff" : "#9e9e9e" }} title="RSB">
                    {row.rsb}
                  </span>
                  <span style={{ textAlign: "right", color: isSelected ? "#ffffff" : "#d0d0d0", fontWeight: 600 }} title="Width">
                    {row.width}
                  </span>
                </span>
              </div>
            );
          })
        )}
        {Array.from({ length: emptyCount }, (_, i) => (
          <div
            key={`gm-empty-${i}`}
            className="ai-term-row"
            style={{
              gridTemplateColumns: "25px minmax(0, 1fr) 119px",
              paddingRight: 0,
              cursor: "default",
              pointerEvents: "none"
            }}
          >
            <span className="ai-term-ln">{Math.max(1, allGlyphRows.length) + i + 1}</span>
            <span className="ai-term-label" />
            <span className="ai-term-rg" />
          </div>
        ))}
      </div>
    );
  };

  const renderKerningInspector = () => {
    const emptyCount = Math.max(0, MIN_IDE_LINES - Math.max(1, activeGlyphPairs.length));
    return (
      <div
        className="ai-term-box ai-term-box--right-gutter ai-mono"
        style={{ ["--rg-w" as string]: "54px" }}
      >
        {activeGlyphPairs.length === 0 ? (
          <div
            className="ai-term-row"
            style={{ gridTemplateColumns: "25px minmax(0, 1fr) 55px", paddingRight: 0, cursor: "default" }}
          >
            <span className="ai-term-ln">1</span>
            <span className="ai-term-label" style={{ color: "#808080" }}>
              no pairs for {activeGlyphName || "glyph"}
            </span>
            <span className="ai-term-rg" />
          </div>
        ) : (
          activeGlyphPairs.map((pair, idx) => {
            const nonZero = pair.value !== 0;
            return (
              <div
                key={`${pair.left}/${pair.right}`}
                className={`ai-term-row ${nonZero ? "is-selected" : ""}`}
                style={{ gridTemplateColumns: "25px minmax(0, 1fr) 55px", paddingRight: 0 }}
                title={`${pair.left} / ${pair.right} kerning (↑/↓ ±1, Shift ±10)`}
              >
                <span className="ai-term-ln">{idx + 1}</span>
                <span
                  className="ai-term-label"
                  style={{ color: nonZero ? "#ffffff" : "#bdbdbd" }}
                >
                  {highlightText(`${pair.left}  ${pair.right}`, activeQuery)}
                </span>
                <span className="ai-term-rg" style={{ padding: "0 4px" }}>
                  <input
                    type="number"
                    className="ai-inline-plain ai-mono"
                    style={{
                      width: "100%",
                      fontSize: 10,
                      textAlign: "right",
                      color: nonZero ? "#ffffff" : "#909090",
                      fontWeight: nonZero ? 600 : 400
                    }}
                    value={pair.value}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (!Number.isNaN(v)) {
                        dispatch({
                          type: "COMMIT_PROJECT",
                          project: setKerningPair(project, pair.left, pair.right, Math.round(v))
                        });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        dispatch({
                          type: "COMMIT_PROJECT",
                          project: setKerningPair(
                            project,
                            pair.left,
                            pair.right,
                            pair.value + (e.shiftKey ? 10 : 1)
                          )
                        });
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        dispatch({
                          type: "COMMIT_PROJECT",
                          project: setKerningPair(
                            project,
                            pair.left,
                            pair.right,
                            pair.value - (e.shiftKey ? 10 : 1)
                          )
                        });
                      }
                    }}
                  />
                </span>
              </div>
            );
          })
        )}
        {Array.from({ length: emptyCount }, (_, i) => (
          <div
            key={`kp-empty-${i}`}
            className="ai-term-row"
            style={{
              gridTemplateColumns: "25px minmax(0, 1fr) 55px",
              paddingRight: 0,
              cursor: "default",
              pointerEvents: "none"
            }}
          >
            <span className="ai-term-ln">{Math.max(1, activeGlyphPairs.length) + i + 1}</span>
            <span className="ai-term-label" />
            <span className="ai-term-rg" />
          </div>
        ))}
      </div>
    );
  };

  const renderTelemetry = () => (
    <div
      className="ai-term-box ai-term-box--right-gutter ai-mono"
      style={{ ["--rg-w" as string]: "86px" }}
    >
      {techRows.map((row, idx) => (
        <div
          key={row.key}
          className="ai-term-row"
          style={{
            gridTemplateColumns: "25px minmax(0, 1fr) 87px",
            paddingRight: 0,
            cursor: "default"
          }}
        >
          <span className="ai-term-ln">{idx + 1}</span>
          <span className="ai-term-label" style={{ color: "#a8a8a8" }}>
            {row.key}
          </span>
          <span className="ai-term-rg" style={{ color: row.tone, fontSize: 10 }}>
            {row.val}
          </span>
        </div>
      ))}
    </div>
  );

  return (
    <div
      className="ai-shell"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        justifyContent: isExpanded ? "flex-start" : "center"
      }}
    >
      <div
        className="ai-metrics-strip"
        style={{
          borderTop: "none",
          borderBottom: isExpanded ? "1px solid var(--ai-border)" : "none",
          height: isExpanded ? 34 : "100%",
          flexShrink: 0
        }}
        aria-label="Glyph Spacing"
      >
        <label
          className="ai-metric-cell"
          title={`${activeGlyphName || "Glyph"} — Left Sidebearing (number or =H, =O*0.95, =|n)`}
        >
          <span>LSB</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={currentLsb === null && !activeGlyph?.leftMetricsKey}
            value={lsbDraft}
            placeholder="–"
            onFocus={() => {
              focusedFieldRef.current = "lsb";
            }}
            onChange={(e) => setLsbDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitMetricsKeyOrNumber("leftMetricsKey", lsbDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitMetricsKeyOrNumber("leftMetricsKey", lsbDraft);
                return;
              }
              if (currentLsb === null || lsbDraft.trim().startsWith("=")) return;
              if (e.key === "ArrowUp") {
                e.preventDefault();
                handleChangeLsb(currentLsb + (e.shiftKey ? 10 : 1));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                handleChangeLsb(currentLsb - (e.shiftKey ? 10 : 1));
              }
            }}
          />
        </label>

        <label
          className="ai-metric-cell"
          title={`${activeGlyphName || "Glyph"} — Right Sidebearing (number or =H, =O, =|n)`}
        >
          <span>RSB</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={currentRsb === null && !activeGlyph?.rightMetricsKey}
            value={rsbDraft}
            placeholder="–"
            onFocus={() => {
              focusedFieldRef.current = "rsb";
            }}
            onChange={(e) => setRsbDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitMetricsKeyOrNumber("rightMetricsKey", rsbDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitMetricsKeyOrNumber("rightMetricsKey", rsbDraft);
                return;
              }
              if (currentRsb === null || rsbDraft.trim().startsWith("=")) return;
              if (e.key === "ArrowUp") {
                e.preventDefault();
                handleChangeRsb(currentRsb + (e.shiftKey ? 10 : 1));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                handleChangeRsb(currentRsb - (e.shiftKey ? 10 : 1));
              }
            }}
          />
        </label>

        <label
          className="ai-metric-cell"
          title={`${activeGlyphName || "Glyph"} — Advance Width (number or =H)`}
        >
          <span>W</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={!activeGlyphName}
            value={widthDraft}
            onFocus={() => {
              focusedFieldRef.current = "width";
            }}
            onChange={(e) => setWidthDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitMetricsKeyOrNumber("widthMetricsKey", widthDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitMetricsKeyOrNumber("widthMetricsKey", widthDraft);
                return;
              }
              if (widthDraft.trim().startsWith("=")) return;
              if (e.key === "ArrowUp") {
                e.preventDefault();
                handleChangeWidth(currentWidth + (e.shiftKey ? 10 : 1));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                handleChangeWidth(currentWidth - (e.shiftKey ? 10 : 1));
              }
            }}
          />
        </label>

        <button
          className="ai-flat-icon-btn"
          style={{ width: 22, height: 20, flexShrink: 0 }}
          onClick={handleAutoSpaceAll}
          title="Smart Optical Auto-Space all drawn glyphs"
          aria-label="Auto-Space"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 7h10M4.5 4.5L2 7l2.5 2.5M9.5 4.5L12 7l-2.5 2.5" />
          </svg>
        </button>

        <button
          className={`ai-flat-icon-btn ${autoFitArtboard ? "is-active" : ""}`}
          style={{ width: 22, height: 20, flexShrink: 0 }}
          onClick={toggleAutoFit}
          title={
            autoFitArtboard
              ? "Auto-fit artboard ON (expands with glyph, click to lock)"
              : "Artboard width LOCKED (click to enable auto-fit)"
          }
          aria-label={autoFitArtboard ? "Lock Artboard Width" : "Enable Auto-Fit Artboard"}
        >
          {autoFitArtboard ? (
            <svg
              width="12"
              height="12"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="6.5" width="8" height="5.5" rx="1" />
              <path d="M5 6.5V4.5a2 2 0 0 1 3.8-.8" />
            </svg>
          ) : (
            <svg
              width="12"
              height="12"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="6.5" width="8" height="5.5" rx="1" />
              <path d="M5 6.5V4.5a2 2 0 0 1 4 0v2" />
            </svg>
          )}
        </button>
      </div>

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
              <div style={{ display: "flex", minHeight: 0, minWidth: 0, borderRight: "1px solid #2b2b2b" }}>
                {renderGlyphsMatrix()}
              </div>
              <div
                style={{
                  display: "flex",
                  minHeight: 0,
                  minWidth: 0,
                  borderRight: showTelemetry ? "1px solid #2b2b2b" : "none"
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

          <footer className="ai-native-footer" style={{ justifyContent: "space-between", padding: "0 4px" }}>
            <div className="ai-row" style={{ gap: 2 }}>
              <button
                type="button"
                className={`ai-flat-icon-btn ${showFilter ? "is-active" : ""}`}
                title="Filter Glyphs & Kerning Pairs"
                aria-label="Filter"
                onClick={() =>
                  setShowFilter((v) => {
                    if (v) setFilter("");
                    return !v;
                  })
                }
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="7" cy="7" r="4.3" />
                  <line x1="10.3" y1="10.3" x2="13.5" y2="13.5" />
                </svg>
              </button>
              {!isWide ? (
                <>
                  <button
                    type="button"
                    className={`ai-flat-icon-btn ${narrowTab === "glyphs" ? "is-active" : ""}`}
                    title="All Glyphs Metrics Matrix"
                    aria-label="Glyphs Matrix"
                    onClick={() => setNarrowTab("glyphs")}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
                      <line x1="3" y1="4.5" x2="13" y2="4.5" />
                      <line x1="3" y1="8" x2="13" y2="8" />
                      <line x1="3" y1="11.5" x2="13" y2="11.5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`ai-flat-icon-btn ${narrowTab === "kerning" ? "is-active" : ""}`}
                    title="Active Glyph Kerning Pairs"
                    aria-label="Kerning Pairs"
                    onClick={() => setNarrowTab("kerning")}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2 10.2 L4.3 3.4 L6.6 10.2 M2.8 8 H5.8" />
                      <path d="M9.4 3.4 L11.7 10.2 L14 3.4" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`ai-flat-icon-btn ${narrowTab === "telemetry" ? "is-active" : ""}`}
                    title="Active Glyph Technical Telemetry"
                    aria-label="Telemetry"
                    onClick={() => setNarrowTab("telemetry")}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="8" cy="8" r="5.5" />
                      <line x1="8" y1="7.2" x2="8" y2="11" />
                      <circle cx="8" cy="4.8" r="0.7" fill="currentColor" stroke="none" />
                    </svg>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={`ai-flat-icon-btn ${showTelemetry ? "is-active" : ""}`}
                  title="Toggle 3rd Telemetry Column"
                  aria-label="Toggle Telemetry Column"
                  onClick={() => setShowTelemetry((v) => !v)}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="2.8" width="12" height="10.4" rx="1" />
                    <line x1="6" y1="2.8" x2="6" y2="13.2" />
                    <line x1="10" y1="2.8" x2="10" y2="13.2" />
                  </svg>
                </button>
              )}
            </div>

            <div className="ai-row" style={{ gap: 2 }}>
              <button
                type="button"
                className="ai-flat-icon-btn"
                title="Equalize LSB & RSB (Center Glyph)"
                aria-label="Equalize Sidebearings"
                disabled={currentLsb === null || currentRsb === null}
                onClick={handleEqualizeSb}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
                  <line x1="8" y1="2.5" x2="8" y2="13.5" />
                  <rect x="3.5" y="4.5" width="9" height="2.6" rx="0.4" />
                  <rect x="5" y="9" width="6" height="2.6" rx="0.4" />
                </svg>
              </button>
              <button
                type="button"
                className="ai-flat-icon-btn"
                title="Optical Auto-Kern All Open Glyphs"
                aria-label="Auto-Kern"
                onClick={handleAutoKernAll}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1M4.2 8.2l-1-1" />
                </svg>
              </button>
              <button
                type="button"
                className="ai-flat-icon-btn"
                title="Copy Metrics & Kerning Table"
                aria-label="Copy Report"
                onClick={handleCopyReport}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="5.5" y="5.5" width="7.5" height="8" rx="1" />
                  <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h1.5" />
                </svg>
              </button>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
