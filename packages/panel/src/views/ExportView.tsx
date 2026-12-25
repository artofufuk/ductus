import React, { useMemo, useRef, useState } from "react";
import {
  compileOTF,
  compileTTF,
  compileVariableTTF,
  encodeWoff2
} from "@ductus/compiler";
import {
  addExtremes,
  correctDirection,
  generateFeatures,
  parseUfo,
  roundContours,
  serializeUfoSources
} from "@ductus/font-engine";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { updateActiveGlyphLayer, useStudio } from "../state/project-store";

type ExportFormat = "ttf" | "otf" | "woff2" | "variable" | "bundle";
type OutputMode = "file" | "folder" | "ufo";

interface NodeBridge {
  fs: {
    mkdirSync: (p: string, opts?: { recursive?: boolean }) => void;
    writeFileSync: (p: string, data: Uint8Array | string) => void;
  };
  path: {
    join: (...parts: string[]) => string;
    dirname: (p: string) => string;
  };
  os: {
    homedir: () => string;
  };
  zlib?: {
    brotliCompressSync?: (buf: Uint8Array) => Uint8Array;
  };
  cp?: {
    exec: (cmd: string) => void;
  };
}

function getNodeBridge(): NodeBridge | null {
  try {
    const req = (window as unknown as { require?: (id: string) => unknown }).require;
    if (!req) return null;
    return {
      fs: req("fs") as NodeBridge["fs"],
      path: req("path") as NodeBridge["path"],
      os: req("os") as NodeBridge["os"],
      zlib: req("zlib") as NodeBridge["zlib"],
      cp: req("child_process") as NodeBridge["cp"]
    };
  } catch {
    return null;
  }
}

function pickFolderNative(defaultDir: string): string | null {
  try {
    const cepFs = (
      window as unknown as {
        cep?: {
          fs?: {
            showOpenDialogEx?: (
              allowMultiple: boolean,
              chooseDirectory: boolean,
              title: string,
              initialPath: string,
              fileTypes: string[] | null
            ) => { err: number; data: string[] };
          };
        };
      }
    ).cep?.fs;
    if (cepFs?.showOpenDialogEx) {
      const res = cepFs.showOpenDialogEx(false, true, "Select Export Folder", defaultDir, null);
      if (res && res.err === 0 && res.data && res.data.length > 0) {
        return res.data[0];
      }
    }
  } catch {
    // Fallback
  }
  return null;
}

interface ExportViewProps {
  mcpConnected: boolean;
  onSelectGlyph: (name: string) => void;
}

export function ExportView({ onSelectGlyph: _onSelectGlyph }: ExportViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;

  const node = useMemo(() => getNodeBridge(), []);
  const defaultBaseDir = useMemo(() => {
    if (node) return node.path.join(node.os.homedir(), "Desktop");
    return "~/Desktop";
  }, [node]);

  const [format, setFormat] = useState<ExportFormat>("ttf");
  const [outputMode, setOutputMode] = useState<OutputMode>("folder");
  const [destDir, setDestDir] = useState<string>(defaultBaseDir);
  const [includeMetadata, setIncludeMetadata] = useState<boolean>(true);
  const [includeKerning, setIncludeKerning] = useState<boolean>(true);
  const [includeMarks, setIncludeMarks] = useState<boolean>(true);
  const [includeFea, setIncludeFea] = useState<boolean>(true);
  const [includeSpecimen, setIncludeSpecimen] = useState<boolean>(true);
  const [autoFixOnExport, setAutoFixOnExport] = useState<boolean>(true);
  const [lastOutputPath, setLastOutputPath] = useState<string | null>(null);
  const [compileSummary, setCompileSummary] = useState<string | null>(null);

  const ufoInputRef = useRef<HTMLInputElement | null>(null);

  const hasMultipleMasters = project.masters.length > 1 && project.axes.length > 0;

  const formatOptions: MenuOption[] = useMemo(
    () => [
      { value: "ttf", label: "TrueType (.ttf)" },
      { value: "otf", label: "OpenType CFF (.otf)" },
      { value: "woff2", label: "Web Font (.woff2)" },
      { value: "variable", label: "Variable (.ttf)" },
      { value: "bundle", label: "All Formats (TTF+OTF+WOFF2)" }
    ],
    []
  );

  const outputOptions: MenuOption[] = useMemo(
    () => [
      { value: "folder", label: "Release Folder" },
      { value: "file", label: "Single File" },
      { value: "ufo", label: "UFO + Designspace" }
    ],
    []
  );

  const safeFamily = project.familyName.replace(/\s+/g, "") || "UntitledFont";
  const versionStr = `${project.versionMajor ?? 1}.${project.versionMinor ?? 0}`;
  const folderName = `${safeFamily}-v${versionStr}`;
  const outputFilename =
    outputMode === "ufo"
      ? `${safeFamily}.designspace`
      : format === "bundle"
        ? `${folderName}/`
        : format === "variable"
          ? `${safeFamily}-VF.ttf`
          : `${project.postscriptName}.${format}`;

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const prepareProjectForCompile = () => {
    if (!autoFixOnExport) return project;
    let next = project;
    for (const g of Object.values(project.glyphs)) {
      if (g.name === ".notdef" || g.name === "space") continue;
      if (g.contours.length === 0) continue;
      next = updateActiveGlyphLayer(next, g.name, (layer) => ({
        ...layer,
        advanceWidth: Math.max(0, Math.round(layer.advanceWidth)),
        contours: roundContours(addExtremes(correctDirection(layer.contours)))
      }));
    }
    return next;
  };

  const buildMetadataJson = (p: typeof project) =>
    JSON.stringify(
      {
        familyName: p.familyName,
        styleName: p.styleName,
        postscriptName: p.postscriptName,
        version: `${p.versionMajor ?? 1}.${p.versionMinor ?? 0}`,
        vendorID: p.vendorID,
        designer: p.designer,
        designerURL: p.designerURL,
        manufacturer: p.manufacturer,
        manufacturerURL: p.manufacturerURL,
        license: p.license,
        licenseURL: p.licenseURL,
        trademark: p.trademark,
        copyright: p.copyright,
        description: p.description ?? "",
        sampleText: p.sampleText ?? "",
        note: p.note ?? "",
        origin: p.aiAssisted
          ? `AI-Assisted (${p.aiTool || "Ductus MCP"}, ${p.aiTimestamp || "verified"})`
          : "Human-Crafted in Ductus",
        metrics: p.metrics,
        glyphCount: Object.keys(p.glyphs).length,
        kerningPairCount: p.kerning.length,
        exportedAt: new Date().toISOString()
      },
      null,
      2
    );

  const buildSpecimenHtml = (p: typeof project, primaryFontFile: string) => {
    const sample =
      p.sampleText && p.sampleText.trim().length > 0
        ? p.sampleText
        : "ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789";
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${p.familyName} ${p.styleName} — Specimen</title>
<style>
  @font-face { font-family: "${p.familyName}"; src: url("./fonts/${primaryFontFile}"); }
  body { font-family: "${p.familyName}", sans-serif; background: #1c1c1c; color: #f0f0f0; padding: 48px; margin: 0; }
  h1 { font-size: 56px; font-weight: 400; margin: 0 0 12px; }
  .meta { font-family: ui-monospace, monospace; font-size: 12px; color: #9a9a9a; margin-bottom: 36px; }
  .line { margin: 14px 0; line-height: 1.25; }
</style>
</head>
<body>
  <h1>${p.familyName} ${p.styleName}</h1>
  <div class="meta">v${p.versionMajor ?? 1}.${p.versionMinor ?? 0} · ${p.designer || "Ductus"} · ${Object.keys(p.glyphs).length} glyphs · ${p.kerning.length} kerning pairs</div>
  <div class="line" style="font-size: 72px">${sample}</div>
  <div class="line" style="font-size: 42px">${sample}</div>
  <div class="line" style="font-size: 24px">${sample}</div>
  <div class="line" style="font-size: 16px">${sample}</div>
</body>
</html>`;
  };

  const compileArtifacts = (p: typeof project) => {
    const out: Array<{ name: string; bytes: Uint8Array; mime: string; glyphCount: number }> = [];
    const brotli = node?.zlib?.brotliCompressSync
      ? (data: Uint8Array) => new Uint8Array(node.zlib!.brotliCompressSync!(data))
      : null;

    const addTtf = () => {
      const { bytes, report } = compileTTF(p, {
        format: "ttf",
        quadraticTolerance: 1,
        includeKerning,
        includeMarks
      });
      out.push({
        name: `${p.postscriptName}.ttf`,
        bytes: new Uint8Array(bytes),
        mime: "font/ttf",
        glyphCount: report.glyphCount
      });
      return { bytes, glyphCount: report.glyphCount };
    };

    const addOtf = () => {
      const { bytes, report } = compileOTF(p, {
        includeKerning,
        includeMarks
      });
      out.push({
        name: `${p.postscriptName}.otf`,
        bytes: new Uint8Array(bytes),
        mime: "font/otf",
        glyphCount: report.glyphCount
      });
    };

    if (format === "ttf") {
      addTtf();
    } else if (format === "otf") {
      addOtf();
    } else if (format === "woff2") {
      if (!brotli) throw new Error("WOFF2 requires Illustrator CEP runtime.");
      const { bytes, report } = compileTTF(p, {
        format: "ttf",
        quadraticTolerance: 1,
        includeKerning,
        includeMarks
      });
      out.push({
        name: `${p.postscriptName}.woff2`,
        bytes: new Uint8Array(encodeWoff2(bytes, brotli)),
        mime: "font/woff2",
        glyphCount: report.glyphCount
      });
    } else if (format === "variable") {
      if (!hasMultipleMasters) throw new Error("Add at least 2 masters & 1 axis first.");
      const { bytes, report } = compileVariableTTF(p, {
        quadraticTolerance: 1,
        includeKerning,
        includeMarks
      });
      out.push({
        name: `${safeFamily}-VF.ttf`,
        bytes: new Uint8Array(bytes),
        mime: "font/ttf",
        glyphCount: report.glyphCount
      });
    } else {
      const { bytes, glyphCount } = addTtf();
      addOtf();
      if (brotli) {
        out.push({
          name: `${p.postscriptName}.woff2`,
          bytes: new Uint8Array(encodeWoff2(bytes, brotli)),
          mime: "font/woff2",
          glyphCount
        });
      }
    }
    return out;
  };

  const handleExport = () => {
    try {
      const prepared = prepareProjectForCompile();

      if (outputMode === "ufo") {
        const files = serializeUfoSources(prepared);
        if (node) {
          const outRoot = node.path.join(destDir, `${folderName}-UFO`);
          for (const [relPath, content] of files.entries()) {
            const fullPath = node.path.join(outRoot, relPath);
            node.fs.mkdirSync(node.path.dirname(fullPath), { recursive: true });
            node.fs.writeFileSync(fullPath, content);
          }
          if (includeMetadata) {
            node.fs.writeFileSync(
              node.path.join(outRoot, "metadata.json"),
              buildMetadataJson(prepared)
            );
          }
          setLastOutputPath(outRoot);
          setCompileSummary(`Saved UFO folder (${files.size} files)`);
        } else {
          const dsEntry = Array.from(files.entries()).find(([k]) => k.endsWith(".designspace"));
          if (dsEntry) {
            triggerDownload(new Blob([dsEntry[1]], { type: "application/xml" }), dsEntry[0]);
          }
          setCompileSummary(`Exported UFO (${files.size} files)`);
        }
        return;
      }

      const artifacts = compileArtifacts(prepared);

      if (outputMode === "folder" && node) {
        const outRoot = node.path.join(destDir, folderName);
        const fontsDir = node.path.join(outRoot, "fonts");
        node.fs.mkdirSync(fontsDir, { recursive: true });

        for (const art of artifacts) {
          node.fs.writeFileSync(node.path.join(fontsDir, art.name), art.bytes);
        }
        let extraCount = 0;
        if (includeMetadata) {
          node.fs.writeFileSync(
            node.path.join(outRoot, "metadata.json"),
            buildMetadataJson(prepared)
          );
          extraCount++;
        }
        if (includeFea) {
          const fea =
            prepared.rawFeaHeader && prepared.rawFeaHeader.trim().length > 0
              ? prepared.rawFeaHeader
              : generateFeatures(prepared);
          node.fs.writeFileSync(node.path.join(outRoot, "features.fea"), fea);
          extraCount++;
        }
        if (includeSpecimen && artifacts.length > 0) {
          node.fs.writeFileSync(
            node.path.join(outRoot, "specimen.html"),
            buildSpecimenHtml(prepared, artifacts[0].name)
          );
          extraCount++;
        }
        if (prepared.license) {
          node.fs.writeFileSync(
            node.path.join(outRoot, "LICENSE.txt"),
            `${prepared.license}\n${prepared.licenseURL || ""}\n${prepared.copyright || ""}\n`
          );
          extraCount++;
        }
        setLastOutputPath(outRoot);
        setCompileSummary(
          `Saved ${folderName}/ (${artifacts.length} font + ${extraCount} files)`
        );
        return;
      }

      // Single file (or non-Node fallback)
      for (const art of artifacts) {
        const copy = new Uint8Array(art.bytes.byteLength);
        copy.set(art.bytes);
        triggerDownload(new Blob([copy], { type: art.mime }), art.name);
      }
      if (includeMetadata && outputMode === "folder") {
        triggerDownload(
          new Blob([buildMetadataJson(prepared)], { type: "application/json" }),
          `${safeFamily}-metadata.json`
        );
      }
      setCompileSummary(
        `Exported ${artifacts.map((a) => a.name).join(", ")} (${artifacts[0]?.glyphCount ?? 0}g)`
      );
    } catch (err) {
      setCompileSummary(err instanceof Error ? err.message : String(err));
    }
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

  const handleRevealInFinder = () => {
    const target = lastOutputPath || destDir;
    if (node?.cp && target) {
      node.cp.exec(`open ${JSON.stringify(target)}`);
    }
  };

  const optionRows = [
    { key: "include.metadata", on: includeMetadata, toggle: () => setIncludeMetadata((v) => !v) },
    { key: "include.kerning", on: includeKerning, toggle: () => setIncludeKerning((v) => !v) },
    { key: "include.marks", on: includeMarks, toggle: () => setIncludeMarks((v) => !v) },
    { key: "include.fea", on: includeFea, toggle: () => setIncludeFea((v) => !v) },
    { key: "include.specimen", on: includeSpecimen, toggle: () => setIncludeSpecimen((v) => !v) },
    { key: "preflight.autofix", on: autoFixOnExport, toggle: () => setAutoFixOnExport((v) => !v) }
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0 }}>
      <input
        ref={ufoInputRef}
        type="file"
        style={{ display: "none" }}
        webkitdirectory=""
        multiple
        onChange={handleOpenUfoDirectory}
      />

      {/* Top Native Adobe Illustrator Form Block */}
      <div
        className="ai-char-panel"
        style={{
          flexShrink: 0,
          borderBottom: "1px solid var(--ai-border)",
          paddingBottom: 9
        }}
      >
        <div className="ai-form-row">
          <span className="ai-form-label">Output</span>
          <MenuSelect
            className="ai-menu-select--char"
            width="100%"
            value={outputMode}
            options={outputOptions}
            onChange={(v) => setOutputMode(v as OutputMode)}
          />
        </div>

        {outputMode !== "ufo" && (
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
        )}

        <div className="ai-form-row">
          <span className="ai-form-label">Target</span>
          <div
            className="ai-form-input ai-mono"
            style={{
              display: "flex",
              alignItems: "center",
              color: "#d4d4d4",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap"
            }}
            title={outputFilename}
          >
            {outputFilename}
          </div>
        </div>

        {outputMode !== "file" && (
          <div className="ai-form-row">
            <span className="ai-form-label">Folder</span>
            <div style={{ display: "flex", gap: 4, minWidth: 0 }}>
              <input
                className="ai-form-input ai-mono"
                style={{ flex: 1, minWidth: 0, fontSize: 10.5, color: "#c4c4c4" }}
                value={destDir}
                onChange={(e) => setDestDir(e.target.value)}
                title={destDir}
              />
              <button
                type="button"
                className="ai-kern-chip"
                style={{
                  width: 24,
                  height: 22,
                  padding: 0,
                  cursor: "pointer",
                  flexShrink: 0
                }}
                title="Choose Destination Folder…"
                onClick={() => {
                  const picked = pickFolderNative(destDir);
                  if (picked) setDestDir(picked);
                }}
              >
                …
              </button>
            </div>
          </div>
        )}

        {/* Native Monochrome Spectrum Export Action (No Blue Button) */}
        <div className="ai-form-row" style={{ marginTop: 2 }}>
          <span className="ai-form-label" />
          <button
            type="button"
            className="ai-kern-chip"
            style={{
              width: "100%",
              height: 22,
              background: "#4e4e4e",
              borderColor: "#6e6e6e",
              color: "#f2f2f2",
              fontWeight: 600,
              cursor: "pointer"
            }}
            onClick={handleExport}
          >
            {outputMode === "folder"
              ? "Export Release Folder"
              : outputMode === "ufo"
                ? "Export UFO Package"
                : "Export Font File"}
          </button>
        </div>

        {compileSummary && (
          <div
            className="ai-mono"
            style={{
              fontSize: 10,
              color: "#b8b8b8",
              lineHeight: 1.35,
              paddingTop: 2,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap"
            }}
            title={compileSummary}
          >
            {compileSummary}
          </div>
        )}
      </div>

      {/* IDE / Terminal Packaging & Compiler Switches */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div
          className="ai-term-box ai-term-box--right-gutter ai-mono"
          style={{ ["--rg-w" as string]: "42px" }}
        >
          {optionRows.map((opt, idx) => (
            <div
              key={opt.key}
              className={`ai-term-row ${opt.on ? "is-selected" : ""}`}
              style={{ gridTemplateColumns: "25px minmax(0, 1fr) 43px", paddingRight: 0 }}
              onClick={opt.toggle}
              title={`Toggle ${opt.key}`}
            >
              <span className="ai-term-ln">{idx + 1}</span>
              <span
                className="ai-term-label"
                style={{ color: opt.on ? "#ffffff" : "#969696" }}
              >
                {opt.key}
              </span>
              <span
                className="ai-term-rg"
                style={{
                  fontSize: 9.5,
                  fontWeight: opt.on ? 600 : 400,
                  color: opt.on ? "#ffffff" : "#707070"
                }}
              >
                {opt.on ? "ON" : "OFF"}
              </span>
            </div>
          ))}
          {Array.from({ length: 14 }, (_, i) => (
            <div
              key={`exp-empty-${i}`}
              className="ai-term-row"
              style={{
                gridTemplateColumns: "25px minmax(0, 1fr) 43px",
                paddingRight: 0,
                cursor: "default",
                pointerEvents: "none"
              }}
            >
              <span className="ai-term-ln">{optionRows.length + i + 1}</span>
              <span className="ai-term-label" />
              <span className="ai-term-rg" />
            </div>
          ))}
        </div>
      </div>

      {/* Uniform 26px Native Footer (Export Now, Open UFO, Reveal in Finder) */}
      <footer className="ai-native-footer">
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Open UFO / Designspace Folder…"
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
          title="Reveal Export Folder in Finder"
          aria-label="Reveal in Finder"
          disabled={!node}
          onClick={handleRevealInFinder}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9.5 2.5 H13.5 V6.5" />
            <line x1="13.5" y1="2.5" x2="7.5" y2="8.5" />
            <path d="M12.5 9 V13 H3 V3.5 H7" />
          </svg>
        </button>
        <button
          type="button"
          className="ai-flat-icon-btn"
          title="Run Export Now"
          aria-label="Run Export"
          onClick={handleExport}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2.6 V10.2 M5.2 7.5 L8 10.3 L10.8 7.5" />
            <path d="M2.6 11.2 V13.4 H13.4 V11.2" />
          </svg>
        </button>
      </footer>
    </div>
  );
}
