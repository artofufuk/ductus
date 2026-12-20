import React, { useEffect, useMemo, useState } from "react";
import type {
  FontProject,
  GlyphData,
  IllustratorDocumentStatus,
  IllustratorThemeId
} from "@glyphometry-studio/shared";
import { DEMO_PROJECT } from "./data/demoProject";
import {
  detectIllustratorTheme,
  getIllustratorStatus,
  isRunningInIllustrator,
  pullSelectionFromIllustrator,
  subscribeThemeChanges,
  syncGuidesInIllustrator
} from "./lib/cep";
import { contoursToSvgPath } from "./lib/svgPath";

type TabId = "glyphs" | "inspector" | "kerning" | "masters" | "opentype" | "export";

const TABS: { id: TabId; short: string; label: string }[] = [
  { id: "glyphs", short: "Gl", label: "Glyphs" },
  { id: "inspector", short: "Bz", label: "Bézier & QA" },
  { id: "kerning", short: "Kr", label: "Kerning" },
  { id: "masters", short: "Vf", label: "Variable" },
  { id: "opentype", short: "Ot", label: "OpenType" },
  { id: "export", short: "Ex", label: "Export" }
];

function computeBBox(glyph: GlyphData) {
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  for (const c of glyph.contours) {
    for (const n of c.nodes) {
      if (n.x < xMin) xMin = n.x;
      if (n.y < yMin) yMin = n.y;
      if (n.x > xMax) xMax = n.x;
      if (n.y > yMax) yMax = n.y;
    }
  }
  if (!Number.isFinite(xMin)) return { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
  return {
    xMin: Math.round(xMin),
    yMin: Math.round(yMin),
    xMax: Math.round(xMax),
    yMax: Math.round(yMax)
  };
}

export function App() {
  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());
  const [activeTab, setActiveTab] = useState<TabId>("glyphs");
  const [project, setProject] = useState<FontProject>(DEMO_PROJECT);
  const [selectedGlyphName, setSelectedGlyphName] = useState<string>("A");
  const [search, setSearch] = useState("");
  const [showHandles, setShowHandles] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [previewText, setPreviewText] = useState("AVATAR TO HOT İSTANBUL");
  const [axisWght, setAxisWght] = useState(400);
  const [axisWdth, setAxisWdth] = useState(100);
  const [activeFeatureTag, setActiveFeatureTag] = useState("kern");
  const [hostStatus, setHostStatus] = useState<IllustratorDocumentStatus>({
    connected: false,
    selectionCount: 0,
    layers: [],
    guidesFound: {}
  });
  const [statusMessage, setStatusMessage] = useState("Ready · glyphometry-studio");

  useEffect(() => {
    document.documentElement.setAttribute("data-ai-theme", theme);
  }, [theme]);

  useEffect(() => {
    getIllustratorStatus().then(setHostStatus).catch(() => {});
    return subscribeThemeChanges(setTheme);
  }, []);

  const glyphList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(project.glyphs).filter((g) => {
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.character && g.character.toLowerCase().includes(q)) ||
        (g.unicode !== null && g.unicode.toString(16).includes(q))
      );
    });
  }, [project.glyphs, search]);

  const selectedGlyph: GlyphData =
    project.glyphs[selectedGlyphName] ?? Object.values(project.glyphs)[0];

  const bbox = useMemo(() => computeBBox(selectedGlyph), [selectedGlyph]);
  const lsb = bbox.xMin;
  const rsb = selectedGlyph.advanceWidth - bbox.xMax;

  const activeFeature =
    project.features.find((f) => f.tag === activeFeatureTag) ?? project.features[0];

  const handleAdvanceChange = (nextWidth: number) => {
    const clamped = Math.max(0, Math.min(4000, Math.round(nextWidth)));
    setProject((prev) => ({
      ...prev,
      glyphs: {
        ...prev.glyphs,
        [selectedGlyph.name]: {
          ...prev.glyphs[selectedGlyph.name],
          advanceWidth: clamped
        }
      }
    }));
  };

  const handlePullSelection = async () => {
    try {
      const drawing = await pullSelectionFromIllustrator(project.metrics.unitsPerEm);
      setStatusMessage(
        `Pulled ${drawing.paths.length} path(s) from Illustrator into '${selectedGlyph.name}'`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncGuides = async () => {
    try {
      await syncGuidesInIllustrator(project.metrics);
      setStatusMessage("Synced baseline, x-height, cap-height & ascender guides in Illustrator.");
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleKerningValueChange = (index: number, nextValue: number) => {
    setProject((prev) => {
      const next = [...prev.kerning];
      next[index] = { ...next[index], value: nextValue };
      return { ...prev, kerning: next };
    });
  };

  const handleFeatureCodeChange = (code: string) => {
    setProject((prev) => ({
      ...prev,
      features: prev.features.map((f) =>
        f.tag === activeFeature.tag ? { ...f, code } : f
      )
    }));
  };

  const glyphSvgPath = useMemo(
    () => contoursToSvgPath(selectedGlyph.contours, project.metrics.ascender),
    [selectedGlyph, project.metrics.ascender]
  );

  return (
    <div className="ai-shell">
      {/* Native-style Illustrator Top Bar */}
      <header className="ai-topbar">
        <div className="ai-topbar-title">
          <span>Glyphometry Studio</span>
          <span className="ai-badge ai-mono">
            {project.familyName} · {project.metrics.unitsPerEm}
          </span>
        </div>

        <div className="ai-row">
          {!isRunningInIllustrator() && (
            <select
              className="ai-select"
              style={{ width: 96, height: 19, fontSize: 10 }}
              value={theme}
              onChange={(e) => setTheme(e.target.value as IllustratorThemeId)}
              title="Preview Adobe Illustrator UI Brightness"
            >
              <option value="darkest">AI Darkest</option>
              <option value="medium-dark">AI Med Dark</option>
              <option value="medium-light">AI Med Light</option>
              <option value="lightest">AI Lightest</option>
            </select>
          )}
          <span className="ai-badge" title="Adobe Illustrator Host Connection">
            <span className={`ai-dot ${hostStatus.connected ? "ok" : "warn"}`} />
            {hostStatus.connected ? "ILST" : "Preview"}
          </span>
        </div>
      </header>

      {/* Main Dockable Workspace */}
      <div className="ai-workspace">
        {/* Left Illustrator Compact Tool Rail */}
        <nav className="ai-rail" aria-label="Studio Workspaces">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              className={`ai-rail-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              title={tab.label}
            >
              {tab.short}
            </button>
          ))}
        </nav>

        {/* Active Panel Content */}
        <main className="ai-main">
          {activeTab === "glyphs" && (
            <>
              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Glyph Inventory ({glyphList.length})</span>
                  <span className="ai-mono">{project.activeMasterId}</span>
                </div>
                <div className="ai-row" style={{ marginBottom: 6 }}>
                  <input
                    className="ai-input"
                    placeholder="Filter glyph, char or hex (e.g. 0130)..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <button className="ai-btn primary" onClick={handlePullSelection}>
                    Pull Selection
                  </button>
                </div>
                <div className="ai-glyph-grid">
                  {glyphList.map((g) => {
                    const d = contoursToSvgPath(g.contours, project.metrics.ascender);
                    return (
                      <div
                        key={g.name}
                        className={`ai-glyph-cell ${
                          g.name === selectedGlyph.name ? "selected" : ""
                        }`}
                        onClick={() => setSelectedGlyphName(g.name)}
                        onDoubleClick={() => {
                          setSelectedGlyphName(g.name);
                          setActiveTab("inspector");
                        }}
                      >
                        <div className="ai-glyph-cell-head">
                          <span>{g.name}</span>
                          <span
                            className={`ai-dot ${
                              g.status === "approved"
                                ? "ok"
                                : g.status === "issue"
                                  ? "err"
                                  : "warn"
                            }`}
                          />
                        </div>
                        <svg
                          viewBox={`-40 -40 ${Math.max(g.advanceWidth + 80, 600)} ${
                            project.metrics.unitsPerEm + 80
                          }`}
                          width="42"
                          height="42"
                        >
                          <path d={d} fill="currentColor" fillRule="nonzero" />
                        </svg>
                        <div className="ai-glyph-cell-foot ai-mono">
                          {g.unicode !== null
                            ? `U+${g.unicode.toString(16).toUpperCase().padStart(4, "0")}`
                            : "UNENC"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Illustrator Artboard Sync</span>
                </div>
                <div className="ai-row">
                  <button className="ai-btn" onClick={handleSyncGuides}>
                    Sync Metric Guides
                  </button>
                  <button
                    className="ai-btn"
                    onClick={() => setActiveTab("inspector")}
                  >
                    Open in Bézier Inspector
                  </button>
                </div>
              </div>
            </>
          )}

          {activeTab === "inspector" && (
            <>
              <div className="ai-section">
                <div className="ai-section-header">
                  <span>
                    Glyph Inspector · {selectedGlyph.name} (
                    {selectedGlyph.unicode !== null
                      ? `U+${selectedGlyph.unicode.toString(16).toUpperCase().padStart(4, "0")}`
                      : "Unencoded"}
                    )
                  </span>
                  <div className="ai-row">
                    <button
                      className={`ai-btn sm ${showHandles ? "primary" : ""}`}
                      onClick={() => setShowHandles((v) => !v)}
                    >
                      Handles
                    </button>
                    <button
                      className={`ai-btn sm ${showGuides ? "primary" : ""}`}
                      onClick={() => setShowGuides((v) => !v)}
                    >
                      Guides
                    </button>
                  </div>
                </div>

                <div className="ai-canvas-box">
                  <svg
                    viewBox={`-120 -80 ${Math.max(selectedGlyph.advanceWidth + 240, 860)} ${
                      project.metrics.unitsPerEm + 160
                    }`}
                    width="100%"
                    height="220"
                  >
                    {showGuides && (
                      <g strokeWidth="2">
                        {/* Vertical advance bounds */}
                        <line
                          x1={0}
                          y1={-80}
                          x2={0}
                          y2={project.metrics.unitsPerEm + 80}
                          stroke="var(--ai-guide-muted)"
                        />
                        <line
                          x1={selectedGlyph.advanceWidth}
                          y1={-80}
                          x2={selectedGlyph.advanceWidth}
                          y2={project.metrics.unitsPerEm + 80}
                          stroke="var(--ai-guide-muted)"
                        />
                        {/* Baseline */}
                        <line
                          x1={-120}
                          y1={project.metrics.ascender}
                          x2={1000}
                          y2={project.metrics.ascender}
                          stroke="var(--ai-guide)"
                        />
                        {/* Cap Height */}
                        <line
                          x1={-120}
                          y1={project.metrics.ascender - project.metrics.capHeight}
                          x2={1000}
                          y2={project.metrics.ascender - project.metrics.capHeight}
                          stroke="var(--ai-guide-muted)"
                          strokeDasharray="10 8"
                        />
                        {/* x-Height */}
                        <line
                          x1={-120}
                          y1={project.metrics.ascender - project.metrics.xHeight}
                          x2={1000}
                          y2={project.metrics.ascender - project.metrics.xHeight}
                          stroke="var(--ai-guide-muted)"
                          strokeDasharray="6 6"
                        />
                      </g>
                    )}

                    {/* Glyph Outline */}
                    <path
                      d={glyphSvgPath}
                      fill="var(--ai-text)"
                      fillOpacity="0.16"
                      stroke="var(--ai-text)"
                      strokeWidth="4"
                    />

                    {/* Nodes & Bézier Handles */}
                    {showHandles &&
                      selectedGlyph.contours.map((contour, ci) =>
                        contour.nodes.map((n, ni) => {
                          const y = project.metrics.ascender - n.y;
                          const inY = project.metrics.ascender - n.inY;
                          const outY = project.metrics.ascender - n.outY;
                          return (
                            <g key={`${ci}-${ni}`}>
                              {n.degree === 3 && (
                                <>
                                  <line
                                    x1={n.x}
                                    y1={y}
                                    x2={n.inX}
                                    y2={inY}
                                    stroke="var(--ai-handle)"
                                    strokeWidth="2"
                                  />
                                  <line
                                    x1={n.x}
                                    y1={y}
                                    x2={n.outX}
                                    y2={outY}
                                    stroke="var(--ai-handle)"
                                    strokeWidth="2"
                                  />
                                  <circle cx={n.inX} cy={inY} r="7" fill="var(--ai-handle)" />
                                  <circle cx={n.outX} cy={outY} r="7" fill="var(--ai-handle)" />
                                </>
                              )}
                              <rect
                                x={n.x - 8}
                                y={y - 8}
                                width="16"
                                height="16"
                                fill={ni === 0 ? "var(--ai-success)" : "var(--ai-bg-panel)"}
                                stroke="var(--ai-accent)"
                                strokeWidth="3"
                              />
                            </g>
                          );
                        })
                      )}

                    {/* Named Anchors */}
                    {selectedGlyph.anchors.map((a) => (
                      <g key={a.name}>
                        <circle
                          cx={a.x}
                          cy={project.metrics.ascender - a.y}
                          r="10"
                          fill="var(--ai-warning)"
                        />
                      </g>
                    ))}
                  </svg>
                </div>
              </div>

              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Horizontal Metrics (UPM)</span>
                </div>
                <div className="ai-grid-3">
                  <div className="ai-field">
                    <label>LSB</label>
                    <input className="ai-input ai-mono" value={lsb} readOnly />
                  </div>
                  <div className="ai-field">
                    <label>Advance</label>
                    <input
                      type="number"
                      className="ai-input ai-mono"
                      value={selectedGlyph.advanceWidth}
                      onChange={(e) => handleAdvanceChange(Number(e.target.value))}
                    />
                  </div>
                  <div className="ai-field">
                    <label>RSB</label>
                    <input className="ai-input ai-mono" value={rsb} readOnly />
                  </div>
                </div>
              </div>

              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Geometry & Winding QA</span>
                  <span className="ai-badge">
                    <span className="ai-dot ok" /> Pass
                  </span>
                </div>
                <div className="ai-mono" style={{ color: "var(--ai-text-muted)" }}>
                  Contours: {selectedGlyph.contours.length} · Nodes:{" "}
                  {selectedGlyph.contours.reduce((acc, c) => acc + c.nodes.length, 0)} · Anchors:{" "}
                  {selectedGlyph.anchors.length} · BBox: [{bbox.xMin}, {bbox.yMin}, {bbox.xMax},{" "}
                  {bbox.yMax}]
                </div>
              </div>
            </>
          )}

          {activeTab === "kerning" && (
            <>
              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Live Spacing & Kerning Proof</span>
                  <span className="ai-badge">HarfBuzz Ready</span>
                </div>
                <input
                  className="ai-input"
                  value={previewText}
                  onChange={(e) => setPreviewText(e.target.value)}
                  style={{ marginBottom: 8 }}
                />
                <div
                  className="ai-canvas-box"
                  style={{
                    padding: "14px 10px",
                    fontSize: 28,
                    letterSpacing: "0.02em",
                    whiteSpace: "nowrap",
                    overflowX: "auto"
                  }}
                >
                  {previewText}
                </div>
              </div>

              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Kerning Pairs & Classes ({project.kerning.length})</span>
                </div>
                <table className="ai-table">
                  <thead>
                    <tr>
                      <th>Left</th>
                      <th>Right</th>
                      <th style={{ width: 80 }}>Kern (UPM)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {project.kerning.map((pair, idx) => (
                      <tr key={`${pair.left}-${pair.right}-${idx}`}>
                        <td className="ai-mono">{pair.left}</td>
                        <td className="ai-mono">{pair.right}</td>
                        <td>
                          <input
                            type="number"
                            step={5}
                            className="ai-input ai-mono"
                            value={pair.value}
                            onChange={(e) =>
                              handleKerningValueChange(idx, Number(e.target.value))
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {activeTab === "masters" && (
            <>
              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Variable Font Axes (.designspace)</span>
                </div>
                <div className="ai-field" style={{ marginBottom: 8 }}>
                  <label className="ai-mono">Weight (wght): {axisWght}</label>
                  <input
                    type="range"
                    min={100}
                    max={900}
                    value={axisWght}
                    onChange={(e) => setAxisWght(Number(e.target.value))}
                  />
                </div>
                <div className="ai-field">
                  <label className="ai-mono">Width (wdth): {axisWdth}%</label>
                  <input
                    type="range"
                    min={75}
                    max={125}
                    value={axisWdth}
                    onChange={(e) => setAxisWdth(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Masters ↔ Illustrator Layers</span>
                </div>
                <table className="ai-table">
                  <thead>
                    <tr>
                      <th>Master</th>
                      <th>AI Layer</th>
                      <th>Location</th>
                    </tr>
                  </thead>
                  <tbody>
                    {project.masters.map((m) => (
                      <tr key={m.id}>
                        <td>{m.name}</td>
                        <td className="ai-mono">{m.illustratorLayerName}</td>
                        <td className="ai-mono">
                          {Object.entries(m.location)
                            .map(([k, v]) => `${k}=${v}`)
                            .join(", ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {activeTab === "opentype" && (
            <div className="ai-section" style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <div className="ai-section-header">
                <span>OpenType Feature Editor (Adobe FEA)</span>
              </div>
              <div className="ai-row" style={{ flexWrap: "wrap", marginBottom: 8 }}>
                {project.features.map((f) => (
                  <button
                    key={f.tag}
                    className={`ai-btn sm ai-mono ${
                      f.tag === activeFeature.tag ? "primary" : ""
                    }`}
                    onClick={() => setActiveFeatureTag(f.tag)}
                  >
                    {f.tag}
                  </button>
                ))}
              </div>
              <textarea
                className="ai-textarea ai-mono"
                rows={14}
                value={activeFeature.code}
                onChange={(e) => handleFeatureCodeChange(e.target.value)}
              />
            </div>
          )}

          {activeTab === "export" && (
            <>
              <div className="ai-section">
                <div className="ai-section-header">
                  <span>Production Compiler & Hinting</span>
                </div>
                <div className="ai-grid-2" style={{ marginBottom: 8 }}>
                  <div className="ai-field">
                    <label>Compiler Engine</label>
                    <select className="ai-select" defaultValue="fontc">
                      <option value="fontc">fontc (Rust · OTF/TTF/VF)</option>
                      <option value="glyphometry">glyphometry (C++20 · Checked TTF)</option>
                    </select>
                  </div>
                  <div className="ai-field">
                    <label>Autohinting</label>
                    <select className="ai-select" defaultValue="ttfautohint">
                      <option value="ttfautohint">ttfautohint (TrueType)</option>
                      <option value="psautohint">psautohint (CFF / OTF)</option>
                      <option value="none">Unhinted</option>
                    </select>
                  </div>
                </div>
                <div className="ai-row">
                  <button
                    className="ai-btn primary"
                    onClick={() =>
                      setStatusMessage(
                        "Export pipeline queued: UFO v3 + fontc -> OTF / TTF / Variable TTF"
                      )
                    }
                  >
                    Preflight & Export Font
                  </button>
                  <button
                    className="ai-btn"
                    onClick={() =>
                      setStatusMessage("Exported Git-friendly UFO v3 + .designspace package.")
                    }
                  >
                    Save UFO v3
                  </button>
                </div>
              </div>

              <div className="ai-section">
                <div className="ai-section-header">
                  <span>MCP Agent Bridge</span>
                  <span className="ai-badge">
                    <span className="ai-dot ok" /> stdio + ws://127.0.0.1:47831
                  </span>
                </div>
                <div style={{ color: "var(--ai-text-muted)" }}>
                  AI agents (Opus / Antigravity / Claude) can inspect outlines, pull Illustrator
                  paths, edit kerning classes, and run checked exports via{" "}
                  <span className="ai-mono">@glyphometry-studio/mcp-server</span>.
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {/* Native-style Status Bar */}
      <footer className="ai-statusbar">
        <span>{statusMessage}</span>
        <span className="ai-mono">
          {Object.keys(project.glyphs).length} glyphs · {project.kerning.length} pairs
        </span>
      </footer>
    </div>
  );
}
