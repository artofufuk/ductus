import React, { useEffect, useMemo, useRef, useState } from "react";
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
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { updateActiveGlyphLayer, useStudio } from "../state/project-store";

type ExportFormat = "ttf" | "otf" | "woff2" | "variable" | "bundle";
type OutputMode = "folder" | "file" | "ufo";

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
      const res = cepFs.showOpenDialogEx(false, true, "Export Font To…", defaultDir, null);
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
  mcpConnected?: boolean;
  onSelectGlyph?: (name: string) => void;
  standalone?: boolean;
}

export function ExportView({ standalone = false }: ExportViewProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const node = useMemo(() => getNodeBridge(), []);
  const defaultBaseDir = useMemo(() => {
    if (node) return node.path.join(node.os.homedir(), "Desktop");
    return "~/Desktop";
  }, [node]);

  const [format, setFormat] = useState<ExportFormat>("ttf");
  const [outputMode, setOutputMode] = useState<OutputMode>("folder");
  const [destDir, setDestDir] = useState<string>(defaultBaseDir);
  const [fileBase, setFileBase] = useState<string>(
    () => project.postscriptName || project.familyName.replace(/\s+/g, "") || "MyFont-Regular"
  );
  const [includeMetadata, setIncludeMetadata] = useState<boolean>(true);
  const [includeKerningAndMarks, setIncludeKerningAndMarks] = useState<boolean>(true);
  const [openAfterExport, setOpenAfterExport] = useState<boolean>(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const ufoInputRef = useRef<HTMLInputElement | null>(null);

  const hasMultipleMasters = project.masters.length > 1 && project.axes.length > 0;
  const glyphCount = useMemo(
    () => Object.keys(project.glyphs).filter((k) => k !== ".notdef" && k !== "space").length,
    [project.glyphs]
  );

  const formatOptions: MenuOption[] = useMemo(
    () => [
      { value: "ttf", label: "TrueType (.ttf)" },
      { value: "otf", label: "OpenType CFF (.otf)" },
      { value: "woff2", label: "Web Font (.woff2)" },
      { value: "variable", label: "Variable (.ttf)" },
      { value: "bundle", label: "All Formats (TTF + OTF + WOFF2)" }
    ],
    []
  );

  const outputOptions: MenuOption[] = useMemo(
    () => [
      { value: "folder", label: "Release Folder" },
      { value: "file", label: "Font File Only" },
      { value: "ufo", label: "UFO + Designspace" }
    ],
    []
  );

  const safeBase = fileBase.trim().replace(/[/\\:*?"<>|]/g, "") || "MyFont-Regular";
  const versionStr = `${project.versionMajor ?? 1}.${project.versionMinor ?? 0}`;
  const folderName = `${safeBase}-v${versionStr}`;

  const closeDialog = () => {
    window.__adobe_cep__?.closeExtension?.();
  };

  useEffect(() => {
    if (!standalone) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDialog();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [standalone]);

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const prepareProjectForCompile = () => {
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
        version: versionStr,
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
  <div class="meta">v${versionStr} · ${p.designer || "Ductus"} · ${Object.keys(p.glyphs).length} glyphs · ${p.kerning.length} kerning pairs</div>
  <div class="line" style="font-size: 72px">${sample}</div>
  <div class="line" style="font-size: 42px">${sample}</div>
  <div class="line" style="font-size: 24px">${sample}</div>
  <div class="line" style="font-size: 16px">${sample}</div>
</body>
</html>`;
  };

  const compileArtifacts = (p: typeof project) => {
    const out: Array<{ name: string; bytes: Uint8Array; mime: string }> = [];
    const brotli = node?.zlib?.brotliCompressSync
      ? (data: Uint8Array) => new Uint8Array(node.zlib!.brotliCompressSync!(data))
      : null;

    const addTtf = () => {
      const { bytes } = compileTTF(p, {
        format: "ttf",
        quadraticTolerance: 1,
        includeKerning: includeKerningAndMarks,
        includeMarks: includeKerningAndMarks
      });
      out.push({ name: `${safeBase}.ttf`, bytes: new Uint8Array(bytes), mime: "font/ttf" });
      return bytes;
    };

    const addOtf = () => {
      const { bytes } = compileOTF(p, {
        includeKerning: includeKerningAndMarks,
        includeMarks: includeKerningAndMarks
      });
      out.push({ name: `${safeBase}.otf`, bytes: new Uint8Array(bytes), mime: "font/otf" });
    };

    if (format === "ttf") {
      addTtf();
    } else if (format === "otf") {
      addOtf();
    } else if (format === "woff2") {
      if (!brotli) throw new Error("WOFF2 requires Illustrator CEP runtime.");
      const { bytes } = compileTTF(p, {
        format: "ttf",
        quadraticTolerance: 1,
        includeKerning: includeKerningAndMarks,
        includeMarks: includeKerningAndMarks
      });
      out.push({
        name: `${safeBase}.woff2`,
        bytes: new Uint8Array(encodeWoff2(bytes, brotli)),
        mime: "font/woff2"
      });
    } else if (format === "variable") {
      if (!hasMultipleMasters) throw new Error("Add at least 2 masters & 1 axis first.");
      const { bytes } = compileVariableTTF(p, {
        quadraticTolerance: 1,
        includeKerning: includeKerningAndMarks,
        includeMarks: includeKerningAndMarks
      });
      out.push({ name: `${safeBase}-VF.ttf`, bytes: new Uint8Array(bytes), mime: "font/ttf" });
    } else {
      const ttfBytes = addTtf();
      addOtf();
      if (brotli) {
        out.push({
          name: `${safeBase}.woff2`,
          bytes: new Uint8Array(encodeWoff2(ttfBytes, brotli)),
          mime: "font/woff2"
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
          if (openAfterExport && node.cp) {
            node.cp.exec(`open ${JSON.stringify(outRoot)}`);
          }
          setStatusMsg(`Saved ${folderName}-UFO/`);
          if (standalone) window.setTimeout(closeDialog, 500);
        } else {
          const dsEntry = Array.from(files.entries()).find(([k]) => k.endsWith(".designspace"));
          if (dsEntry) {
            triggerDownload(new Blob([dsEntry[1]], { type: "application/xml" }), dsEntry[0]);
          }
          setStatusMsg(`Exported UFO (${files.size} files)`);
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
        if (includeMetadata) {
          node.fs.writeFileSync(
            node.path.join(outRoot, "metadata.json"),
            buildMetadataJson(prepared)
          );
          const fea =
            prepared.rawFeaHeader && prepared.rawFeaHeader.trim().length > 0
              ? prepared.rawFeaHeader
              : generateFeatures(prepared);
          node.fs.writeFileSync(node.path.join(outRoot, "features.fea"), fea);
          if (artifacts.length > 0) {
            node.fs.writeFileSync(
              node.path.join(outRoot, "specimen.html"),
              buildSpecimenHtml(prepared, artifacts[0].name)
            );
          }
          if (prepared.license) {
            node.fs.writeFileSync(
              node.path.join(outRoot, "LICENSE.txt"),
              `${prepared.license}\n${prepared.licenseURL || ""}\n${prepared.copyright || ""}\n`
            );
          }
        }
        if (openAfterExport && node.cp) {
          node.cp.exec(`open ${JSON.stringify(outRoot)}`);
        }
        setStatusMsg(`Saved ${folderName}/`);
        if (standalone) window.setTimeout(closeDialog, 500);
        return;
      }

      // Single file mode: write directly to chosen folder in CEP, or browser download
      if (node) {
        node.fs.mkdirSync(destDir, { recursive: true });
        for (const art of artifacts) {
          node.fs.writeFileSync(node.path.join(destDir, art.name), art.bytes);
        }
        if (openAfterExport && node.cp) {
          node.cp.exec(`open ${JSON.stringify(destDir)}`);
        }
        setStatusMsg(`Saved ${artifacts.map((a) => a.name).join(", ")}`);
        if (standalone) window.setTimeout(closeDialog, 500);
      } else {
        for (const art of artifacts) {
          const copy = new Uint8Array(art.bytes.byteLength);
          copy.set(art.bytes);
          triggerDownload(new Blob([copy], { type: art.mime }), art.name);
        }
        setStatusMsg(`Exported ${artifacts.map((a) => a.name).join(", ")}`);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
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
      setStatusMsg(`Opened ${imported.familyName}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const rowStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "74px minmax(0, 1fr)",
    alignItems: "center",
    gap: 10
  };

  const labelStyle: React.CSSProperties = {
    fontSize: 11,
    color: "#c2c2c2",
    textAlign: "right",
    whiteSpace: "nowrap"
  };

  const togglePillStyle = (on: boolean): React.CSSProperties => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 22,
    padding: "0 9px",
    borderRadius: 2,
    border: `1px solid ${on ? "#787878" : "#555555"}`,
    background: on ? "#4a4a4a" : "#3a3a3a",
    color: on ? "#f2f2f2" : "#969696",
    fontSize: 11,
    fontFamily: "inherit",
    cursor: "pointer"
  });

  return (
    <div
      className="ai-shell"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: "#3f3f3f"
      }}
    >
      <input
        ref={ufoInputRef}
        type="file"
        style={{ display: "none" }}
        webkitdirectory=""
        multiple
        onChange={handleOpenUfoDirectory}
      />

      {/* Spacious Adobe Illustrator Native Export Dialog Form */}
      <div
        style={{
          flex: 1,
          padding: "16px 20px 12px 20px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          justifyContent: "center"
        }}
      >
        <div style={rowStyle}>
          <span style={labelStyle}>Export to:</span>
          <div style={{ display: "flex", gap: 6, minWidth: 0 }}>
            <input
              className="ai-form-input ai-mono"
              style={{ flex: 1, minWidth: 0, fontSize: 11, color: "#dcdcdc" }}
              value={destDir}
              onChange={(e) => setDestDir(e.target.value)}
              title={destDir}
            />
            <button
              type="button"
              className="ai-kern-chip"
              style={{
                height: 22,
                padding: "0 10px",
                cursor: "pointer",
                flexShrink: 0,
                background: "#4a4a4a",
                borderColor: "#686868",
                color: "#eaeaea"
              }}
              onClick={() => {
                const picked = pickFolderNative(destDir);
                if (picked) setDestDir(picked);
              }}
            >
              Choose…
            </button>
          </div>
        </div>

        <div style={rowStyle}>
          <span style={labelStyle}>File Name:</span>
          <input
            className="ai-form-input ai-mono"
            style={{ width: "100%", fontSize: 11 }}
            value={fileBase}
            onChange={(e) => setFileBase(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleExport();
            }}
          />
        </div>

        <div style={rowStyle}>
          <span style={labelStyle}>Format:</span>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <MenuSelect
              className="ai-menu-select--char"
              width="100%"
              value={format}
              options={formatOptions}
              onChange={(v) => setFormat(v as ExportFormat)}
            />
            <MenuSelect
              className="ai-menu-select--char"
              width="100%"
              value={outputMode}
              options={outputOptions}
              onChange={(v) => setOutputMode(v as OutputMode)}
            />
          </div>
        </div>

        <div style={rowStyle}>
          <span style={labelStyle}>Options:</span>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              style={togglePillStyle(includeMetadata)}
              onClick={() => setIncludeMetadata((v) => !v)}
            >
              Metadata
            </button>
            <button
              type="button"
              style={togglePillStyle(includeKerningAndMarks)}
              onClick={() => setIncludeKerningAndMarks((v) => !v)}
            >
              Kerning &amp; Marks
            </button>
            <button
              type="button"
              style={togglePillStyle(openAfterExport)}
              onClick={() => setOpenAfterExport((v) => !v)}
            >
              Open Folder
            </button>
          </div>
        </div>
      </div>

      {/* Adobe Illustrator Native Dialog Footer (Open UFO / Status | Cancel / Export) */}
      <footer
        style={{
          height: 44,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 20px",
          background: "#383838",
          borderTop: "1px solid #2b2b2b"
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="ai-kern-chip"
            style={{
              height: 22,
              padding: "0 9px",
              cursor: "pointer",
              background: "#454545",
              borderColor: "#636363",
              color: "#d4d4d4"
            }}
            onClick={() => ufoInputRef.current?.click()}
          >
            Open UFO…
          </button>
          <span
            className="ai-mono"
            style={{
              fontSize: 10,
              color: "#9a9a9a",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap"
            }}
          >
            {statusMsg ?? `${glyphCount} glyphs · ${project.kerning.length} pairs`}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          {standalone && (
            <button
              type="button"
              className="ai-kern-chip"
              style={{
                minWidth: 72,
                height: 24,
                padding: "0 12px",
                cursor: "pointer",
                background: "#424242",
                borderColor: "#636363",
                color: "#dcdcdc"
              }}
              onClick={closeDialog}
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            className="ai-kern-chip"
            style={{
              minWidth: 76,
              height: 24,
              padding: "0 14px",
              cursor: "pointer",
              background: "#545454",
              borderColor: "#787878",
              color: "#ffffff",
              fontWeight: 600
            }}
            onClick={handleExport}
          >
            Export
          </button>
        </div>
      </footer>
    </div>
  );
}
