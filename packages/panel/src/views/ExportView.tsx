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
import { updateActiveGlyphLayer, useStudio } from "../state/project-store";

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
  const [compileSummary, setCompileSummary] = useState<string | null>(null);
  const ufoInputRef = useRef<HTMLInputElement | null>(null);

  const diagnostics = useMemo(() => {
    const raw = auditProject(project).filter(
      (d) => d.severity === "error" || d.severity === "warning"
    );
    const seen = new Set<string>();
    return raw.filter((d) => {
      const k = `${d.glyphName ?? ""}|${d.code}|${d.contourIndex ?? ""}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [project]);

  const fixableGlyphs = useMemo(
    () =>
      Array.from(
        new Set(
          diagnostics
            .filter((d) => d.glyphName && FIXABLE_CODES.has(d.code))
            .map((d) => d.glyphName!)
        )
      ),
    [diagnostics]
  );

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

  const outputFilename =
    format === "variable"
      ? `${project.familyName.replace(/\s+/g, "")}-VF.ttf`
      : `${project.postscriptName}.${format}`;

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
        triggerDownload(new Blob([copy], { type: "font/ttf" }), outputFilename);
        setCompileSummary(`Exported ${outputFilename} (${report.glyphCount})`);
      } else if (format === "otf") {
        const { bytes, report } = compileOTF(project, {
          includeKerning: true,
          includeMarks: true
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        triggerDownload(new Blob([copy], { type: "font/otf" }), outputFilename);
        setCompileSummary(`Exported ${outputFilename} (${report.glyphCount})`);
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
        triggerDownload(new Blob([copy], { type: "font/woff2" }), outputFilename);
        setCompileSummary(`Exported ${outputFilename} (${report.glyphCount})`);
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
        triggerDownload(new Blob([copy], { type: "font/ttf" }), outputFilename);
        setCompileSummary(`Exported ${outputFilename} (${report.glyphCount})`);
      }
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
      <input
        ref={ufoInputRef}
        type="file"
        style={{ display: "none" }}
        webkitdirectory=""
        multiple
        onChange={handleOpenUfoDirectory}
      />

      <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
        <div className="ai-form-row">
          <span className="ai-form-label">Format</span>
          <MenuSelect
            className="ai-menu-select--char"
            width="100%"
            value={format}
            options={formatOptions}
            onChange={(v) => setFormat(v as ExportFormat)}
          />
        </div>

        <div className="ai-form-row">
          <span className="ai-form-label">File</span>
          <div
            className="ai-form-input ai-mono"
            style={{
              display: "flex",
              alignItems: "center",
              color: "#bdbdbd",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap"
            }}
            title={outputFilename}
          >
            {outputFilename}
          </div>
        </div>

        <button
          type="button"
          className="ai-btn-accent"
          style={{ height: 24, borderRadius: 2, marginTop: 2 }}
          onClick={handleExportSelected}
        >
          Export
        </button>

        {compileSummary && (
          <div style={{ fontSize: 10, color: "#b8b8b8", lineHeight: 1.35 }}>
            {compileSummary}
          </div>
        )}

        {diagnostics.length > 0 && (
          <>
            <div className="ai-char-divider" />
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {diagnostics.slice(0, 16).map((d, i) => (
                <button
                  key={`${d.code}-${d.glyphName ?? i}-${i}`}
                  type="button"
                  onClick={() => d.glyphName && onSelectGlyph(d.glyphName)}
                  style={{
                    border: "1px solid #575757",
                    borderRadius: 2,
                    background: "#404040",
                    padding: "4px 6px",
                    textAlign: "left",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "baseline",
                    gap: 6,
                    fontFamily: "inherit"
                  }}
                >
                  <span className="ai-mono" style={{ fontSize: 10, fontWeight: 600, color: "#f0d28a", flexShrink: 0 }}>
                    {d.glyphName ?? "Font"}
                  </span>
                  <span style={{ fontSize: 10, color: "#cccccc", lineHeight: 1.3 }}>
                    {d.message}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Uniform 26px Native Footer (Open UFO, Save UFO, Fix All) */}
      <footer className="ai-native-footer">
        {fixableGlyphs.length > 0 && (
          <button
            type="button"
            className="ai-flat-icon-btn"
            title={`Auto-Fix ${fixableGlyphs.length} glyph(s)`}
            aria-label="Fix All"
            onClick={() => fixGlyphIssues(fixableGlyphs)}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 13.5L10 6M10 6l1.5-1.5M8 3.2V1.8M12.8 8h1.4M11.8 4.2l1-1" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Open UFO / Designspace…"
          aria-label="Open UFO"
          onClick={() => ufoInputRef.current?.click()}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 4 H6.2 L7.6 5.5 H14 V13 H2 Z" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Save UFO / Designspace"
          aria-label="Save UFO"
          onClick={handleExportUfoDesignspace}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 2.5 H11.5 L13.5 4.5 V13.5 H2.5 Z" />
            <rect x="5" y="2.5" width="5" height="3.5" />
            <rect x="4.5" y="9" width="7" height="4.5" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
