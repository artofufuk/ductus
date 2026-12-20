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
  IconInfo,
  IconKerning,
  IconNewFile,
  IconOpenFolder,
  IconSave,
  IconSync,
  IconTypeTool
} from "./components/Icons";
import { GlyphsView, type GlyphSlot } from "./views/GlyphsView";
import { KerningView } from "./views/KerningView";
import { FeaturesView } from "./views/FeaturesView";
import { ExportView } from "./views/ExportView";

type DrawerTab = "kerning" | "opentype" | "export";

const COMPACT_WIDTH = 430;
const EXPANDED_WIDTH = 690;

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());
  const [blockId, setBlockId] = useState<string>("entire");
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [anyCharInput, setAnyCharInput] = useState("");
  const [mcpConnected, setMcpConnected] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<GlyphSlot | null>({
    name: "A",
    unicode: 0x0041,
    char: "A",
    drawn: true
  });

  const ufoOpenRef = useRef<HTMLInputElement | null>(null);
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
    if (isRunningInIllustrator()) {
      const activeMaster = projectRef.current.masters.find(
        (m) => m.id === projectRef.current.activeMasterId
      );
      initMegaBoardInIllustrator({
        familyName: projectRef.current.familyName,
        layerName: activeMaster?.illustratorLayerName
      }).catch(() => {});
    }
    return unsub;
  }, []);

  useEffect(() => {
    return connectMcpBridge({
      getProject: () => projectRef.current,
      setProject: (next) =>
        dispatch({ type: "COMMIT_PROJECT", project: next, message: "Synced from MCP" }),
      onStatusChange: setMcpConnected
    });
  }, [dispatch]);

  // Expand or collapse Illustrator CEP panel width to the right when Kerning / Advanced drawer opens
  const toggleDrawer = (tab: DrawerTab) => {
    setDrawerTab((prev) => {
      const next = prev === tab ? null : tab;
      resizeCepPanel(next ? EXPANDED_WIDTH : COMPACT_WIDTH);
      return next;
    });
  };

  const openDrawer = (tab: DrawerTab) => {
    setDrawerTab(tab);
    resizeCepPanel(EXPANDED_WIDTH);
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
            ? `Artboard '${slot.name}' created with ghost guide`
            : `Focused artboard '${slot.name}'`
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
    const existing = project.glyphs[name];
    await handleActivateSlot({
      name,
      unicode,
      char,
      drawn: Boolean(existing && existing.contours.length > 0)
    });
  };

  const handleSyncFromIllustrator = async () => {
    if (!isRunningInIllustrator()) {
      dispatch({ type: "SET_STATUS", message: "Sync reads glyph artboards in Illustrator." });
      return;
    }
    try {
      const activeMaster = project.masters.find((m) => m.id === project.activeMasterId);
      const { artboards } = await pullArtboardsFromIllustrator({
        unitsPerEm: project.metrics.unitsPerEm,
        descender: project.metrics.descender,
        layerName: activeMaster?.illustratorLayerName
      });
      const nextGlyphs = { ...project.glyphs };
      for (const ab of artboards) {
        const contours = illustratorDrawingToContours(ab.drawing, true);
        const existing = nextGlyphs[ab.glyphName];
        const cp = existing?.unicode ?? codepointForGlyphName(ab.glyphName);
        nextGlyphs[ab.glyphName] = {
          name: ab.glyphName,
          unicode: cp,
          character: cp !== null ? String.fromCodePoint(cp) : existing?.character,
          status: contours.length > 0 ? "review" : existing?.status ?? "draft",
          advanceWidth: Math.round(ab.advanceWidthPt * ab.drawing.unitsPerPoint),
          contours,
          anchors: existing?.anchors ?? [],
          components: existing?.components ?? [],
          sourceDrawing: ab.drawing
        };
      }
      const updatedProject = { ...project, glyphs: nextGlyphs };
      dispatch({
        type: "COMMIT_PROJECT",
        project: updatedProject,
        message: `Synced ${artboards.length} artboard(s)`
      });
      // Automatically hot-install live TTF into Adobe Fonts so Type Tool updates instantly
      const liveRes = hotInstallLiveFont(updatedProject);
      if (liveRes.ok) {
        dispatch({
          type: "SET_STATUS",
          message: `Synced ${artboards.length} artboard(s) · Live font '${liveRes.familyName}' ready in Type Tool`
        });
      }
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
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
      message: "Created new font project"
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
    dispatch({ type: "SET_STATUS", message: `Saved UFO/Designspace (${files.size} files)` });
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

  const handleLiveTypeOnArtboard = async () => {
    const res = hotInstallLiveFont(project);
    if (!res.ok) {
      dispatch({ type: "SET_STATUS", message: res.error ?? "Live font install failed." });
      return;
    }
    dispatch({
      type: "SET_STATUS",
      message: `Live font '${res.familyName}' installed (${res.byteLength} bytes). Inserting Type sample...`
    });
    // Give Illustrator ~900ms to hot-detect the new TTF in ~/Library/Application Support/Adobe/Fonts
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
            ? `Typing live with '${res.familyName}' (use Type Tool T)`
            : `Installed '${res.familyName}' in Adobe Fonts — select it in Character panel`
        });
      } catch (err) {
        dispatch({
          type: "SET_STATUS",
          message: err instanceof Error ? err.message : String(err)
        });
      }
    }, 900);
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
    dispatch({ type: "COMMIT_PROJECT", project: next });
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
      {/* LEFT MAIN PANEL */}
      <div className="ai-main-col">
        <header className="ai-header">
          {/* Row 1: Exact Adobe Illustrator Glyphs Show bar */}
          <div className="ai-header-row">
            <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
              <span style={{ color: "#cccccc", fontSize: 11.5 }}>Show:</span>
              <AiMenuSelect
                value={blockId}
                options={showOptions}
                onChange={setBlockId}
                width={185}
              />
              <span className="ai-mono" style={{ fontSize: 11.5, color: "#cccccc", marginLeft: 4 }}>
                {selectedSlot?.unicode !== null && selectedSlot?.unicode !== undefined
                  ? `U+${selectedSlot.unicode.toString(16).toLowerCase().padStart(4, "0")}`
                  : selectedSlot?.name ?? ""}
              </span>
            </div>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS ai-icon-only"
              onClick={handleSyncFromIllustrator}
              title="Sync artboards from Illustrator"
              aria-label="Sync"
            >
              <IconSync />
            </button>
          </div>

          {/* Row 2: Illustrator-style Icon Action Bar + Any Character Input */}
          <div className="ai-header-row">
            <div className="spectrum-ActionGroup spectrum-ActionGroup--compact spectrum-ActionGroup--sizeS">
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ai-icon-only"
                onClick={handleNewProject}
                title="New Font Project"
                aria-label="New"
              >
                <IconNewFile />
              </button>
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ai-icon-only"
                onClick={() => ufoOpenRef.current?.click()}
                title="Open UFO Project"
                aria-label="Open"
              >
                <IconOpenFolder />
              </button>
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ai-icon-only"
                onClick={handleSaveUfo}
                title="Save UFO / Designspace"
                aria-label="Save"
              >
                <IconSave />
              </button>
              <button
                className={`spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ai-icon-only ${
                  drawerTab === "opentype" ? "is-selected" : ""
                }`}
                onClick={() => toggleDrawer("opentype")}
                title="Font Info & OpenType"
                aria-label="Font Info"
              >
                <IconInfo />
              </button>
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ai-icon-only"
                onClick={handleLiveTypeOnArtboard}
                title="Live Type (T) - Type immediately with this font in Illustrator"
                aria-label="Live Type"
              >
                <IconTypeTool />
              </button>
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ai-icon-only"
                onClick={handleExportTTF}
                title="Export TTF"
                aria-label="Export TTF"
              >
                <IconExport />
              </button>
              <input
                ref={ufoOpenRef}
                type="file"
                style={{ display: "none" }}
                webkitdirectory=""
                multiple
                onChange={handleOpenUfo}
              />
            </div>

            <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ flex: 1, minWidth: 90 }}>
              <input
                className="spectrum-Textfield-input"
                placeholder="Any char or U+XXXX..."
                value={anyCharInput}
                onChange={(e) => setAnyCharInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAddAnyCharacter()}
              />
            </div>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              onClick={handleAddAnyCharacter}
              title="Add character artboard"
            >
              <span className="spectrum-ActionButton-label">+</span>
            </button>
          </div>
        </header>

        {/* Metrics Bar + Right-Expanding Kerning / Advanced Triggers */}
        <div className="ai-metrics-bar">
          <div className="ai-row" style={{ gap: 7 }}>
            <span className="ai-stepper">
              Letter Space:
              <button className="ai-step-btn" onClick={() => handleGlobalSpacing(-10)}>
                -
              </button>
              <button className="ai-step-btn" onClick={() => handleGlobalSpacing(10)}>
                +
              </button>
            </span>
          </div>

          <div className="spectrum-ActionGroup spectrum-ActionGroup--compact spectrum-ActionGroup--sizeS">
            <button
              className={`spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ${
                drawerTab === "kerning" ? "is-selected" : ""
              }`}
              onClick={() => toggleDrawer("kerning")}
              title="Expand Artboard Kerning controls to the right"
            >
              <IconKerning size={13} />
              <span className="spectrum-ActionButton-label" style={{ marginLeft: 4 }}>
                Kerning {drawerTab === "kerning" ? "◀" : "▶"}
              </span>
            </button>
            <button
              className={`spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ${
                drawerTab && drawerTab !== "kerning" ? "is-selected" : ""
              }`}
              onClick={() =>
                drawerTab && drawerTab !== "kerning" ? closeDrawer() : openDrawer("export")
              }
            >
              <span className="spectrum-ActionButton-label">Advanced</span>
            </button>
          </div>
        </div>

        {/* 4-Column White Metric Glyph Sheet */}
        <GlyphsView
          blockId={blockId}
          search={anyCharInput}
          selectedSlot={selectedSlot}
          onActivateSlot={handleActivateSlot}
        />

        <footer className="ai-statusbar">
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
            {state.statusMessage}
          </span>
          <span className="ai-mono" style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
            {Object.keys(project.glyphs).length} glyphs | {project.kerning.length} pairs
          </span>
        </footer>
      </div>

      {/* RIGHT-EXPANDING SIDE DRAWER (Kerning Pad / Variable / OpenType / Export) */}
      {drawerTab && (
        <aside className="ai-side-drawer">
          <div className="ai-drawer-header">
            <div className="spectrum-ActionGroup spectrum-ActionGroup--compact spectrum-ActionGroup--sizeS">
              {(
                [
                  ["kerning", "Kerning"],
                  ["opentype", "OpenType"],
                  ["export", "Export"]
                ] as [DrawerTab, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  className={`spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ${
                    drawerTab === id ? "is-selected" : ""
                  }`}
                  onClick={() => setDrawerTab(id)}
                >
                  <span className="spectrum-ActionButton-label">{label}</span>
                </button>
              ))}
            </div>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              onClick={closeDrawer}
              title="Collapse right panel"
            >
              <span className="spectrum-ActionButton-label">×</span>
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
