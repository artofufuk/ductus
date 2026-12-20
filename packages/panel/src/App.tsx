import React, { useEffect, useMemo, useRef, useState } from "react";
import type { IllustratorDocumentStatus, IllustratorThemeId } from "@ductus/shared";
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
  createGlyphArtboardsInIllustrator,
  detectIllustratorTheme,
  getIllustratorStatus,
  isRunningInIllustrator,
  pullArtboardsFromIllustrator,
  pullSelectionFromIllustrator,
  subscribeThemeChanges,
  syncGuidesInIllustrator
} from "./lib/cep";
import { connectMcpBridge } from "./lib/bridge";
import { contoursToSvgPath } from "./lib/svgPath";
import { getActiveGlyphLayer, StudioProvider, useStudio } from "./state/projectStore";
import { DEMO_PROJECT } from "./data/demoProject";
import { GlyphsView } from "./views/GlyphsView";
import { EditorView } from "./views/EditorView";
import { KerningView } from "./views/KerningView";
import { MastersView } from "./views/MastersView";
import { FeaturesView } from "./views/FeaturesView";
import { ExportView } from "./views/ExportView";

type TabId = "glyphs" | "inspector" | "kerning" | "masters" | "opentype" | "export";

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
  const [hostStatus, setHostStatus] = useState<IllustratorDocumentStatus>({
    connected: false,
    selectionCount: 0,
    layers: [],
    guidesFound: {}
  });

  const ufoOpenRef = useRef<HTMLInputElement | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    document.documentElement.setAttribute("data-ai-theme", theme);
  }, [theme]);

  useEffect(() => {
    getIllustratorStatus().then(setHostStatus).catch(() => {});
    return subscribeThemeChanges(setTheme);
  }, []);

  useEffect(() => {
    return connectMcpBridge({
      getProject: () => projectRef.current,
      setProject: (next) =>
        dispatch({ type: "COMMIT_PROJECT", project: next, message: "Synced from MCP" }),
      onStatusChange: setMcpConnected
    });
  }, [dispatch]);

  // Live Preview SVG layout using project's own glyphs + kerning + letterSpace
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
      message: "Created new font project."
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
        message: `Opened ${imported.familyName} (${Object.keys(imported.glyphs).length} glyphs).`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleSaveDesignspace = () => {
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
    dispatch({ type: "SET_STATUS", message: `Saved UFO/Designspace (${files.size} files).` });
  };

  const handleCreateGlyph = async () => {
    const token = charInput.trim();
    if (!token) {
      dispatch({ type: "SET_STATUS", message: "Type a character or glyph name first." });
      return;
    }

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

    let contours = project.glyphs[name]?.contours ?? [];
    let sourceDrawing = project.glyphs[name]?.sourceDrawing;
    if (isRunningInIllustrator()) {
      try {
        const drawing = await pullSelectionFromIllustrator(
          project.metrics.unitsPerEm,
          project.metrics.descender
        );
        contours = illustratorDrawingToContours(drawing, true);
        sourceDrawing = drawing;
      } catch {
        // Allow creating empty slot when nothing is selected in Illustrator
      }
    }

    dispatch({
      type: "COMMIT_PROJECT",
      project: {
        ...project,
        glyphs: {
          ...project.glyphs,
          [name]: {
            name,
            unicode,
            character,
            status: contours.length > 0 ? "review" : "draft",
            advanceWidth: project.glyphs[name]?.advanceWidth ?? 600,
            contours,
            anchors: project.glyphs[name]?.anchors ?? [],
            components: project.glyphs[name]?.components ?? [],
            sourceDrawing
          }
        }
      },
      message:
        contours.length > 0
          ? `Created '${name}' from Illustrator selection (${contours.length} contours).`
          : `Created glyph slot '${name}'.`
    });
    dispatch({ type: "SELECT_GLYPH", name });
    setCharInput("");
  };

  const handleCreatePresetSet = async (preset: "A-Z" | "a-z" | "0-9" | "TR") => {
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
      message: `Added ${preset} (+${added} slots, ${withComposites.built.length} composites).`
    });
  };

  const handleBatchPullArtboards = async () => {
    if (!isRunningInIllustrator()) {
      dispatch({
        type: "SET_STATUS",
        message: "Batch Pull reads named glyph artboards inside Adobe Illustrator."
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
      for (const ab of artboards) {
        const contours = illustratorDrawingToContours(ab.drawing, true);
        const existing = nextGlyphs[ab.glyphName];
        const cp = existing?.unicode ?? codepointForGlyphName(ab.glyphName);
        nextGlyphs[ab.glyphName] = {
          name: ab.glyphName,
          unicode: cp,
          character: cp !== null ? String.fromCodePoint(cp) : existing?.character,
          status: existing?.status ?? "draft",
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
        message: `Batch imported ${artboards.length} artboard(s) from Illustrator.`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleQuickExportTTF = () => {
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
        message: `Exported ${project.postscriptName}.ttf (${report.glyphCount} glyphs, ${bytes.byteLength} bytes).`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleGlobalSpacingStep = (delta: number) => {
    setLetterSpace((v) => v + delta);
    let next = project;
    for (const g of Object.values(project.glyphs)) {
      const layer = getActiveGlyphLayer(project, g);
      next = setAdvanceWidth(next, g.name, Math.max(0, layer.advanceWidth + delta), project.activeMasterId);
    }
    dispatch({
      type: "COMMIT_PROJECT",
      project: next,
      message: `Adjusted global letter spacing (${delta > 0 ? `+${delta}` : delta} UPM).`
    });
  };

  const handleSyncGuides = async () => {
    try {
      await syncGuidesInIllustrator(project.metrics);
      dispatch({ type: "SET_STATUS", message: "Synced Ductus_Metrics guides in Illustrator." });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleCreateArtboards = async () => {
    try {
      const res = await createGlyphArtboardsInIllustrator({
        glyphs: Object.keys(project.glyphs),
        metrics: project.metrics,
        cellSizePt: 200,
        columns: 8
      });
      dispatch({ type: "SET_STATUS", message: `Created ${res.created} glyph artboard(s).` });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const openAdvancedTab = (tab: TabId) => {
    setAdvancedOpen(true);
    setActiveTab(tab);
  };

  return (
    <div className="ai-shell">
      {/* Compact Native Illustrator Toolbar */}
      <header className="ai-header">
        {/* Row 1: Segmented File & Project bar + Master & Diamond Monogram */}
        <div className="ai-header-row">
          <div className="ai-btn-group">
            <button className="ai-btn" onClick={handleNewProject}>
              New
            </button>
            <button className="ai-btn" onClick={() => ufoOpenRef.current?.click()}>
              Open
            </button>
            <button className="ai-btn" onClick={handleSaveDesignspace}>
              Save
            </button>
            <button className="ai-btn" onClick={() => openAdvancedTab("opentype")}>
              Font Info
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

          <div className="ai-toolbar-group">
            <select
              className="ai-select"
              style={{ width: 72, height: 21, fontSize: 10 }}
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
            {!isRunningInIllustrator() && (
              <select
                className="ai-select"
                style={{ width: 74, height: 21, fontSize: 10 }}
                value={theme}
                onChange={(e) => setTheme(e.target.value as IllustratorThemeId)}
                title="Illustrator Brightness"
              >
                <option value="medium-dark">Med Dark</option>
                <option value="darkest">Darkest</option>
                <option value="medium-light">Med Light</option>
                <option value="lightest">Lightest</option>
              </select>
            )}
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
                  fillOpacity="0.18"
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

        {/* Row 2: Type any character + Create Glyph + Quick Sets + Batch */}
        <div className="ai-header-row">
          <input
            className="ai-input"
            style={{ flex: 1, minWidth: 80 }}
            placeholder="Type any character"
            value={charInput}
            onChange={(e) => setCharInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreateGlyph()}
          />
          <button
            className={`ai-btn ${charInput.trim() ? "primary" : ""}`}
            onClick={handleCreateGlyph}
          >
            Create Glyph
          </button>
          <div className="ai-btn-group">
            <button className="ai-btn sm" onClick={() => handleCreatePresetSet("A-Z")}>
              A-Z
            </button>
            <button className="ai-btn sm" onClick={() => handleCreatePresetSet("a-z")}>
              a-z
            </button>
            <button className="ai-btn sm" onClick={() => handleCreatePresetSet("0-9")}>
              0-9
            </button>
            <button className="ai-btn sm" onClick={() => handleCreatePresetSet("TR")} title="Turkish glyphs">
              TR
            </button>
            <button className="ai-btn sm" onClick={handleBatchPullArtboards} title="Pull named glyph artboards">
              Batch
            </button>
          </div>
        </div>

        {/* Row 3: Export / Guides / Artboards + understated status text */}
        <div className="ai-header-row">
          <div className="ai-btn-group">
            <button className="ai-btn" onClick={handleQuickExportTTF}>
              Export
            </button>
            <button className="ai-btn" onClick={() => openAdvancedTab("export")}>
              Install
            </button>
            <button className="ai-btn" onClick={handleSyncGuides}>
              Guides
            </button>
            <button className="ai-btn" onClick={handleCreateArtboards}>
              Artboards
            </button>
          </div>

          <span className="ai-status-text">
            <span>{hostStatus.connected ? "ILST" : "Preview"}</span>
            <span>{mcpConnected ? "MCP" : ""}</span>
          </span>
        </div>
      </header>

      {/* High-Contrast White Live Preview Strip */}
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

      {/* Metrics Control Strip + Advanced Toggle */}
      <div className="ai-metrics-bar">
        <div className="ai-toolbar-group" style={{ gap: 8 }}>
          <span className="ai-stepper">
            Letter Space:
            <button className="ai-step-btn" onClick={() => handleGlobalSpacingStep(-10)}>
              -
            </button>
            <button className="ai-step-btn" onClick={() => handleGlobalSpacingStep(10)}>
              +
            </button>
          </span>

          <span className="ai-stepper">
            Scale:
            <button
              className="ai-step-btn"
              onClick={() => setPreviewScale((s) => Math.max(50, s - 15))}
            >
              -
            </button>
            <button
              className="ai-step-btn"
              onClick={() => setPreviewScale((s) => Math.min(200, s + 15))}
            >
              +
            </button>
          </span>
        </div>

        <button
          className={`ai-btn sm ${advancedOpen ? "primary" : ""}`}
          onClick={() => {
            setAdvancedOpen((v) => {
              const next = !v;
              if (!next) setActiveTab("glyphs");
              return next;
            });
          }}
        >
          Advanced
        </button>
      </div>

      {/* Advanced Professional Tabs */}
      {advancedOpen && (
        <nav className="ai-subtabs" aria-label="Advanced Studio Tools">
          {(
            [
              ["glyphs", "Glyphs"],
              ["inspector", "Bezier Editor"],
              ["kerning", "Kerning"],
              ["masters", "Variable"],
              ["opentype", "OpenType & Info"],
              ["export", "Export & QA"]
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
      <main className="ai-main">
        {activeTab === "glyphs" && (
          <GlyphsView
            search={charInput}
            onOpenEditor={() => openAdvancedTab("inspector")}
          />
        )}
        {activeTab === "inspector" && <EditorView />}
        {activeTab === "kerning" && <KerningView />}
        {activeTab === "masters" && <MastersView />}
        {activeTab === "opentype" && <FeaturesView />}
        {activeTab === "export" && (
          <ExportView
            mcpConnected={mcpConnected}
            onSelectGlyph={(name) => {
              dispatch({ type: "SELECT_GLYPH", name });
              openAdvancedTab("inspector");
            }}
          />
        )}
      </main>

      {/* Native-style Status Bar */}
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
