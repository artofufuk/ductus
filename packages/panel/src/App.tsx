import React, { useEffect, useMemo, useRef, useState } from "react";
import type { IllustratorThemeId } from "@ductus/shared";
import { compileTTF } from "@ductus/compiler";
import {
  codepointForGlyphName,
  glyphNameForCodepoint,
  illustratorDrawingToContours,
  parseUfo,
  serializeUfoSources,
  setAdvanceWidth
} from "@ductus/font-engine";
import {
  detectIllustratorTheme,
  getDocumentSignatureFromIllustrator,
  initMegaBoardInIllustrator,
  insertLiveTypeSampleInIllustrator,
  isRunningInIllustrator,
  openOrCreateGlyphArtboardInIllustrator,
  pullArtboardsFromIllustrator,
  resizeCepPanel,
  subscribeThemeChanges
} from "./lib/cep";
import { hotInstallLiveFont } from "./lib/liveFont";
import { connectMcpBridge } from "./lib/bridge";
import { UNICODE_BLOCKS } from "./data/unicodeBlocks";
import { DEMO_PROJECT } from "./data/demoProject";
import { getActiveGlyphLayer, StudioProvider, useStudio } from "./state/projectStore";
import { AiMenuSelect, type AiMenuOption } from "./components/AiMenuSelect";
import {
  IconExport,
  IconKerning,
  IconSync,
  IconTypeTool
} from "./components/Icons";
import { GlyphsView, type GlyphSlot } from "./views/GlyphsView";
import { KerningView } from "./views/KerningView";
import { FeaturesView } from "./views/FeaturesView";
import { ExportView } from "./views/ExportView";

type DrawerTab = "kerning" | "opentype" | "export";

const COMPACT_WIDTH = 360;
const EXPANDED_WIDTH = 620;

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
    initMegaBoardInIllustrator({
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
    const contours = existing ? getActiveGlyphLayer(project, existing).contours : [];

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
              advanceWidth: 600,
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
        cellSizePt: 240,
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

  const handleGlobalSpacing = (delta: number) => {
    let next = project;
    for (const g of Object.values(project.glyphs)) {
      const layer = getActiveGlyphLayer(project, g);
      next = setAdvanceWidth(
        next,
        g.name,
        Math.max(0, layer.advanceWidth + delta),
        project.activeMasterId
      );
    }
    dispatch({
      type: "COMMIT_PROJECT",
      project: next,
      message: `Letter spacing ${delta > 0 ? `+${delta}` : delta}`
    });
  };

  const showOptions: AiMenuOption[] = useMemo(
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
      {/* MAIN PANEL: Authentic 3-Zone Illustrator Anatomy */}
      <div className="ai-main-col" style={{ minWidth: 320 }}>
        {/* ZONE 1: Single-Row Top Bar (Show + Unicode + Native Flyout Menu ≡) */}
        <header className="ai-native-topbar">
          <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
            <span style={{ color: "#cccccc", fontSize: 11.5 }}>Show:</span>
            <AiMenuSelect
              value={blockId}
              options={showOptions}
              onChange={setBlockId}
              width={162}
            />
            <span className="ai-mono" style={{ fontSize: 11, color: "#bdbdbd" }}>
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
              className={`ai-flat-icon-btn ${flyoutOpen ? "is-active" : ""}`}
              onClick={() => setFlyoutOpen((v) => !v)}
              title="Panel Options"
              aria-label="Panel Menu"
            >
              <svg width="13" height="11" viewBox="0 0 14 12" fill="currentColor">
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
                  <span>New Font Project</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    ufoOpenRef.current?.click();
                  }}
                >
                  <span>Open UFO...</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    handleSaveUfo();
                  }}
                >
                  <span>Save UFO / Designspace...</span>
                </button>
                <div className="ai-menu-divider" />
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    handleGlobalSpacing(10);
                  }}
                >
                  <span>Increase Letter Space</span>
                  <span className="ai-flyout-shortcut">+10</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    handleGlobalSpacing(-10);
                  }}
                >
                  <span>Decrease Letter Space</span>
                  <span className="ai-flyout-shortcut">-10</span>
                </button>
                <div className="ai-menu-divider" />
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    toggleDrawer("opentype");
                  }}
                >
                  <span>Font Info &amp; OpenType...</span>
                </button>
                <button
                  className="ai-flyout-item"
                  onClick={() => {
                    setFlyoutOpen(false);
                    toggleDrawer("export");
                  }}
                >
                  <span>Export All Formats &amp; QA...</span>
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

        {/* ZONE 2: Full-Height Clean Glyph Grid (85% of panel) */}
        <GlyphsView
          blockId={blockId}
          search={anyCharInput}
          selectedSlot={selectedSlot}
          onActivateSlot={handleActivateSlot}
          onHoverSlot={setHoveredSlot}
        />

        {/* ZONE 3: Native Illustrator Borderless Footer Toolbar (like Layers / Swatches) */}
        <footer className="ai-native-footer">
          <span
            style={{
              fontSize: 10,
              color: "#a8a8a8",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
              paddingLeft: 2
            }}
          >
            {state.statusMessage}
          </span>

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
              className={`ai-flat-icon-btn ${drawerTab === "kerning" ? "is-active" : ""}`}
              onClick={() => toggleDrawer("kerning")}
              title="Artboard Kerning"
              aria-label="Kerning"
            >
              <IconKerning />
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

      {/* RIGHT-EXPANDING NATIVE DRAWER (only when Kerning / OpenType / Export is toggled) */}
      {drawerTab && (
        <aside className="ai-side-drawer">
          <div className="ai-native-topbar">
            <span style={{ fontSize: 11, fontWeight: 600, color: "#e6e6e6" }}>
              {drawerTab === "kerning" && "Kerning"}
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
  return (
    <StudioProvider>
      <StudioShell />
    </StudioProvider>
  );
}
