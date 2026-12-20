import React, { useEffect, useRef, useState } from "react";
import type { IllustratorDocumentStatus, IllustratorThemeId } from "@ductus/shared";
import {
  detectIllustratorTheme,
  getIllustratorStatus,
  isRunningInIllustrator,
  subscribeThemeChanges
} from "./lib/cep";
import { connectMcpBridge } from "./lib/bridge";
import { StudioProvider, useStudio } from "./state/projectStore";
import {
  IconBezier,
  IconExport,
  IconGlyphs,
  IconKerning,
  IconMasters,
  IconOpenType
} from "./components/Icons";
import { GlyphsView } from "./views/GlyphsView";
import { EditorView } from "./views/EditorView";
import { KerningView } from "./views/KerningView";
import { MastersView } from "./views/MastersView";
import { FeaturesView } from "./views/FeaturesView";
import { ExportView } from "./views/ExportView";

type TabId = "glyphs" | "inspector" | "kerning" | "masters" | "opentype" | "export";

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());
  const [activeTab, setActiveTab] = useState<TabId>("glyphs");
  const [mcpConnected, setMcpConnected] = useState(false);
  const [hostStatus, setHostStatus] = useState<IllustratorDocumentStatus>({
    connected: false,
    selectionCount: 0,
    layers: [],
    guidesFound: {}
  });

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

  const navItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "glyphs", label: "Glyphs", icon: <IconGlyphs /> },
    { id: "inspector", label: "Bezier Editor", icon: <IconBezier /> },
    { id: "kerning", label: "Kerning", icon: <IconKerning /> },
    { id: "masters", label: "Variable Masters", icon: <IconMasters /> },
    { id: "opentype", label: "OpenType & Info", icon: <IconOpenType /> },
    { id: "export", label: "Export & Proof", icon: <IconExport /> }
  ];

  return (
    <div className="ai-shell">
      <header className="ai-topbar">
        <div className="ai-topbar-title">
          <span>Ductus</span>
          <span className="ai-badge ai-mono">
            {project.familyName} | {project.metrics.unitsPerEm}
          </span>
        </div>

        <div className="ai-row">
          <select
            className="ai-select"
            style={{ width: 84, height: 19, fontSize: 10 }}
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
              style={{ width: 88, height: 19, fontSize: 10 }}
              value={theme}
              onChange={(e) => setTheme(e.target.value as IllustratorThemeId)}
              title="Preview Illustrator Brightness"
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

      <div className="ai-workspace">
        <nav className="ai-rail" aria-label="Ductus Workspaces">
          {navItems.map((tab) => (
            <button
              key={tab.id}
              className={`ai-rail-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              title={tab.label}
              aria-label={tab.label}
            >
              {tab.icon}
            </button>
          ))}
        </nav>

        <main className="ai-main">
          {activeTab === "glyphs" && (
            <GlyphsView onOpenEditor={() => setActiveTab("inspector")} />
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
                setActiveTab("inspector");
              }}
            />
          )}
        </main>
      </div>

      <footer className="ai-statusbar">
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {state.statusMessage}
        </span>
        <span className="ai-mono">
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
