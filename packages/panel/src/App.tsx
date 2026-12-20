import React, { useEffect, useRef, useState } from "react";
import type { IllustratorThemeId } from "@ductus/shared";
import {
  codepointForGlyphName,
  illustratorDrawingToContours
} from "@ductus/font-engine";
import {
  detectIllustratorTheme,
  initMegaBoardInIllustrator,
  isRunningInIllustrator,
  openOrCreateGlyphArtboardInIllustrator,
  pullArtboardsFromIllustrator,
  subscribeThemeChanges
} from "./lib/cep";
import { connectMcpBridge } from "./lib/bridge";
import { getActiveGlyphLayer, StudioProvider, useStudio } from "./state/projectStore";
import { GlyphsView, type GlyphFilter, type GlyphSlot } from "./views/GlyphsView";
import { KerningView } from "./views/KerningView";
import { MastersView } from "./views/MastersView";
import { FeaturesView } from "./views/FeaturesView";
import { ExportView } from "./views/ExportView";

type PanelMode = "glyphs" | "kerning" | "masters" | "opentype" | "export";

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());
  const [mode, setMode] = useState<PanelMode>("glyphs");
  const [filter, setFilter] = useState<GlyphFilter>("entire");
  const [cellSize, setCellSize] = useState<number>(30);
  const [mcpConnected, setMcpConnected] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<GlyphSlot | null>({
    name: "A",
    unicode: 0x0041,
    char: "A",
    drawn: true,
    category: ["entire", "basic-latin"]
  });

  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    document.documentElement.setAttribute("data-ai-theme", theme);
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

  const handleOpenSlotArtboard = async (slot: GlyphSlot) => {
    setSelectedSlot(slot);
    const existing = project.glyphs[slot.name];
    const activeMaster = project.masters.find((m) => m.id === project.activeMasterId);
    const contours = existing ? getActiveGlyphLayer(project, existing).contours : [];

    // Ensure slot exists in project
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
        },
        message: `Added '${slot.name}'`
      });
    }
    dispatch({ type: "SELECT_GLYPH", name: slot.name });

    if (!isRunningInIllustrator()) {
      dispatch({
        type: "SET_STATUS",
        message: `Artboard '${slot.name}' ready (open in Illustrator to draw)`
      });
      return;
    }

    try {
      const res = await openOrCreateGlyphArtboardInIllustrator({
        glyphName: slot.name,
        metrics: project.metrics,
        layerName: activeMaster?.illustratorLayerName,
        cellSizePt: 240,
        contours
      });
      dispatch({
        type: "SET_STATUS",
        message:
          res.action === "created"
            ? `Created artboard '${slot.name}' with metric guides`
            : `Focused artboard '${slot.name}'`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleSyncFromIllustrator = async () => {
    if (!isRunningInIllustrator()) {
      dispatch({
        type: "SET_STATUS",
        message: "Sync reads all named glyph artboards in Adobe Illustrator."
      });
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
      let synced = 0;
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
        synced++;
      }
      dispatch({
        type: "COMMIT_PROJECT",
        project: { ...project, glyphs: nextGlyphs },
        message: `Synced ${synced} artboard(s) from Illustrator`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const unicodeLabel =
    selectedSlot?.unicode !== null && selectedSlot?.unicode !== undefined
      ? `U+${selectedSlot.unicode.toString(16).toLowerCase().padStart(4, "0")}`
      : selectedSlot?.name ?? "";

  return (
    <div className="ai-shell">
      {/* Native Illustrator Glyphs Top Bar */}
      <header className="ai-glyphs-topbar">
        <div className="ai-glyphs-topbar-left">
          {mode === "glyphs" ? (
            <>
              <span style={{ color: "var(--ai-text-muted)" }}>Show:</span>
              <select
                className="ai-select"
                style={{ width: 148 }}
                value={filter}
                onChange={(e) => setFilter(e.target.value as GlyphFilter)}
              >
                <option value="entire">Entire Font</option>
                <option value="drawn">Drawn Glyphs</option>
                <option value="basic-latin">Basic Latin</option>
                <option value="turkish">Turkish</option>
                <option value="numbers-punct">Numbers &amp; Punct</option>
                <option value="ligatures">Ligatures</option>
              </select>
              <span className="ai-unicode-readout ai-mono">{unicodeLabel}</span>
            </>
          ) : (
            <span style={{ fontWeight: 600 }}>
              {mode === "kerning" && "Kerning & Spacing"}
              {mode === "masters" && "Variable Masters"}
              {mode === "opentype" && "OpenType & Font Info"}
              {mode === "export" && "Export & Live Proof"}
            </span>
          )}
        </div>

        <div className="ai-glyphs-topbar-right">
          {mode !== "glyphs" && (
            <button className="ai-btn sm" onClick={() => setMode("glyphs")}>
              &lt; Glyphs
            </button>
          )}
          <button
            className="ai-btn sm"
            onClick={handleSyncFromIllustrator}
            title="Sync all glyph artboards from Illustrator"
          >
            Sync
          </button>
        </div>
      </header>

      {/* Main View */}
      {mode === "glyphs" ? (
        <GlyphsView
          filter={filter}
          cellSize={cellSize}
          selectedSlot={selectedSlot}
          onSelectSlot={(slot) => {
            setSelectedSlot(slot);
            if (project.glyphs[slot.name]) {
              dispatch({ type: "SELECT_GLYPH", name: slot.name });
            }
          }}
          onOpenSlotArtboard={handleOpenSlotArtboard}
        />
      ) : (
        <main className="ai-main">
          {mode === "kerning" && <KerningView />}
          {mode === "masters" && <MastersView />}
          {mode === "opentype" && <FeaturesView />}
          {mode === "export" && (
            <ExportView
              mcpConnected={mcpConnected}
              onSelectGlyph={(name) => {
                const g = project.glyphs[name];
                if (g) {
                  setSelectedSlot({
                    name: g.name,
                    unicode: g.unicode,
                    char: g.character ?? g.name,
                    drawn: g.contours.length > 0,
                    category: ["entire"]
                  });
                }
                setMode("glyphs");
              }}
            />
          )}
        </main>
      )}

      {/* Native Illustrator Glyphs Bottom Bar: [View/Family v] [Master v] [Zoom Mountains] */}
      <footer className="ai-glyphs-footer">
        <div className="ai-footer-selects">
          <select
            className="ai-select"
            style={{ flex: 1.35 }}
            value={mode}
            onChange={(e) => setMode(e.target.value as PanelMode)}
            title="Ductus View"
          >
            <option value="glyphs">{project.familyName} (Glyphs)</option>
            <option value="kerning">Kerning &amp; Spacing</option>
            <option value="masters">Variable Masters</option>
            <option value="opentype">OpenType &amp; Font Info</option>
            <option value="export">Export &amp; Proof</option>
          </select>

          <select
            className="ai-select"
            style={{ flex: 0.9 }}
            value={project.activeMasterId}
            onChange={(e) => dispatch({ type: "SET_ACTIVE_MASTER", masterId: e.target.value })}
            title="Active Master"
          >
            {project.masters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        {/* Illustrator's signature small/large mountain zoom buttons */}
        <div className="ai-zoom-btns">
          <button
            className="ai-icon-btn"
            onClick={() => setCellSize((s) => Math.max(24, s - 4))}
            title="Zoom out glyph cells"
            aria-label="Zoom out"
          >
            <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor">
              <path d="M2 9.5 L6 4.5 L10 9.5 Z" />
            </svg>
          </button>
          <button
            className="ai-icon-btn"
            onClick={() => setCellSize((s) => Math.min(58, s + 4))}
            title="Zoom in glyph cells"
            aria-label="Zoom in"
          >
            <svg width="15" height="13" viewBox="0 0 16 14" fill="currentColor">
              <path d="M1 11.5 L6.5 4 L10 8.5 L12 6 L15 11.5 Z" />
            </svg>
          </button>
        </div>
      </footer>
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
