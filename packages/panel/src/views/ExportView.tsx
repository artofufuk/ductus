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
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { getActiveGlyphLayer, updateActiveGlyphLayer, useStudio } from "../state/project-store";

type ExportFormat = "ttf" | "otf" | "woff2" | "variable";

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

  const [format, setFormat] = useState<ExportFormat>("ttf");
  const [loadedFontFamily, setLoadedFontFamily] = useState<string | null>(null);
  const [compileSummary, setCompileSummary] = useState<string | null>(null);
  const [proofText, setProofText] = useState("AVO HOT");
  const ufoInputRef = useRef<HTMLInputElement | null>(null);

  const diagnostics = useMemo(
    () => auditProject(project).filter((d) => d.code !== "EMPTY_GLYPH"),
    [project]
  );
  const issueCount = diagnostics.length;
  const fixableCount = diagnostics.filter((d) => FIXABLE_CODES.has(d.code)).length;
  const hasMultipleMasters = project.masters.length > 1 && project.axes.length > 0;

  const formatOptions: MenuOption[] = useMemo(
    () => [
      { value: "ttf", label: "TrueType (.ttf)" },
      { value: "otf", label: "OpenType CFF (.otf)" },
      { value: "woff2", label: "Web Font (.woff2)" },
      { value: "variable", label: "Variable (.ttf)" }
    ],
    []
  );

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportSelected = () => {
    try {
      if (format === "ttf") {
        const { bytes, report } = compileTTF(project, {
          format: "ttf",
          quadraticTolerance: 1,
          includeKerning: true,
          includeMarks: true
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        triggerDownload(new Blob([copy], { type: "font/ttf" }), `${project.postscriptName}.ttf`);
        setCompileSummary(`Exported TTF · ${report.glyphCount} glyphs`);
      } else if (format === "otf") {
        const { bytes, report } = compileOTF(project, {
          includeKerning: true,
          includeMarks: true
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        triggerDownload(new Blob([copy], { type: "font/otf" }), `${project.postscriptName}.otf`);
        setCompileSummary(`Exported OTF · ${report.glyphCount} glyphs`);
      } else if (format === "woff2") {
        const brotli = getNodeBrotliCompress();
        if (!brotli) {
          setCompileSummary("WOFF2 requires Illustrator CEP runtime.");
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
        setCompileSummary(`Exported WOFF2 · ${report.glyphCount} glyphs`);
      } else {
        if (!hasMultipleMasters) {
          setCompileSummary("Add at least 2 masters & 1 axis first.");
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
        setCompileSummary(`Exported Variable · ${report.glyphCount} glyphs`);
      }
    } catch (err) {
      setCompileSummary(err instanceof Error ? err.message : String(err));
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
      setCompileSummary(`Proof loaded · ${report.glyphCount} glyphs`);
    } catch (err) {
      setCompileSummary(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportUfoDesignspace = () => {
    const files = serializeUfoSources(project);
    const dsEntry = Array.from(files.entries()).find(([k]) => k.endsWith(".designspace"));
    if (dsEntry) {
      triggerDownload(new Blob([dsEntry[1]], { type: "application/xml" }), dsEntry[0]);
    }
    setCompileSummary(`Saved UFO (${files.size} files)`);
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
      dispatch({ type: "COMMIT_PROJECT", project: imported });
      setCompileSummary(`Opened ${imported.familyName}`);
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

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Export Section (Adobe Illustrator Asset Export style) */}
      <div className="ai-prop-section">
        <div className="ai-prop-title">
          <span>Export</span>
        </div>

        <div className="ai-prop-row" style={{ gridTemplateColumns: "48px 1fr" }}>
          <span className="ai-prop-label">Format</span>
          <MenuSelect
            value={format}
            options={formatOptions}
            onChange={(v) => setFormat(v as ExportFormat)}
          />
        </div>

        <button
          className="ai-btn-accent"
          onClick={handleExportSelected}
        >
          Export Font
        </button>

        {compileSummary && (
          <div style={{ fontSize: 10, color: "var(--ai-text-muted)", lineHeight: 1.35 }}>
            {compileSummary}
          </div>
        )}
      </div>

      {/* Source & Live Proof Section */}
      <div className="ai-prop-section">
        <div className="ai-prop-title">
          <span>Source &amp; Proof</span>
        </div>

        <div className="ai-grid-2">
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
        </div>

        <button
          className="spectrum-ActionButton spectrum-ActionButton--sizeS"
          style={{ width: "100%", justifyContent: "center" }}
          onClick={handleLiveFontFaceTest}
        >
          <span className="spectrum-ActionButton-label">Live Proof</span>
        </button>

        <input
          ref={ufoInputRef}
          type="file"
          style={{ display: "none" }}
          webkitdirectory=""
          multiple
          onChange={handleOpenUfoDirectory}
        />

        {loadedFontFamily && (
          <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 2 }}>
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

      {/* Preflight Section */}
      <div className="ai-prop-section" style={{ flex: 1, borderBottom: "none", overflowY: "auto" }}>
        <div className="ai-prop-title">
          <span>Preflight</span>
          <div className="ai-row" style={{ gap: 6 }}>
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 400,
                color: issueCount === 0 ? "var(--ai-text-muted)" : "var(--ai-warning)"
              }}
            >
              {issueCount === 0 ? "0 issues" : `${issueCount} issue(s)`}
            </span>
            {fixableCount > 0 && (
              <button
                className="spectrum-ActionButton spectrum-ActionButton--sizeS"
                onClick={() =>
                  fixGlyphIssues(
                    diagnostics.filter((d) => FIXABLE_CODES.has(d.code)).map((d) => d.glyphName)
                  )
                }
                title="Fix winding, extrema, grid rounding and negative widths"
              >
                <span className="spectrum-ActionButton-label">Fix All</span>
              </button>
            )}
          </div>
        </div>

        {diagnostics.length === 0 ? (
          <div style={{ fontSize: 10.5, color: "var(--ai-text-subtle)", padding: "4px 0" }}>
            Ready to export.
          </div>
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
                  <span style={{ fontSize: 10.5, color: "var(--ai-text)", lineHeight: 1.35 }}>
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
