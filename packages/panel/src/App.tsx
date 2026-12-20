import React, { useEffect, useRef, useState } from "react";
import type { IllustratorThemeId } from "@ductus/shared";
import {
  codepointForGlyphName,
  glyphNameForCodepoint,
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
import { UNICODE_BLOCKS } from "./data/unicodeBlocks";
import { getActiveGlyphLayer, StudioProvider, useStudio } from "./state/projectStore";
import { GlyphsView, type GlyphSlot } from "./views/GlyphsView";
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
  const [blockId, setBlockId] = useState<string>("basic-latin");
  const [anyCharInput, setAnyCharInput] = useState("");
  const [cellSize, setCellSize] = useState<number>(30);
  const [mcpConnected, setMcpConnected] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<GlyphSlot | null>({
    name: "A",
    unicode: 0x0041,
    char: "A",
    drawn: true
  });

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
      dispatch({ type: "SET_STATUS", message: `Selected ${slot.name}` });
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

  // Supports ANY Unicode character in the world (single char, emoji, CJK, Arabic, U+XXXX, or glyph name)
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
      dispatch({
        type: "COMMIT_PROJECT",
        project: { ...project, glyphs: nextGlyphs },
        message: `Synced ${artboards.length} artboard(s)`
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
      ? `U+${selectedSlot.unicode.toString(16).toUpperCase().padStart(4, "0")}`
      : selectedSlot?.name ?? "";

  return (
    <div className="ai-shell">
      {/* Native Illustrator Glyphs Header */}
      <header className="ai-glyphs-header">
        <div className="ai-glyphs-row">
          {mode === "glyphs" ? (
            <>
              <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
                <span style={{ color: "var(--ai-text-muted)" }}>Show:</span>
                <select
                  className="spectrum-Picker spectrum-Picker--sizeS ai-spectrum-select"
                  style={{ flex: 1, minWidth: 0 }}
                  value={blockId}
                  onChange={(e) => setBlockId(e.target.value)}
                >
                  {UNICODE_BLOCKS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </div>
              <span className="ai-unicode-readout ai-mono">{unicodeLabel}</span>
            </>
          ) : (
            <>
              <span style={{ fontWeight: 600 }}>
                {mode === "kerning" && "Kerning Pad"}
                {mode === "masters" && "Variable Masters"}
                {mode === "opentype" && "OpenType & Font Info"}
                {mode === "export" && "Export & Proof"}
              </span>
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS"
                onClick={() => setMode("glyphs")}
              >
                <span className="spectrum-ActionButton-label">&lt; Glyphs</span>
              </button>
            </>
          )}
        </div>

        {mode === "glyphs" && (
          <div className="ai-glyphs-row">
            <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ flex: 1 }}>
              <input
                className="spectrum-Textfield-input"
                placeholder="Any char in the world or U+XXXX (Enter)..."
                value={anyCharInput}
                onChange={(e) => setAnyCharInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAddAnyCharacter()}
              />
            </div>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              onClick={handleAddAnyCharacter}
              title="Open artboard for any Unicode character"
            >
              <span className="spectrum-ActionButton-label">Add</span>
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS"
              onClick={handleSyncFromIllustrator}
              title="Sync drawn artboards from Illustrator"
            >
              <span className="spectrum-ActionButton-label">Sync</span>
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      {mode === "glyphs" ? (
        <GlyphsView
          blockId={blockId}
          cellSize={cellSize}
          selectedSlot={selectedSlot}
          onActivateSlot={handleActivateSlot}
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
                  handleActivateSlot({
                    name: g.name,
                    unicode: g.unicode,
                    char: g.character ?? g.name,
                    drawn: g.contours.length > 0
                  });
                }
                setMode("glyphs");
              }}
            />
          )}
        </main>
      )}

      {/* Native Illustrator Bottom Bar */}
      <footer className="ai-glyphs-footer">
        <div className="ai-footer-selects">
          <select
            className="spectrum-Picker spectrum-Picker--sizeS ai-spectrum-select"
            style={{ flex: 1.35 }}
            value={mode}
            onChange={(e) => setMode(e.target.value as PanelMode)}
          >
            <option value="glyphs">{project.familyName} (Glyphs)</option>
            <option value="kerning">Kerning Pad</option>
            <option value="masters">Variable Masters</option>
            <option value="opentype">OpenType &amp; Info</option>
            <option value="export">Export &amp; Proof</option>
          </select>

          <select
            className="spectrum-Picker spectrum-Picker--sizeS ai-spectrum-select"
            style={{ flex: 0.9 }}
            value={project.activeMasterId}
            onChange={(e) => dispatch({ type: "SET_ACTIVE_MASTER", masterId: e.target.value })}
          >
            {project.masters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        <div className="ai-zoom-btns">
          <button
            className="ai-icon-btn"
            onClick={() => setCellSize((s) => Math.max(24, s - 4))}
            title="Zoom out"
          >
            <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor">
              <path d="M2 9.5 L6 4.5 L10 9.5 Z" />
            </svg>
          </button>
          <button
            className="ai-icon-btn"
            onClick={() => setCellSize((s) => Math.min(58, s + 4))}
            title="Zoom in"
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
