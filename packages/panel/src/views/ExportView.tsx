import React, { useMemo, useRef, useState } from "react";
import {
  compileOTF,
  compileTTF,
  compileVariableTTF,
  encodeWoff2
} from "@ductus/compiler";
import {
  addExtremes,
  auditProject,
  correctDirection,
  parseUfo,
  roundContours,
  serializeUfoSources
} from "@ductus/font-engine";
import { getActiveGlyphLayer, updateActiveGlyphLayer, useStudio } from "../state/project-store";

const FIXABLE_CODES = new Set([
  "WRONG_WINDING",
  "MISSING_EXTREMA",
  "OFF_GRID",
  "NEGATIVE_ADVANCE"
]);

function getNodeBrotliCompress(): ((data: Uint8Array) => Uint8Array) | null {
  try {
    const req = (window as unknown as { require?: (id: string) => unknown }).require;
    if (!req) return null;
    const zlib = req("zlib") as { brotliCompressSync?: (buf: Uint8Array) => Uint8Array };
    if (typeof zlib?.brotliCompressSync === "function") {
      return (data: Uint8Array) => new Uint8Array(zlib.brotliCompressSync!(data));
    }
  } catch {
    // Not in Node-enabled CEP context
  }
  return null;
}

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
  const fixableCount = diagnostics.filter((d) => FIXABLE_CODES.has(d.code)).length;
  const hasMultipleMasters = project.masters.length > 1 && project.axes.length > 0;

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
      setCompileSummary(`TTF · ${report.glyphCount} glyphs · ${bytes.byteLength} B`);
    } catch (err) {
      setCompileSummary(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCompileAndDownloadOTF = () => {
    try {
      const { bytes, report } = compileOTF(project, {
        includeKerning: true,
        includeMarks: true
      });
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      triggerDownload(new Blob([copy], { type: "font/otf" }), `${project.postscriptName}.otf`);
      setCompileSummary(`OTF · ${report.glyphCount} glyphs · ${bytes.byteLength} B`);
    } catch (err) {
      setCompileSummary(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCompileAndDownloadWOFF2 = () => {
    try {
      const brotli = getNodeBrotliCompress();
      if (!brotli) {
        setCompileSummary("WOFF2 requires Illustrator CEP / Node runtime.");
        return;
      }
      const { bytes, report } = compileTTF(project, {
        format: "ttf",
        quadraticTolerance: 1,
        includeKerning: true,
        includeMarks: true
      });
      const woff2 = encodeWoff2(bytes, brotli);
      const copy = new Uint8Array(woff2.byteLength);
      copy.set(woff2);
      triggerDownload(new Blob([copy], { type: "font/woff2" }), `${project.postscriptName}.woff2`);
      setCompileSummary(`WOFF2 · ${report.glyphCount} glyphs · ${woff2.byteLength} B`);
    } catch (err) {
      setCompileSummary(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCompileAndDownloadVariable = () => {
    try {
      if (!hasMultipleMasters) {
        setCompileSummary("Add at least 2 masters & 1 axis for Variable TTF.");
        return;
      }
      const { bytes, report } = compileVariableTTF(project, {
        quadraticTolerance: 1,
        includeKerning: true,
        includeMarks: true
      });
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      triggerDownload(
        new Blob([copy], { type: "font/ttf" }),
        `${project.familyName.replace(/\s+/g, "")}-VF.ttf`
      );
      setCompileSummary(`VF · ${report.glyphCount} glyphs · ${bytes.byteLength} B`);
    } catch (err) {
      setCompileSummary(err instanceof Error ? err.message : String(err));
    }
  };

  const fixGlyphIssues = (glyphNames: string[]) => {
    let next = project;
    const unique = Array.from(new Set(glyphNames));
    for (const gName of unique) {
      const glyph = next.glyphs[gName];
      if (!glyph) continue;
      next = updateActiveGlyphLayer(next, gName, (layer) => {
        let contours = layer.contours;
        if (contours.length > 0) {
          contours = correctDirection(roundContours(addExtremes(contours)));
        }
        return {
          ...layer,
          advanceWidth: Math.max(0, Math.round(layer.advanceWidth)),
          contours
        };
      });
    }
    dispatch({ type: "COMMIT_PROJECT", project: next });
    setCompileSummary(`Fixed ${unique.length} glyph(s)`);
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
            <span className="spectrum-ActionButton-label">TTF</span>
          </button>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={handleCompileAndDownloadOTF}
          >
            <span className="spectrum-ActionButton-label">OTF (CFF)</span>
          </button>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={handleCompileAndDownloadWOFF2}
          >
            <span className="spectrum-ActionButton-label">WOFF2</span>
          </button>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{
              width: "100%",
              justifyContent: "center",
              opacity: hasMultipleMasters ? 1 : 0.55
            }}
            onClick={handleCompileAndDownloadVariable}
            title={
              hasMultipleMasters
                ? "Export Variable TrueType Font"
                : "Requires at least 2 masters and 1 axis"
            }
          >
            <span className="spectrum-ActionButton-label">Variable</span>
          </button>
        </div>

        <div className="ai-grid-3" style={{ marginTop: 2 }}>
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
            onClick={handleExportUfoDesignspace}
          >
            <span className="spectrum-ActionButton-label">Save UFO</span>
          </button>
          <button
            className="spectrum-ActionButton spectrum-ActionButton--sizeS"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={handleLiveFontFaceTest}
          >
            <span className="spectrum-ActionButton-label">Proof</span>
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
          <div className="ai-row" style={{ gap: 6 }}>
            <span className="ai-mono" style={{ fontSize: 10, color: "#a8a8a8", fontWeight: 400 }}>
              {errorCount} err · {warnCount} warn
            </span>
            {fixableCount > 0 && (
              <button
                className="ai-btn sm"
                onClick={() =>
                  fixGlyphIssues(
                    diagnostics.filter((d) => FIXABLE_CODES.has(d.code)).map((d) => d.glyphName)
                  )
                }
                title="Fix winding, extrema, grid rounding and negative widths"
              >
                Fix All
              </button>
            )}
          </div>
        </div>

        {diagnostics.length === 0 ? (
          <div className="ai-empty-note">All drawn outlines pass preflight.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            {diagnostics.slice(0, 30).map((d, idx) => (
              <div
                key={`${d.glyphName}-${d.code}-${idx}`}
                className="ai-row"
                style={{ cursor: "pointer", alignItems: "flex-start", justifyContent: "space-between" }}
                onClick={() => onSelectGlyph(d.glyphName)}
              >
                <div className="ai-row" style={{ alignItems: "flex-start", minWidth: 0, flex: 1 }}>
                  <span
                    className={`ai-dot ${d.severity === "error" ? "err" : "warn"}`}
                    style={{ marginTop: 4, flexShrink: 0 }}
                  />
                  <span style={{ fontSize: 10.5, color: "#d4d4d4", lineHeight: 1.35 }}>
                    <strong>{d.glyphName}</strong> {d.message}
                  </span>
                </div>
                {FIXABLE_CODES.has(d.code) && (
                  <button
                    className="ai-btn sm"
                    style={{ flexShrink: 0 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      fixGlyphIssues([d.glyphName]);
                    }}
                  >
                    Fix
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
