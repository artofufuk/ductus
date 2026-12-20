import React, { useEffect, useMemo, useRef, useState } from "react";
import type { GlyphData, IllustratorThemeId } from "@ductus/shared";
import { compileTTF } from "@ductus/compiler";
import {
  buildAllComposites,
  codepointForGlyphName,
  decomposeGlyph,
  getKerningValue,
  glyphNameForCodepoint,
  illustratorDrawingToContours,
  parseUfo,
  serializeUfoSources,
  setAdvanceWidth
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
import { contoursToSvgPath } from "./lib/svgPath";
import { getActiveGlyphLayer, StudioProvider, useStudio } from "./state/projectStore";
import { DEMO_PROJECT } from "./data/demoProject";
import { GlyphsView } from "./views/GlyphsView";
import { KerningView } from "./views/KerningView";
import { MastersView } from "./views/MastersView";
import { FeaturesView } from "./views/FeaturesView";
import { ExportView } from "./views/ExportView";

type TabId = "glyphs" | "kerning" | "masters" | "opentype" | "export";

const TURKISH_SET = [
  { name: "Gbreve", cp: 0x011e, char: "Ğ" },
  { name: "gbreve", cp: 0x011f, char: "ğ" },
  { name: "Idotaccent", cp: 0x0130, char: "İ" },
  { name: "dotlessi", cp: 0x0131, char: "ı" },
  { name: "Scedilla", cp: 0x015e, char: "Ş" },
  { name: "scedilla", cp: 0x015f, char: "ş" },
  { name: "Ccedilla", cp: 0x00c7, char: "Ç" },
  { name: "ccedilla", cp: 0x00e7, char: "ç" },
  { name: "Odieresis", cp: 0x00d6, char: "Ö" },
  { name: "odieresis", cp: 0x00f6, char: "ö" },
  { name: "Udieresis", cp: 0x00dc, char: "Ü" },
  { name: "udieresis", cp: 0x00fc, char: "ü" }
];

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());
  const [activeTab, setActiveTab] = useState<TabId>("glyphs");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [mcpConnected, setMcpConnected] = useState(false);
  const [charInput, setCharInput] = useState("");
  const [previewText, setPreviewText] = useState("AVO HOT İNO");
  const [letterSpace, setLetterSpace] = useState(0);
  const [previewScale, setPreviewScale] = useState(100);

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

  const livePreview = useMemo(() => {
    const charMap = new Map<string, string>();
    for (const g of Object.values(project.glyphs)) {
      if (g.character) charMap.set(g.character, g.name);
      if (g.unicode !== null) charMap.set(String.fromCodePoint(g.unicode), g.name);
    }

    const items: { x: number; d: string }[] = [];
    let cursor = 0;
    let prev: string | null = null;

    for (const ch of Array.from(previewText)) {
      const cp = ch.codePointAt(0);
      const name =
        charMap.get(ch) ??
        (cp !== undefined && project.glyphs[glyphNameForCodepoint(cp)]
          ? glyphNameForCodepoint(cp)
          : null);

      if (prev && name) {
        cursor += getKerningValue(project, prev, name).value;
      }

      if (name && project.glyphs[name]) {
        const layer = getActiveGlyphLayer(project, project.glyphs[name]);
        const contours = decomposeGlyph(project, name, project.activeMasterId);
        const d = contoursToSvgPath(contours, project.metrics.ascender);
        items.push({ x: cursor, d });
        cursor += layer.advanceWidth + letterSpace;
      } else {
        cursor += Math.round(project.metrics.unitsPerEm * 0.28) + letterSpace;
      }
      prev = name;
    }

    return { items, width: Math.max(cursor + 60, 1000) };
  }, [previewText, project, letterSpace]);

  // Clicking any glyph selects it AND immediately opens/creates its artboard with ghost guide in Illustrator
  const handleActivateGlyph = async (g: GlyphData) => {
    dispatch({ type: "SELECT_GLYPH", name: g.name });
    if (!isRunningInIllustrator()) {
      dispatch({ type: "SET_STATUS", message: `Selected '${g.name}'` });
      return;
    }
    try {
      const activeMaster = project.masters.find((m) => m.id === project.activeMasterId);
      const layer = getActiveGlyphLayer(project, g);
      const res = await openOrCreateGlyphArtboardInIllustrator({
        glyphName: g.name,
        glyphChar: g.character ?? (g.unicode !== null ? String.fromCodePoint(g.unicode) : g.name),
        metrics: project.metrics,
        layerName: activeMaster?.illustratorLayerName,
        cellSizePt: 240,
        contours: layer.contours
      });
      dispatch({
        type: "SET_STATUS",
        message:
          res.action === "created"
            ? `Artboard '${g.name}' created with ghost guide`
            : `Focused artboard '${g.name}'`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleAddAndActivateChar = async () => {
    const token = charInput.trim();
    if (!token) return;

    let name = token;
    let unicode: number | null = null;
    let character: string | undefined;

    if (/^U\+[0-9A-Fa-f]{4,6}$/i.test(token)) {
      unicode = parseInt(token.slice(2), 16);
      name = glyphNameForCodepoint(unicode);
      character = String.fromCodePoint(unicode);
    } else if (Array.from(token).length === 1) {
      unicode = token.codePointAt(0) ?? null;
      if (unicode !== null) {
        name = glyphNameForCodepoint(unicode);
        character = token;
      }
    } else {
      unicode = codepointForGlyphName(token);
      if (unicode !== null) character = String.fromCodePoint(unicode);
    }

    const newGlyph: GlyphData = project.glyphs[name] ?? {
      name,
      unicode,
      character,
      status: "draft",
      advanceWidth: 600,
      contours: [],
      anchors: [],
      components: []
    };

    if (!project.glyphs[name]) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: {
          ...project,
          glyphs: { ...project.glyphs, [name]: newGlyph }
        }
      });
    }
    setCharInput("");
    await handleActivateGlyph(newGlyph);
  };

  const handleAddPresetSet = (preset: "A-Z" | "a-z" | "0-9" | "TR") => {
    const nextGlyphs = { ...project.glyphs };
    let added = 0;

    const addChar = (ch: string) => {
      const cp = ch.codePointAt(0)!;
      const gName = glyphNameForCodepoint(cp);
      if (!nextGlyphs[gName]) {
        nextGlyphs[gName] = {
          name: gName,
          unicode: cp,
          character: ch,
          status: "draft",
          advanceWidth: 600,
          contours: [],
          anchors: [],
          components: []
        };
        added++;
      }
    };

    if (preset === "A-Z") {
      for (let c = 65; c <= 90; c++) addChar(String.fromCharCode(c));
    } else if (preset === "a-z") {
      for (let c = 97; c <= 122; c++) addChar(String.fromCharCode(c));
    } else if (preset === "0-9") {
      for (let c = 48; c <= 57; c++) addChar(String.fromCharCode(c));
    } else {
      for (const item of TURKISH_SET) {
        if (!nextGlyphs[item.name]) {
          nextGlyphs[item.name] = {
            name: item.name,
            unicode: item.cp,
            character: item.char,
            status: "draft",
            advanceWidth: item.name === "dotlessi" ? 270 : 620,
            contours: [],
            anchors: [],
            components: []
          };
          added++;
        }
      }
    }

    const withComposites = buildAllComposites(
      { ...project, glyphs: nextGlyphs },
      { overwrite: false }
    );
    dispatch({
      type: "COMMIT_PROJECT",
      project: withComposites.project,
      message: `Added ${preset} (+${added} slots)`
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
        message: `Synced ${artboards.length} artboard(s) from Illustrator`
      });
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

  const handleGlobalSpacing = (delta: number) => {
    setLetterSpace((v) => v + delta);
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

  const openMode = (tab: TabId) => {
    setAdvancedOpen(tab !== "glyphs");
    setActiveTab(tab);
  };

  return (
    <div className="ai-shell">
      {/* Official Adobe Spectrum Compact Toolbar */}
      <header className="ai-header">
        <div className="ai-header-row">
          <div className="spectrum-ActionGroup spectrum-ActionGroup--compact spectrum-ActionGroup--sizeS">
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={handleNewProject}
            >
              <span className="spectrum-ActionButton-label">New</span>
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={() => ufoOpenRef.current?.click()}
            >
              <span className="spectrum-ActionButton-label">Open</span>
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={handleSaveUfo}
            >
              <span className="spectrum-ActionButton-label">Save</span>
            </button>
            <button
              className={`spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ${
                activeTab === "opentype" ? "is-selected" : ""
              }`}
              onClick={() => openMode("opentype")}
            >
              <span className="spectrum-ActionButton-label">Font Info</span>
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

          <div className="ai-row">
            <select
              className="spectrum-Picker spectrum-Picker--sizeS ai-spectrum-select"
              style={{ width: 96 }}
              value={project.activeMasterId}
              onChange={(e) => dispatch({ type: "SET_ACTIVE_MASTER", masterId: e.target.value })}
            >
              {project.masters.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <div className="ai-brand-diamond" title="Ductus">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none">
                <rect
                  x="9"
                  y="1.2"
                  width="11"
                  height="11"
                  rx="1.5"
                  transform="rotate(45 9 1.2)"
                  fill="currentColor"
                  fillOpacity="0.16"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
                <path
                  d="M7 5.8 H9.4 C11 5.8 11.9 7.1 11.9 9 C11.9 10.9 11 12.2 9.4 12.2 H7 Z"
                  fill="currentColor"
                />
              </svg>
            </div>
          </div>
        </div>

        <div className="ai-header-row">
          <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ flex: 1, minWidth: 96 }}>
            <input
              className="spectrum-Textfield-input"
              placeholder="Type any character..."
              value={charInput}
              onChange={(e) => setCharInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddAndActivateChar()}
            />
          </div>
          <button
            className={`spectrum-ActionButton spectrum-ActionButton--sizeS ${
              charInput.trim() ? "is-selected" : ""
            }`}
            onClick={handleAddAndActivateChar}
          >
            <span className="spectrum-ActionButton-label">Add</span>
          </button>
          <div className="spectrum-ActionGroup spectrum-ActionGroup--compact spectrum-ActionGroup--sizeS">
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={() => handleAddPresetSet("A-Z")}
            >
              <span className="spectrum-ActionButton-label">A-Z</span>
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={() => handleAddPresetSet("a-z")}
            >
              <span className="spectrum-ActionButton-label">a-z</span>
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={() => handleAddPresetSet("0-9")}
            >
              <span className="spectrum-ActionButton-label">0-9</span>
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={() => handleAddPresetSet("TR")}
            >
              <span className="spectrum-ActionButton-label">TR</span>
            </button>
          </div>
        </div>

        <div className="ai-header-row">
          <div className="spectrum-ActionGroup spectrum-ActionGroup--compact spectrum-ActionGroup--sizeS">
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={handleExportTTF}
            >
              <span className="spectrum-ActionButton-label">Export TTF</span>
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item"
              onClick={handleSyncFromIllustrator}
            >
              <span className="spectrum-ActionButton-label">Sync</span>
            </button>
          </div>
          <span style={{ fontSize: 10.5, color: "var(--ai-text-muted)" }}>
            {state.selectedGlyphName ? `Active: ${state.selectedGlyphName}` : ""}
          </span>
        </div>
      </header>

      {/* High-Contrast White Live Preview */}
      <section className="ai-live-preview">
        <div className="ai-live-preview-stage">
          <svg
            className="ai-live-preview-svg"
            viewBox={`-20 -120 ${Math.round(Math.max(livePreview.width, 2200) * (100 / previewScale))} ${
              project.metrics.unitsPerEm + 340
            }`}
            preserveAspectRatio="xMinYMid meet"
          >
            {livePreview.items.map((item, idx) => (
              <g key={idx} transform={`translate(${item.x}, 0)`}>
                {item.d && <path d={item.d} fill="#111111" fillRule="nonzero" />}
              </g>
            ))}
          </svg>
          <input
            className="ai-live-preview-overlay-input"
            value={previewText}
            onChange={(e) => setPreviewText(e.target.value)}
            aria-label="Live preview text"
          />
        </div>
        <div className="ai-live-preview-footer">
          <span style={{ color: "#aaaaaa" }}>Click to type preview</span>
          <span>Live Preview</span>
        </div>
      </section>

      {/* Metrics Bar + Official Spectrum Kerning / Advanced */}
      <div className="ai-metrics-bar">
        <div className="ai-row" style={{ gap: 7 }}>
          <span className="ai-stepper">
            Letter Space:
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS ai-step-btn"
              onClick={() => handleGlobalSpacing(-10)}
            >
              -
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS ai-step-btn"
              onClick={() => handleGlobalSpacing(10)}
            >
              +
            </button>
          </span>
          <span className="ai-stepper">
            Scale:
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS ai-step-btn"
              onClick={() => setPreviewScale((s) => Math.max(50, s - 15))}
            >
              -
            </button>
            <button
              className="spectrum-ActionButton spectrum-ActionButton--sizeS ai-step-btn"
              onClick={() => setPreviewScale((s) => Math.min(200, s + 15))}
            >
              +
            </button>
          </span>
        </div>

        <div className="spectrum-ActionGroup spectrum-ActionGroup--compact spectrum-ActionGroup--sizeS">
          <button
            className={`spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ${
              activeTab === "kerning" ? "is-selected" : ""
            }`}
            onClick={() => openMode(activeTab === "kerning" ? "glyphs" : "kerning")}
          >
            <span className="spectrum-ActionButton-label">Kerning</span>
          </button>
          <button
            className={`spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionGroup-item ${
              advancedOpen && activeTab !== "kerning" ? "is-selected" : ""
            }`}
            onClick={() => {
              const next = !advancedOpen;
              setAdvancedOpen(next);
              if (!next) setActiveTab("glyphs");
            }}
          >
            <span className="spectrum-ActionButton-label">Advanced</span>
          </button>
        </div>
      </div>

      {/* Advanced Tabs */}
      {advancedOpen && (
        <nav className="ai-subtabs">
          {(
            [
              ["glyphs", "Glyphs"],
              ["kerning", "Kerning"],
              ["masters", "Variable"],
              ["opentype", "OpenType & Info"],
              ["export", "Export & Proof"]
            ] as [TabId, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={`ai-subtab ${activeTab === id ? "active" : ""}`}
              onClick={() => setActiveTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>
      )}

      {/* Main Content */}
      {activeTab === "glyphs" ? (
        <GlyphsView search={charInput} onActivateGlyph={handleActivateGlyph} />
      ) : (
        <main className="ai-main">
          {activeTab === "kerning" && <KerningView />}
          {activeTab === "masters" && <MastersView />}
          {activeTab === "opentype" && <FeaturesView />}
          {activeTab === "export" && (
            <ExportView
              mcpConnected={mcpConnected}
              onSelectGlyph={(name) => {
                const g = project.glyphs[name];
                if (g) handleActivateGlyph(g);
                setActiveTab("glyphs");
              }}
            />
          )}
        </main>
      )}

      <footer className="ai-statusbar">
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
          {state.statusMessage}
        </span>
        <span className="ai-mono" style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
          {Object.keys(project.glyphs).length} glyphs | {project.kerning.length} pairs
        </span>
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
