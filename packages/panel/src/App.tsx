import React, { useEffect, useMemo, useRef, useState } from "react";
import type { IllustratorThemeId } from "@ductus/shared";
import { compileTTF } from "@ductus/compiler";
import {
  applyMetricsKeys,
  autoSpaceProject,
  buildAllComposites,
  codepointForGlyphName,
  glyphNameForCodepoint,
  illustratorDrawingToContours,
  parseUfo,
  serializeUfoSources
} from "@ductus/font-engine";
import {
  autoFitArtboardsInIllustrator,
  detectIllustratorTheme,
  getActiveGlyphFromIllustrator,
  getDocumentSignatureFromIllustrator,
  prepareDocumentInIllustrator,
  insertLiveTypeSampleInIllustrator,
  isRunningInIllustrator,
  openKerningExtension,
  openMastersExtension,
  openOrCreateGlyphArtboardInIllustrator,
  openSpacingExtension,
  pullArtboardsFromIllustrator,
  readAutoFitSetting,
  resizeCepPanel,
  setAutoFitInIllustrator,
  subscribeThemeChanges,
  updateGlyphArtboardMetricsInIllustrator,
  writeAutoFitSetting,
  type ActiveIllustratorGlyph
} from "./lib/cep";
import {
  defaultAdvanceForGlyph,
  defaultSidebearingsForGlyph,
  getContoursHorizontalBounds,
  shiftContoursX
} from "./lib/glyph-metrics";
import { hotInstallLiveFont } from "./lib/live-font";
import { connectMcpBridge } from "./lib/bridge";
import { UNICODE_BLOCKS } from "./data/unicode-blocks";
import { DEMO_PROJECT } from "./data/demo-project";
import {
  getActiveGlyphLayer,
  StudioProvider,
  updateActiveGlyphLayer,
  useStudio
} from "./state/project-store";
import { MenuSelect, type MenuOption } from "./components/MenuSelect";
import {
  IconExport,
  IconSync,
  IconTypeTool
} from "./components/Icons";
import { GlyphsView, type GlyphSlot } from "./views/GlyphsView";
import { KerningView } from "./views/KerningView";
import { MastersView } from "./views/MastersView";
import { FeaturesView } from "./views/FeaturesView";
import { ExportView } from "./views/ExportView";

type DrawerTab = "kerning" | "masters" | "opentype" | "export";

const COMPACT_WIDTH = 360;
const EXPANDED_WIDTH = 620;

function MastersPanelShell() {
  const { state, dispatch } = useStudio();
  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-ai-theme", theme);
    root.classList.remove("spectrum--darkest", "spectrum--dark", "spectrum--light");
    if (theme === "darkest") root.classList.add("spectrum--darkest");
    else if (theme === "medium-dark") root.classList.add("spectrum--dark");
    else root.classList.add("spectrum--light");
  }, [theme]);

  useEffect(() => subscribeThemeChanges(setTheme), []);

  // Live-track whichever glyph artboard or shape the user clicks/edits in Illustrator
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    let busy = false;
    const id = window.setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const { glyphName } = await getActiveGlyphFromIllustrator();
        if (glyphName && glyphName !== state.selectedGlyphName) {
          dispatch({ type: "SELECT_GLYPH", name: glyphName });
        }
      } catch {
        // Ignore transient busy states during drag
      } finally {
        busy = false;
      }
    }, 450);
    return () => window.clearInterval(id);
  }, [dispatch, state.selectedGlyphName]);

  return (
    <div className="ai-shell">
      <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
        <MastersView />
      </div>
    </div>
  );
}

function KerningPanelShell() {
  const { state, dispatch } = useStudio();
  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-ai-theme", theme);
    root.classList.remove("spectrum--darkest", "spectrum--dark", "spectrum--light");
    if (theme === "darkest") root.classList.add("spectrum--darkest");
    else if (theme === "medium-dark") root.classList.add("spectrum--dark");
    else root.classList.add("spectrum--light");
  }, [theme]);

  useEffect(() => subscribeThemeChanges(setTheme), []);

  // Live-track whichever glyph artboard or shape the user clicks/edits in Illustrator
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    let busy = false;
    const id = window.setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const { glyphName } = await getActiveGlyphFromIllustrator();
        if (glyphName && glyphName !== state.selectedGlyphName) {
          dispatch({ type: "SELECT_GLYPH", name: glyphName });
        }
      } catch {
        // Ignore transient busy states during drag
      } finally {
        busy = false;
      }
    }, 450);
    return () => window.clearInterval(id);
  }, [dispatch, state.selectedGlyphName]);

  return (
    <div className="ai-shell">
      <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
        <KerningView />
      </div>
    </div>
  );
}

function SpacingPanelShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());
  const [autoFitArtboard, setAutoFitArtboard] = useState<boolean>(() => readAutoFitSetting());
  const [liveGlyph, setLiveGlyph] = useState<ActiveIllustratorGlyph | null>(null);
  const focusedFieldRef = useRef<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-ai-theme", theme);
    root.classList.remove("spectrum--darkest", "spectrum--dark", "spectrum--light");
    if (theme === "darkest") root.classList.add("spectrum--darkest");
    else if (theme === "medium-dark") root.classList.add("spectrum--dark");
    else root.classList.add("spectrum--light");
  }, [theme]);

  useEffect(() => subscribeThemeChanges(setTheme), []);

  // Poll Illustrator directly for the active artboard/selection and its live metrics
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await getActiveGlyphFromIllustrator(project.metrics.unitsPerEm);
        if (res.glyphName) {
          setLiveGlyph(res);
          if (typeof res.autoFit === "boolean") setAutoFitArtboard(res.autoFit);
          if (res.glyphName !== state.selectedGlyphName) {
            dispatch({ type: "SELECT_GLYPH", name: res.glyphName });
          }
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

  const applyDirectSpacing = (nextWidth: number, deltaLsb = 0) => {
    if (!activeGlyphName) return;
    const clampedWidth = Math.max(0, Math.round(nextWidth));
    if (activeGlyph) {
      const updated = updateActiveGlyphLayer(project, activeGlyphName, (layer) => ({
        ...layer,
        advanceWidth: clampedWidth,
        contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
      }));
      const cascaded = applyMetricsKeys(updated);
      dispatch({ type: "COMMIT_PROJECT", project: cascaded.project });
    }
    if (isRunningInIllustrator()) {
      updateGlyphArtboardMetricsInIllustrator({
        glyphName: activeGlyphName,
        advanceWidth: clampedWidth,
        deltaLsb,
        unitsPerEm: project.metrics.unitsPerEm
      }).catch(() => {});
    }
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

  return (
    <div className="ai-shell" style={{ justifyContent: "center" }}>
      <div className="ai-metrics-strip" style={{ borderTop: "none", height: "100%" }} aria-label="Glyph Spacing">
        <label className="ai-metric-cell" title={`${activeGlyphName || "Glyph"} — Left Sidebearing (number or =H, =O*0.95, =|n)`}>
          <span>LSB</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={currentLsb === null && !activeGlyph?.leftMetricsKey}
            value={lsbDraft}
            placeholder="–"
            onFocus={() => { focusedFieldRef.current = "lsb"; }}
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

        <label className="ai-metric-cell" title={`${activeGlyphName || "Glyph"} — Right Sidebearing (number or =H, =O, =|n)`}>
          <span>RSB</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={currentRsb === null && !activeGlyph?.rightMetricsKey}
            value={rsbDraft}
            placeholder="–"
            onFocus={() => { focusedFieldRef.current = "rsb"; }}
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

        <label className="ai-metric-cell" title={`${activeGlyphName || "Glyph"} — Advance Width (number or =H)`}>
          <span>W</span>
          <input
            type="text"
            className="ai-metric-input ai-mono"
            disabled={!activeGlyphName}
            value={widthDraft}
            onFocus={() => { focusedFieldRef.current = "width"; }}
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
          onClick={() => {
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
          }}
          title="Smart Optical Auto-Space all drawn glyphs"
          aria-label="Auto-Space"
        >
          <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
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
            <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="6.5" width="8" height="5.5" rx="1" />
              <path d="M5 6.5V4.5a2 2 0 0 1 3.8-.8" />
            </svg>
          ) : (
            <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="6.5" width="8" height="5.5" rx="1" />
              <path d="M5 6.5V4.5a2 2 0 0 1 4 0v2" />
            </svg>
          )}
        </button>
      </div>
    </div>
  );
}

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());
  const [blockId, setBlockId] = useState<string>("entire");
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [showAddBar, setShowAddBar] = useState(false);
  const [anyCharInput, setAnyCharInput] = useState("");
  const [mcpConnected, setMcpConnected] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<GlyphSlot | null>({
    name: "A",
    unicode: 0x0041,
    char: "A",
    drawn: true
  });
  const [hoveredSlot, setHoveredSlot] = useState<GlyphSlot | null>(null);

  const ufoOpenRef = useRef<HTMLInputElement | null>(null);
  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const lastSigRef = useRef<string>("");
  const syncingRef = useRef<boolean>(false);
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-ai-theme", theme);
    root.classList.remove("spectrum--darkest", "spectrum--dark", "spectrum--light");
    if (theme === "darkest") root.classList.add("spectrum--darkest");
    else if (theme === "medium-dark") root.classList.add("spectrum--dark");
    else root.classList.add("spectrum--light");
  }, [theme]);

  useEffect(() => {
    const unsub = subscribeThemeChanges(setTheme);
    if (!isRunningInIllustrator()) return unsub;

    const activeMaster = projectRef.current.masters.find(
      (m) => m.id === projectRef.current.activeMasterId
    );
    prepareDocumentInIllustrator({
      familyName: projectRef.current.familyName,
      layerName: activeMaster?.illustratorLayerName
    })
      .then(() => syncFromIllustrator(true))
      .catch(() => {});

    // Live auto-sync watcher: whenever the user draws, edits, or deletes on any artboard,
    // update the panel glyph cards and live Type Tool font automatically.
    const interval = window.setInterval(async () => {
      if (syncingRef.current) return;
      try {
        const { sig } = await getDocumentSignatureFromIllustrator();
        if (sig && sig !== lastSigRef.current) {
          lastSigRef.current = sig;
          await syncFromIllustrator(true);
        }
      } catch {
        // Ignore transient busy states while user is mid-drag in Illustrator
      }
    }, 1200);

    return () => {
      window.clearInterval(interval);
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return connectMcpBridge({
      getProject: () => projectRef.current,
      setProject: (next) =>
        dispatch({ type: "COMMIT_PROJECT", project: next, message: "Synced from MCP" }),
      onStatusChange: setMcpConnected
    });
  }, [dispatch]);

  useEffect(() => {
    if (!flyoutOpen) return;
    const onDown = (e: MouseEvent) => {
      if (flyoutRef.current && !flyoutRef.current.contains(e.target as Node)) {
        setFlyoutOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [flyoutOpen]);

  const toggleDrawer = (tab: DrawerTab) => {
    setDrawerTab((prev) => {
      const next = prev === tab ? null : tab;
      resizeCepPanel(next ? EXPANDED_WIDTH : COMPACT_WIDTH);
      return next;
    });
  };

  const closeDrawer = () => {
    setDrawerTab(null);
    resizeCepPanel(COMPACT_WIDTH);
  };

  const handleActivateSlot = async (slot: GlyphSlot) => {
    setSelectedSlot(slot);
    const existing = project.glyphs[slot.name];
    const activeMaster = project.masters.find((m) => m.id === project.activeMasterId);
    const activeLayer = existing ? getActiveGlyphLayer(project, existing) : null;
    const contours = activeLayer ? activeLayer.contours : [];
    const advanceWidth =
      activeLayer?.advanceWidth ??
      defaultAdvanceForGlyph(slot.char, slot.unicode, project.metrics.unitsPerEm);

    if (!existing) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: {
          ...project,
          glyphs: {
            ...project.glyphs,
            [slot.name]: {
              name: slot.name,
              unicode: slot.unicode,
              character: slot.char,
              status: "draft",
              advanceWidth,
              contours: [],
              anchors: [],
              components: []
            }
          }
        }
      });
    }
    dispatch({ type: "SELECT_GLYPH", name: slot.name });

    if (!isRunningInIllustrator()) {
      dispatch({ type: "SET_STATUS", message: `Selected '${slot.name}'` });
      return;
    }

    try {
      const res = await openOrCreateGlyphArtboardInIllustrator({
        glyphName: slot.name,
        glyphChar: slot.char,
        metrics: project.metrics,
        layerName: activeMaster?.illustratorLayerName,
        cellHeightPt: 180,
        advanceWidth,
        contours
      });
      dispatch({
        type: "SET_STATUS",
        message:
          res.action === "created"
            ? `Artboard '${slot.name}' created`
            : `Artboard '${slot.name}'`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleAddAnyCharacter = async () => {
    const raw = anyCharInput.trim();
    if (!raw) return;

    let unicode: number | null = null;
    let name = raw;
    let char = raw;

    if (/^U\+[0-9A-Fa-f]{4,6}$/i.test(raw)) {
      unicode = parseInt(raw.slice(2), 16);
      name = glyphNameForCodepoint(unicode);
      char = String.fromCodePoint(unicode);
    } else if (Array.from(raw).length === 1) {
      unicode = raw.codePointAt(0) ?? null;
      if (unicode !== null) {
        name = glyphNameForCodepoint(unicode);
        char = raw;
      }
    } else {
      unicode = codepointForGlyphName(raw);
      if (unicode !== null) char = String.fromCodePoint(unicode);
    }

    setAnyCharInput("");
    setShowAddBar(false);
    const existing = project.glyphs[name];
    await handleActivateSlot({
      name,
      unicode,
      char,
      drawn: Boolean(existing && existing.contours.length > 0)
    });
  };

  const syncFromIllustrator = async (silent = false) => {
    if (!isRunningInIllustrator()) {
      if (!silent) {
        dispatch({ type: "SET_STATUS", message: "Sync reads glyph artboards in Illustrator." });
      }
      return;
    }
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      if (readAutoFitSetting()) {
        await autoFitArtboardsInIllustrator({ padPt: 10, gapX: 24 }).catch(() => {});
      }
      const curr = projectRef.current;
      const { artboards } = await pullArtboardsFromIllustrator({
        unitsPerEm: curr.metrics.unitsPerEm,
        descender: curr.metrics.descender
      });

      // Keep space + sync every artboard truthfully (if an artboard is empty, it clears its contours)
      const nextGlyphs: typeof curr.glyphs = {
        space: curr.glyphs.space ?? {
          name: "space",
          unicode: 0x0020,
          character: " ",
          status: "approved",
          advanceWidth: 260,
          contours: [],
          anchors: [],
          components: []
        }
      };

      let drawnCount = 0;
      for (const ab of artboards) {
        const contours =
          ab.drawing.paths.length > 0 ? illustratorDrawingToContours(ab.drawing, true) : [];
        if (contours.length > 0) drawnCount++;
        const existing = curr.glyphs[ab.glyphName];
        const cp = existing?.unicode ?? codepointForGlyphName(ab.glyphName);
        nextGlyphs[ab.glyphName] = {
          name: ab.glyphName,
          unicode: cp,
          character: cp !== null ? String.fromCodePoint(cp) : existing?.character,
          status: contours.length > 0 ? "review" : "draft",
          advanceWidth: Math.round(ab.advanceWidthPt * ab.drawing.unitsPerPoint),
          contours,
          anchors: existing?.anchors ?? [],
          components: existing?.components ?? [],
          sourceDrawing: ab.drawing
        };
      }

      const updatedProject = { ...curr, glyphs: nextGlyphs };
      dispatch({
        type: "REPLACE_PROJECT_TRANSIENT",
        project: updatedProject
      });

      if (drawnCount > 0) {
        const liveRes = hotInstallLiveFont(updatedProject);
        if (!silent) {
          dispatch({
            type: "SET_STATUS",
            message: liveRes.ok
              ? `Synced ${drawnCount} glyph(s) · Live font ready`
              : `Synced ${drawnCount} glyph(s)`
          });
        }
      } else if (!silent) {
        dispatch({ type: "SET_STATUS", message: "No drawn artboards yet" });
      }
    } catch (err) {
      if (!silent) {
        dispatch({
          type: "SET_STATUS",
          message: err instanceof Error ? err.message : String(err)
        });
      }
    } finally {
      syncingRef.current = false;
    }
  };

  const handleSyncFromIllustrator = () => syncFromIllustrator(false);

  const handleLiveTypeOnArtboard = async () => {
    const res = hotInstallLiveFont(project);
    if (!res.ok) {
      dispatch({ type: "SET_STATUS", message: res.error ?? "Live font install failed." });
      return;
    }
    dispatch({ type: "SET_STATUS", message: `Loading '${res.familyName}'...` });
    window.setTimeout(async () => {
      try {
        const ins = await insertLiveTypeSampleInIllustrator({
          postscriptName: res.postscriptName,
          familyName: res.familyName,
          text: "AVO HOT"
        });
        dispatch({
          type: "SET_STATUS",
          message: ins.foundFont
            ? `Typing live with '${res.familyName}'`
            : `Installed '${res.familyName}' in Adobe Fonts`
        });
      } catch (err) {
        dispatch({
          type: "SET_STATUS",
          message: err instanceof Error ? err.message : String(err)
        });
      }
    }, 900);
  };

  const handleNewProject = () => {
    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...DEMO_PROJECT,
        id: `font-${Date.now()}`,
        familyName: "Untitled Sans",
        postscriptName: "UntitledSans-Regular",
        glyphs: {
          space: {
            name: "space",
            unicode: 0x0020,
            character: " ",
            status: "approved",
            advanceWidth: 260,
            contours: [],
            anchors: [],
            components: []
          }
        },
        kerning: []
      },
      message: "New font project"
    });
  };

  const handleOpenUfo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const map = new Map<string, string>();
    for (const file of Array.from(fileList)) {
      const rel = file.webkitRelativePath;
      const idx = rel.indexOf("/");
      map.set(idx >= 0 ? rel.slice(idx + 1) : rel, await file.text());
    }
    try {
      const imported = parseUfo(map);
      dispatch({
        type: "COMMIT_PROJECT",
        project: imported,
        message: `Opened ${imported.familyName}`
      });
    } catch (err) {
      dispatch({ type: "SET_STATUS", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleSaveUfo = () => {
    const files = serializeUfoSources(project);
    const ds = Array.from(files.entries()).find(([k]) => k.endsWith(".designspace"));
    if (ds) {
      const blob = new Blob([ds[1]], { type: "application/xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = ds[0];
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    dispatch({ type: "SET_STATUS", message: `Saved UFO (${files.size} files)` });
  };

  const handleExportTTF = () => {
    try {
      const { bytes, report } = compileTTF(project, {
        format: "ttf",
        quadraticTolerance: 1,
        includeKerning: true,
        includeMarks: true
      });
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: "font/ttf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.postscriptName}.ttf`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      dispatch({
        type: "SET_STATUS",
        message: `Exported ${project.postscriptName}.ttf (${report.glyphCount} glyphs)`
      });
    } catch (err) {
      dispatch({ type: "SET_STATUS", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const showOptions: MenuOption[] = useMemo(
    () =>
      UNICODE_BLOCKS.map((b, idx) => ({
        value: b.id,
        label: b.label,
        dividerBefore: idx === 2 || idx === 7 || idx === 19
      })),
    []
  );

  return (
    <div className="ai-split-shell">
      {/* MAIN PANEL: Clean Native Illustrator Anatomy (Ductus panel = Glyphs) */}
      <div className="ai-main-col" style={{ minWidth: 320 }}>
        {/* ZONE 1: Single-Row Top Bar (Show + Unicode + Native Flyout Menu ≡) */}
        <header className="ai-native-topbar">
          <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
            <span style={{ color: "var(--ai-text-muted)", fontSize: 11 }}>Show:</span>
            <MenuSelect
              value={blockId}
              options={showOptions}
              onChange={setBlockId}
              width={162}
            />
            <span className="ai-mono" style={{ fontSize: 11, color: "var(--ai-text-muted)" }}>
              {(() => {
                const active = hoveredSlot ?? selectedSlot;
                if (active?.unicode !== null && active?.unicode !== undefined) {
                  return `U+${active.unicode.toString(16).toUpperCase().padStart(4, "0")}`;
                }
                return active?.name ?? "";
              })()}
            </span>
          </div>

          <div ref={flyoutRef} className="ai-flyout-wrap">
            <button
              className={`ai-panel-menu-btn ${flyoutOpen ? "is-active" : ""}`}
              onClick={() => setFlyoutOpen((v) => !v)}
              title="Panel Options"
              aria-label="Panel Menu"
            >
              <svg width="12" height="10" viewBox="0 0 14 12" fill="currentColor">
                <rect x="1" y="1" width="12" height="1.3" rx="0.5" />
                <rect x="1" y="5.3" width="12" height="1.3" rx="0.5" />
                <rect x="1" y="9.6" width="12" height="1.3" rx="0.5" />
              </svg>
            </button>

            {flyoutOpen && (
              <div className="ai-flyout-popover">
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    handleNewProject();
                  }}
                >
                  <span>New Project</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    ufoOpenRef.current?.click();
                  }}
                >
                  <span>Open UFO…</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    handleSaveUfo();
                  }}
                >
                  <span>Save UFO…</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    const res = buildAllComposites(project);
                    if (res.built.length > 0) {
                      dispatch({ type: "COMMIT_PROJECT", project: res.project });
                    }
                  }}
                >
                  <span>Build Accents</span>
                </button>
                <div className="ai-menu-divider" />
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    openSpacingExtension();
                  }}
                >
                  <span>Spacing…</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    if (!openKerningExtension()) {
                      toggleDrawer("kerning");
                    }
                  }}
                >
                  <span>Kerning…</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    if (!openMastersExtension()) {
                      toggleDrawer("masters");
                    }
                  }}
                >
                  <span>Masters &amp; Variable…</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    toggleDrawer("opentype");
                  }}
                >
                  <span>Font Info…</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    toggleDrawer("export");
                  }}
                >
                  <span>Export &amp; Preflight…</span>
                </button>
              </div>
            )}
          </div>

          <input
            ref={ufoOpenRef}
            type="file"
            style={{ display: "none" }}
            webkitdirectory=""
            multiple
            onChange={handleOpenUfo}
          />
        </header>

        {/* Optional collapsible Add Any Unicode Character bar */}
        {showAddBar && (
          <div className="ai-inline-add-bar">
            <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ flex: 1 }}>
              <input
                className="spectrum-Textfield-input"
                autoFocus
                placeholder="Type any char in the world or U+XXXX (Enter)..."
                value={anyCharInput}
                onChange={(e) => setAnyCharInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAddAnyCharacter();
                  if (e.key === "Escape") setShowAddBar(false);
                }}
              />
            </div>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              onClick={handleAddAnyCharacter}
            >
              <span className="spectrum-ActionButton-label">Add</span>
            </button>
          </div>
        )}

        {/* ZONE 2: Full-Height Clean Glyph Grid */}
        <GlyphsView
          blockId={blockId}
          search={anyCharInput}
          selectedSlot={selectedSlot}
          onActivateSlot={handleActivateSlot}
          onHoverSlot={setHoveredSlot}
        />

        {/* ZONE 3: Clean Native Illustrator Borderless Footer (right-aligned icons only) */}
        <footer className="ai-native-footer" style={{ justifyContent: "flex-end" }}>
          <div className="ai-row" style={{ gap: 2, flexShrink: 0, paddingRight: 10 }}>
            <button
              className={`ai-flat-icon-btn ${showAddBar ? "is-active" : ""}`}
              onClick={() => setShowAddBar((v) => !v)}
              title="Add any Unicode character (U+XXXX)"
              aria-label="Add Character"
            >
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <line x1="7" y1="2.5" x2="7" y2="11.5" />
                <line x1="2.5" y1="7" x2="11.5" y2="7" />
              </svg>
            </button>
            <button
              className="ai-flat-icon-btn"
              onClick={handleSyncFromIllustrator}
              title="Sync artboards from Illustrator"
              aria-label="Sync"
            >
              <IconSync />
            </button>
            <button
              className="ai-flat-icon-btn"
              onClick={handleLiveTypeOnArtboard}
              title="Live Type (T) - Type immediately with this font in Illustrator"
              aria-label="Live Type"
            >
              <IconTypeTool />
            </button>
            <button
              className="ai-flat-icon-btn"
              onClick={handleExportTTF}
              title="Export TTF"
              aria-label="Export TTF"
            >
              <IconExport />
            </button>
          </div>
        </footer>
      </div>

      {/* RIGHT-EXPANDING NATIVE DRAWER (for Font Info / Export, or Kerning in browser preview) */}
      {drawerTab && (
        <aside className="ai-side-drawer">
          <div className="ai-native-topbar">
            <span style={{ fontSize: 11, fontWeight: 600, color: "#e6e6e6" }}>
              {drawerTab === "kerning" && "Kerning"}
              {drawerTab === "masters" && "Masters & Variable"}
              {drawerTab === "opentype" && "Font Info & OpenType"}
              {drawerTab === "export" && "Export & Preflight"}
            </span>
            <button
              className="ai-flat-icon-btn"
              onClick={closeDrawer}
              title="Close"
              aria-label="Close"
            >
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <line x1="2.5" y1="2.5" x2="9.5" y2="9.5" />
                <line x1="9.5" y1="2.5" x2="2.5" y2="9.5" />
              </svg>
            </button>
          </div>

          <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
            {drawerTab === "kerning" && <KerningView />}
            {drawerTab === "masters" && <MastersView />}
            {drawerTab === "opentype" && <FeaturesView />}
            {drawerTab === "export" && (
              <ExportView
                mcpConnected={mcpConnected}
                onSelectGlyph={(name) => {
                  const g = project.glyphs[name];
                  if (g) {
                    handleActivateSlot({
                      name: g.name,
                      unicode: g.unicode,
                      char: g.character ?? g.name,
                      drawn: g.contours.length > 0
                    });
                  }
                }}
              />
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

export function App() {
  const view =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("view")
      : null;

  return (
    <StudioProvider>
      {view === "kerning" ? (
        <KerningPanelShell />
      ) : view === "spacing" ? (
        <SpacingPanelShell />
      ) : view === "masters" ? (
        <MastersPanelShell />
      ) : (
        <StudioShell />
      )}
    </StudioProvider>
  );
}
