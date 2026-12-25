import React, { useEffect, useMemo, useRef, useState } from "react";
import type { IllustratorThemeId } from "@ductus/shared";
import {
  addExtremes,
  applyMetricsKeys,
  auditProject,
  autoSpaceProject,
  codepointForGlyphName,
  correctDirection,
  glyphNameForCodepoint,
  illustratorDrawingToContours,
  roundContours
} from "@ductus/font-engine";
import {
  autoFitArtboardsInIllustrator,
  detectIllustratorTheme,
  getActiveGlyphFromIllustrator,
  getDocumentSignatureFromIllustrator,
  prepareDocumentInIllustrator,
  insertLiveTypeSampleInIllustrator,
  isRunningInIllustrator,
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
import {
  getActiveGlyphLayer,
  StudioProvider,
  updateActiveGlyphLayer,
  useStudio
} from "./state/project-store";
import { MenuSelect, type MenuOption } from "./components/MenuSelect";
import {
  IconAccents,
  IconAlternates,
  IconExport,
  IconInfo,
  IconKerning,
  IconMasters,
  IconOpenType,
  IconPlus,
  IconProof,
  IconSpacing,
  IconSync,
  IconTypeTool
} from "./components/Icons";
import { GlyphsView, type GlyphSlot } from "./views/GlyphsView";
import { KerningView } from "./views/KerningView";
import { MastersView } from "./views/MastersView";
import { FeaturesView } from "./views/FeaturesView";
import { OpenTypeView } from "./views/OpenTypeView";
import { ExportView } from "./views/ExportView";
import { ProofView } from "./views/ProofView";
import { AccentsView } from "./views/AccentsView";
import { AlternatesView } from "./views/AlternatesView";

type DrawerTab =
  | "kerning"
  | "masters"
  | "proof"
  | "accents"
  | "alternates"
  | "ot"
  | "opentype"
  | "export";

const DRAWER_WIDTH = 274;

function useIllustratorTheme() {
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
}

function SpacingPanelShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const [autoFitArtboard, setAutoFitArtboard] = useState<boolean>(() => readAutoFitSetting());
  const [liveGlyph, setLiveGlyph] = useState<ActiveIllustratorGlyph | null>(null);
  const focusedFieldRef = useRef<string | null>(null);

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
          // Do not stay open on startup when no glyph artboard has been created yet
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
    </div>
  );
}

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const [blockId, setBlockId] = useState<string>("entire");
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [drawerWidth, setDrawerWidth] = useState<number>(DRAWER_WIDTH);
  const [draggingSplit, setDraggingSplit] = useState<boolean>(false);
  const [warningsOpen, setWarningsOpen] = useState(false);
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

  const lastSigRef = useRef<string>("");
  const warningsRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef<boolean>(false);
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    if (!isRunningInIllustrator()) return;

    const activeMaster = projectRef.current.masters.find(
      (m) => m.id === projectRef.current.activeMasterId
    );
    prepareDocumentInIllustrator({
      familyName: projectRef.current.familyName,
      layerName: activeMaster?.illustratorLayerName
    })
      .then(() => syncFromIllustrator(true))
      .catch(() => {});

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
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return connectMcpBridge({
      getProject: () => projectRef.current,
      setProject: (next) =>
        dispatch({
          type: "COMMIT_PROJECT",
          project: {
            ...next,
            aiAssisted: true,
            aiTool: next.aiTool || "Ductus MCP",
            aiTimestamp: next.aiTimestamp || new Date().toISOString().slice(0, 10)
          },
          message: "Synced from MCP"
        }),
      onStatusChange: setMcpConnected
    });
  }, [dispatch]);

  const hasOpenGlyphs = useMemo(
    () => Object.keys(project.glyphs).some((k) => k !== ".notdef" && k !== "space"),
    [project.glyphs]
  );

  useEffect(() => {
    if (!hasOpenGlyphs && drawerTab === "kerning") {
      closeDrawer();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOpenGlyphs, drawerTab]);

  // Keep drawer width safely clamped to window width on resize so nothing ever clips off-screen
  useEffect(() => {
    const onResize = () => {
      setDrawerWidth((w) => {
        const maxW = Math.max(210, window.innerWidth - 150);
        return Math.min(w, maxW);
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const baseWidthRef = useRef<number | null>(null);

  // Guard against Illustrator restoring an old expanded drawer width on startup,
  // and always collapse back to compact width on unload so Illustrator never caches the expanded drawer width.
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    if (window.innerWidth > 460) {
      resizeCepPanel(380, Math.min(window.innerHeight || 480, 520));
    }
    const onBeforeUnload = () => {
      if (baseWidthRef.current !== null) {
        resizeCepPanel(baseWidthRef.current, window.innerHeight);
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const toggleDrawer = (tab: DrawerTab) => {
    setDrawerTab((prev) => {
      const next = prev === tab ? null : tab;
      if (prev === null && next !== null) {
        const currentW = Math.max(320, Math.round(window.innerWidth || 380));
        baseWidthRef.current = currentW;
        resizeCepPanel(currentW + drawerWidth, window.innerHeight);
      } else if (prev !== null && next === null) {
        const targetW =
          baseWidthRef.current ?? Math.max(320, Math.round((window.innerWidth || 654) - drawerWidth));
        baseWidthRef.current = null;
        resizeCepPanel(targetW, window.innerHeight);
      }
      return next;
    });
  };

  const closeDrawer = () => {
    setDrawerTab((prev) => {
      if (prev !== null) {
        const targetW =
          baseWidthRef.current ?? Math.max(320, Math.round((window.innerWidth || 654) - drawerWidth));
        baseWidthRef.current = null;
        resizeCepPanel(targetW, window.innerHeight);
      }
      return null;
    });
  };

  const handleStartSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;
    setDraggingSplit(true);
    const onMove = (ev: MouseEvent) => {
      const dx = startX - ev.clientX;
      const maxW = Math.max(210, Math.min(520, window.innerWidth - 150));
      const nextW = Math.max(210, Math.min(maxW, Math.round(startW + dx)));
      setDrawerWidth(nextW);
    };
    const onUp = () => {
      setDraggingSplit(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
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
      // Automatically open the floating Spacing bar for the newly created/active glyph
      openSpacingExtension();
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

  const warnings = useMemo(() => {
    const raw = auditProject(project).filter(
      (d) => d.severity === "error" || d.severity === "warning"
    );
    // Deduplicate repetitive node-level diagnostics per glyph+code so counts stay crisp and actionable
    const seen = new Set<string>();
    return raw.filter((d) => {
      const k = `${d.glyphName ?? ""}|${d.code}|${d.contourIndex ?? ""}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [project]);

  const handleAutoFixWarnings = () => {
    let next = project;
    const fixableGlyphs = new Set(
      warnings
        .filter((w) =>
          w.glyphName &&
          (w.code === "WRONG_WINDING" ||
            w.code === "MISSING_EXTREMA" ||
            w.code === "NEGATIVE_ADVANCE")
        )
        .map((w) => w.glyphName!)
    );
    for (const gName of fixableGlyphs) {
      next = updateActiveGlyphLayer(next, gName, (layer) => ({
        ...layer,
        advanceWidth: Math.max(0, layer.advanceWidth),
        contours: roundContours(correctDirection(addExtremes(layer.contours)))
      }));
    }
    if (fixableGlyphs.size > 0) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: next,
        message: `Auto-fixed ${fixableGlyphs.size} glyph(s)`
      });
    }
    setWarningsOpen(false);
  };

  useEffect(() => {
    if (!warningsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (warningsRef.current && !warningsRef.current.contains(e.target as Node)) {
        setWarningsOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [warningsOpen]);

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
      {/* MAIN PANEL: Pure Native Illustrator Glyphs Panel (No inner tab bar) */}
      <div className="ai-main-col">
        <header className="ai-native-topbar">
          <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
            <span style={{ color: "var(--ai-text-muted)", fontSize: 11 }}>Show:</span>
            <MenuSelect
              value={blockId}
              options={showOptions}
              onChange={setBlockId}
              width={148}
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

          {warnings.length > 0 && (
            <div ref={warningsRef} className="ai-warning-wrap">
              <button
                type="button"
                className="ai-warning-trigger"
                onClick={() => setWarningsOpen((v) => !v)}
                title="View font preflight warnings"
              >
                <svg width="13" height="12" viewBox="0 0 16 14" aria-hidden="true">
                  <path
                    d="M7.15 1.15a1 1 0 0 1 1.7 0l6.25 10.9A1 1 0 0 1 14.25 13.5H1.75a1 1 0 0 1-.85-1.45L7.15 1.15Z"
                    fill="#f5a623"
                  />
                  <rect x="7.25" y="4.8" width="1.5" height="4.4" rx="0.6" fill="#232323" />
                  <circle cx="8" cy="11.1" r="0.9" fill="#232323" />
                </svg>
                <span className="ai-warning-text">
                  {warnings.length} {warnings.length === 1 ? "Warning" : "Warnings"}
                </span>
              </button>

              {warningsOpen && (
                <div className="ai-warning-popover">
                  <div className="ai-warning-list">
                    {warnings.slice(0, 12).map((w, idx) => (
                      <button
                        key={`${w.code}-${w.glyphName ?? idx}-${idx}`}
                        type="button"
                        className="ai-warning-item"
                        onClick={() => {
                          setWarningsOpen(false);
                          if (w.glyphName && project.glyphs[w.glyphName]) {
                            const g = project.glyphs[w.glyphName];
                            handleActivateSlot({
                              name: g.name,
                              unicode: g.unicode,
                              char: g.character ?? g.name,
                              drawn: g.contours.length > 0
                            });
                          }
                        }}
                      >
                        <span className="ai-warning-glyph ai-mono">
                          {w.glyphName ?? "Font"}
                        </span>
                        <span className="ai-warning-msg">{w.message}</span>
                      </button>
                    ))}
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
                        if (drawerTab !== "export") toggleDrawer("export");
                      }}
                    >
                      Preflight…
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </header>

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

        <GlyphsView
          blockId={blockId}
          search={anyCharInput}
          selectedSlot={selectedSlot}
          onActivateSlot={handleActivateSlot}
          onHoverSlot={setHoveredSlot}
        />

        {/* Clean Native Illustrator Borderless Footer (Uniform 14px Vector Icons) */}
        <footer className="ai-native-footer">
          <button
            className={`ai-flat-icon-btn ${showAddBar ? "is-active" : ""}`}
            onClick={() => setShowAddBar((v) => !v)}
            title="Add Character (U+XXXX)"
            aria-label="Add Character"
          >
            <IconPlus size={14} />
          </button>
          <button
            className="ai-flat-icon-btn"
            onClick={handleSyncFromIllustrator}
            title="Sync Artboards from Illustrator"
            aria-label="Sync"
          >
            <IconSync size={14} />
          </button>
          <button
            className="ai-flat-icon-btn"
            onClick={handleLiveTypeOnArtboard}
            title="Live Type (T)"
            aria-label="Live Type"
          >
            <IconTypeTool size={14} />
          </button>
          <button
            className="ai-flat-icon-btn"
            onClick={() => openSpacingExtension()}
            title="Spacing (LSB / RSB / Width)"
            aria-label="Spacing"
          >
            <IconSpacing size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "kerning" ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={() => toggleDrawer("kerning")}
            title={hasOpenGlyphs ? "Kerning" : "Kerning (open a glyph first)"}
            aria-label="Kerning"
          >
            <IconKerning size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "proof" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("proof")}
            title="Live Type Tester & Waterfall"
            aria-label="Type Tester"
          >
            <IconProof size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "accents" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("accents")}
            title="Accents & Composites"
            aria-label="Accents"
          >
            <IconAccents size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "alternates" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("alternates")}
            title="Ligatures & Alternates"
            aria-label="Ligatures & Alternates"
          >
            <IconAlternates size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "masters" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("masters")}
            title="Masters & Variable"
            aria-label="Masters"
          >
            <IconMasters size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "ot" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("ot")}
            title="OpenType Features & FEA"
            aria-label="OpenType"
          >
            <IconOpenType size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "opentype" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("opentype")}
            title="Metadata"
            aria-label="Metadata"
          >
            <IconInfo size={14} />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "export" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("export")}
            title="Export & Preflight"
            aria-label="Export"
          >
            <IconExport size={14} />
          </button>
        </footer>
      </div>

      {/* DRAGGABLE CENTER DIVIDER + RIGHT-EXPANDING NATIVE DRAWER */}
      {drawerTab && (
        <>
          <div
            className={`ai-drawer-resizer ${draggingSplit ? "is-dragging" : ""}`}
            onMouseDown={handleStartSplitDrag}
            title="Drag to resize right panel"
          />
          <aside className="ai-side-drawer" style={{ width: drawerWidth }}>
          <div className="ai-native-topbar">
            <span style={{ fontSize: 11, fontWeight: 600, color: "#e6e6e6" }}>
              {drawerTab === "kerning" && "Kerning"}
              {drawerTab === "proof" && "Proof"}
              {drawerTab === "accents" && "Diacritics"}
              {drawerTab === "alternates" && "Ligatures"}
              {drawerTab === "masters" && "Masters"}
              {drawerTab === "ot" && "OpenType"}
              {drawerTab === "opentype" && "Metadata"}
              {drawerTab === "export" && "Export"}
            </span>
            <button
              className="ai-flat-icon-btn"
              onClick={closeDrawer}
              title="Close"
              aria-label="Close"
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <line x1="2.5" y1="2.5" x2="9.5" y2="9.5" />
                <line x1="9.5" y1="2.5" x2="2.5" y2="9.5" />
              </svg>
            </button>
          </div>

          <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
            {drawerTab === "kerning" && <KerningView />}
            {drawerTab === "proof" && <ProofView />}
            {drawerTab === "accents" && (
              <AccentsView
                onOpenGlyph={(name, char, unicode) =>
                  handleActivateSlot({
                    name,
                    unicode,
                    char,
                    drawn: Boolean(project.glyphs[name]?.contours.length)
                  })
                }
              />
            )}
            {drawerTab === "alternates" && (
              <AlternatesView
                onOpenGlyph={(name, char, unicode) =>
                  handleActivateSlot({
                    name,
                    unicode,
                    char,
                    drawn: Boolean(project.glyphs[name]?.contours.length)
                  })
                }
              />
            )}
            {drawerTab === "masters" && <MastersView />}
            {drawerTab === "ot" && <OpenTypeView />}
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
        </>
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
      {view === "spacing" ? <SpacingPanelShell /> : <StudioShell />}
    </StudioProvider>
  );
}
