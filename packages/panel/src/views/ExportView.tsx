import React, { useMemo, useRef, useState } from "react";
import { compileTTF } from "@ductus/compiler";
import { auditProject, parseUfo, serializeUfoSources } from "@ductus/font-engine";
import { useStudio } from "../state/projectStore";

interface ExportViewProps {
  mcpConnected: boolean;
  onSelectGlyph: (name: string) => void;
}

export function ExportView({ mcpConnected, onSelectGlyph }: ExportViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [loadedFontFamily, setLoadedFontFamily] = useState<string | null>(null);
  const [compileSummary, setCompileSummary] = useState<string | null>(null);
  const [proofText, setProofText] = useState("AVATAR TO HOT İSTANBUL");
  const [ufoFilesCount, setUfoFilesCount] = useState<number | null>(null);
  const ufoInputRef = useRef<HTMLInputElement | null>(null);

  const diagnostics = useMemo(() => auditProject(project), [project]);
  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warnCount = diagnostics.filter((d) => d.severity === "warning").length;

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCompileAndDownloadTTF = () => {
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
      triggerDownload(blob, `${project.postscriptName}.ttf`);
      setCompileSummary(
        `Compiled ${report.glyphCount} glyphs, ${report.kerningPairs} kerning pairs (${bytes.byteLength} bytes).`
      );
      dispatch({
        type: "SET_STATUS",
        message: `Exported ${project.postscriptName}.ttf (${bytes.byteLength} bytes)`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: `TTF compile failed: ${err instanceof Error ? err.message : String(err)}`
      });
    }
  };

  const handleLiveFontFaceTest = async () => {
    try {
      const { bytes, report } = compileTTF(project, {
        format: "ttf",
        quadraticTolerance: 1,
        includeKerning: true,
        includeMarks: true
      });
      const family = `DuctusLive_${Date.now()}`;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const face = new FontFace(family, copy.buffer);
      await face.load();
      document.fonts.add(face);
      setLoadedFontFamily(family);
      setCompileSummary(
        `Live FontFace loaded: ${report.glyphCount} glyphs, ${report.kerningPairs} kerning pairs (${bytes.byteLength} bytes).`
      );
      dispatch({
        type: "SET_STATUS",
        message: `Loaded live TTF preview (${bytes.byteLength} bytes)`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: `FontFace load failed: ${err instanceof Error ? err.message : String(err)}`
      });
    }
  };

  const handleExportUfoDesignspace = () => {
    const files = serializeUfoSources(project);
    setUfoFilesCount(files.size);
    const dsEntry = Array.from(files.entries()).find(([k]) => k.endsWith(".designspace"));
    if (dsEntry) {
      const blob = new Blob([dsEntry[1]], { type: "application/xml" });
      triggerDownload(blob, dsEntry[0]);
    }
    dispatch({
      type: "SET_STATUS",
      message: `Prepared UFO v3 + designspace (${files.size} files).`
    });
  };

  const handleOpenUfoDirectory = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const map = new Map<string, string>();
    for (const file of Array.from(fileList)) {
      const rel = file.webkitRelativePath;
      const idx = rel.indexOf("/");
      const key = idx >= 0 ? rel.slice(idx + 1) : rel;
      map.set(key, await file.text());
    }
    try {
      const imported = parseUfo(map);
      dispatch({
        type: "COMMIT_PROJECT",
        project: imported,
        message: `Opened UFO '${imported.familyName}' (${Object.keys(imported.glyphs).length} glyphs).`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: `Failed to parse UFO: ${err instanceof Error ? err.message : String(err)}`
      });
    }
  };

  return (
    <>
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Export & Live Proof</span>
          <span className="ai-badge">
            <span className={`ai-dot ${mcpConnected ? "ok" : "warn"}`} />
            MCP {mcpConnected ? "Connected" : "Offline"}
          </span>
        </div>

        <div className="ai-row" style={{ flexWrap: "wrap", marginBottom: 8 }}>
          <button className="ai-btn primary" onClick={handleCompileAndDownloadTTF}>
            Export TTF
          </button>
          <button className="ai-btn" onClick={handleLiveFontFaceTest}>
            Test Live Font
          </button>
          <button className="ai-btn" onClick={handleExportUfoDesignspace}>
            Export UFO / Designspace
          </button>
          <button className="ai-btn" onClick={() => ufoInputRef.current?.click()}>
            Open UFO
          </button>
          <input
            ref={ufoInputRef}
            type="file"
            style={{ display: "none" }}
            webkitdirectory=""
            multiple
            onChange={handleOpenUfoDirectory}
          />
        </div>

        {compileSummary && (
          <div className="ai-mono" style={{ fontSize: 10, color: "var(--ai-success)", marginBottom: 6 }}>
            {compileSummary}
          </div>
        )}
        {ufoFilesCount !== null && (
          <div className="ai-mono" style={{ fontSize: 10, color: "var(--ai-text-muted)", marginBottom: 6 }}>
            UFO v3 source package ready ({ufoFilesCount} files). Use MCP studio_compile_all for OTF, WOFF2, and Variable TTF.
          </div>
        )}

        {loadedFontFamily && (
          <div style={{ marginTop: 8 }}>
            <input
              className="ai-input"
              value={proofText}
              onChange={(e) => setProofText(e.target.value)}
              style={{ marginBottom: 6 }}
            />
            <div className="ai-canvas-box" style={{ padding: 10 }}>
              {[14, 24, 38, 54].map((sz) => (
                <div
                  key={sz}
                  style={{
                    fontFamily: `"${loadedFontFamily}", sans-serif`,
                    fontSize: sz,
                    lineHeight: 1.2,
                    fontKerning: "normal",
                    whiteSpace: "nowrap",
                    overflow: "hidden"
                  }}
                >
                  {proofText}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Preflight QA */}
      <div className="ai-section">
        <div className="ai-section-header">
          <span>Preflight QA</span>
          <span className="ai-badge ai-mono">
            {errorCount} err | {warnCount} warn
          </span>
        </div>
        {diagnostics.length === 0 ? (
          <div style={{ color: "var(--ai-success)" }}>All preflight checks passed.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 200, overflowY: "auto" }}>
            {diagnostics.slice(0, 40).map((d, idx) => (
              <div
                key={`${d.glyphName}-${d.code}-${idx}`}
                className="ai-row"
                style={{ cursor: "pointer" }}
                onClick={() => onSelectGlyph(d.glyphName)}
              >
                <span
                  className={`ai-dot ${
                    d.severity === "error" ? "err" : d.severity === "warning" ? "warn" : "ok"
                  }`}
                />
                <span className="ai-mono" style={{ fontSize: 10 }}>
                  <strong>{d.glyphName}</strong> {d.code}: {d.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
