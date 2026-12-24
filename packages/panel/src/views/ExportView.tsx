import React, { useMemo, useRef, useState } from "react";
import { compileTTF } from "@ductus/compiler";
import { auditProject, parseUfo, serializeUfoSources } from "@ductus/font-engine";
import { useStudio } from "../state/project-store";

interface ExportViewProps {
  mcpConnected: boolean;
  onSelectGlyph: (name: string) => void;
}

export function ExportView({ onSelectGlyph }: ExportViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const [loadedFontFamily, setLoadedFontFamily] = useState<string | null>(null);
  const [compileSummary, setCompileSummary] = useState<string | null>(null);
  const [proofText, setProofText] = useState("AVO HOT");
  const ufoInputRef = useRef<HTMLInputElement | null>(null);

  // Only show actionable errors & warnings (filter out noisy EMPTY_GLYPH info on undrawn slots)
  const diagnostics = useMemo(
    () => auditProject(project).filter((d) => d.code !== "EMPTY_GLYPH"),
    [project]
  );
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
      triggerDownload(new Blob([copy], { type: "font/ttf" }), `${project.postscriptName}.ttf`);
      setCompileSummary(`${report.glyphCount} glyphs · ${bytes.byteLength} bytes`);
      dispatch({ type: "SET_STATUS", message: `Exported ${project.postscriptName}.ttf` });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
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
      const family = `DuctusProof_${Date.now()}`;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const face = new FontFace(family, copy.buffer);
      await face.load();
      document.fonts.add(face);
      setLoadedFontFamily(family);
      setCompileSummary(`Loaded ${report.glyphCount} glyphs (${bytes.byteLength} B)`);
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleExportUfoDesignspace = () => {
    const files = serializeUfoSources(project);
    const dsEntry = Array.from(files.entries()).find(([k]) => k.endsWith(".designspace"));
    if (dsEntry) {
      triggerDownload(new Blob([dsEntry[1]], { type: "application/xml" }), dsEntry[0]);
    }
    setCompileSummary(`UFO v3 + designspace (${files.size} files)`);
  };

  const handleOpenUfoDirectory = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-prop-section">
        <div className="ai-prop-title">
          <span>Output</span>
          {compileSummary && (
            <span className="ai-mono" style={{ fontSize: 10, color: "#a8a8a8", fontWeight: 400 }}>
              {compileSummary}
            </span>
          )}
        </div>

        <div className="ai-grid-2">
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={handleCompileAndDownloadTTF}
          >
            <span className="spectrum-ActionButton-label">Export TTF</span>
          </button>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={handleExportUfoDesignspace}
          >
            <span className="spectrum-ActionButton-label">Save UFO</span>
          </button>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={() => ufoInputRef.current?.click()}
          >
            <span className="spectrum-ActionButton-label">Open UFO</span>
          </button>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={handleLiveFontFaceTest}
          >
            <span className="spectrum-ActionButton-label">Live Proof</span>
          </button>
        </div>

        <input
          ref={ufoInputRef}
          type="file"
          style={{ display: "none" }}
          webkitdirectory=""
          multiple
          onChange={handleOpenUfoDirectory}
        />

        {loadedFontFamily && (
          <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 4 }}>
            <div className="spectrum-Textfield spectrum-Textfield--sizeS" style={{ width: "100%" }}>
              <input
                className="spectrum-Textfield-input"
                value={proofText}
                onChange={(e) => setProofText(e.target.value)}
              />
            </div>
            <div
              style={{
                background: "#ffffff",
                color: "#111111",
                borderRadius: 2,
                padding: "8px 10px"
              }}
            >
              {[16, 28, 42].map((sz) => (
                <div
                  key={sz}
                  style={{
                    fontFamily: `"${loadedFontFamily}", sans-serif`,
                    fontSize: sz,
                    lineHeight: 1.2,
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

      <div className="ai-prop-section" style={{ flex: 1, borderBottom: "none", overflowY: "auto" }}>
        <div className="ai-prop-title">
          <span>Preflight</span>
          <span className="ai-mono" style={{ fontSize: 10, color: "#a8a8a8", fontWeight: 400 }}>
            {errorCount} err · {warnCount} warn
          </span>
        </div>

        {diagnostics.length === 0 ? (
          <div className="ai-empty-note">All drawn outlines pass preflight.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            {diagnostics.slice(0, 30).map((d, idx) => (
              <div
                key={`${d.glyphName}-${d.code}-${idx}`}
                className="ai-row"
                style={{ cursor: "pointer", alignItems: "flex-start" }}
                onClick={() => onSelectGlyph(d.glyphName)}
              >
                <span
                  className={`ai-dot ${d.severity === "error" ? "err" : "warn"}`}
                  style={{ marginTop: 4 }}
                />
                <span style={{ fontSize: 10.5, color: "#d4d4d4", lineHeight: 1.35 }}>
                  <strong>{d.glyphName}</strong> {d.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
