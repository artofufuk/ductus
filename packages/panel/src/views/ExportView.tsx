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
  hasFeature,
  isColorFont,
  roundContours,
  serializeGlyphs,
  serializeUfoSources
} from "@ductus/font-engine";
import { auditOnce } from "../lib/outlines";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { askUser, reasonOf, showAlert } from "../lib/alert";
import { nodeModule } from "../lib/node";
import { askWhereToSave, nodeSystem } from "../lib/system";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { updateActiveGlyphLayer, useStudio } from "../state/project-store";

type ExportFormat = "ttf" | "otf" | "woff2" | "variable" | "variable-woff2" | "bundle" | "glyphs" | "ufo";

const LAST_DIRECTORY_KEY = "ductus.export.directory";

const EXTENSIONS: Record<ExportFormat, string | null> = {
  ttf: "ttf",
  otf: "otf",
  woff2: "woff2",
  variable: "ttf",
  "variable-woff2": "woff2",
  bundle: null,
  glyphs: "glyphs",
  ufo: null
};
const isVariableFormat = (format: ExportFormat) => format === "variable" || format === "variable-woff2";
/** Formats for other font editors, which have everything whatever the options say. */
const isSource = (format: ExportFormat) => format === "ufo" || format === "glyphs";

const MAX_NOTES = 6;

/** Errors of the system and of the compiler in words that say what to do. */
function exportProblem(error: unknown): string {
  const { code } = error as { code?: string };
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "You do not have permission to save there. Choose another folder.";
  if (code === "ENOSPC") return "The disk is full. Free some space or choose another disk.";
  if (code === "ENOENT") return "The folder is gone. Choose another one.";
  const reason = reasonOf(error);
  if (reason.startsWith("Masters are not compatible")) return `The masters do not fit together, so no variable font can be made from them. Letters need the same contours and points in every master.\n\n${reason.split("\n").slice(1, 5).join("\n")}`;
  return reason;
}

interface ExportViewProps {
  mcpConnected?: boolean;
  onSelectGlyph?: (name: string) => void;
  standalone?: boolean;
}

export function ExportView({ standalone = false }: ExportViewProps) {
  const { state } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const node = useMemo(() => {
    const system = nodeSystem();
    return system && { ...system, cp: nodeModule<{ execFile: (file: string, args: string[]) => void }>("child_process") };
  }, []);
  const [format, setFormat] = useState<ExportFormat>("otf");
  const [includeKerningAndMarks, setIncludeKerningAndMarks] = useState(true);
  const isInColor = useMemo(() => isColorFont(project), [project]);
  const [includeColor, setIncludeColor] = useState(true);
  const [inFolder, setInFolder] = useState(false);
  const [showWhenDone, setShowWhenDone] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const hasMultipleMasters = project.masters.length > 1 && project.axes.length > 0;
  const glyphCount = useMemo(
    () => Object.keys(project.glyphs).filter((k) => k !== ".notdef" && k !== "space").length,
    [project.glyphs]
  );
  const problemCount = useMemo(
    () => auditOnce(project).filter((d) => d.severity === "error").length,
    [project]
  );

  const formatOptions: MenuOption[] = useMemo(
    () => [
      { value: "otf", label: "OpenType (.otf)" },
      { value: "ttf", label: "TrueType (.ttf)" },
      { value: "woff2", label: "Web Font (.woff2)" },
      ...(hasMultipleMasters
        ? [
            { value: "variable", label: "Variable TrueType (.ttf)", dividerBefore: true },
            { value: "variable-woff2", label: "Variable Web Font (.woff2)" }
          ]
        : []),
      { value: "bundle", label: "OpenType, TrueType and Web Font", dividerBefore: true },
      { value: "glyphs", label: "Glyphs, FontLab (.glyphs)", dividerBefore: true },
      { value: "ufo", label: "RoboFont, FontForge (.ufo)" }
    ],
    [hasMultipleMasters]
  );

  const versionStr = `${project.versionMajor ?? 1}.${project.versionMinor ?? 0}`;
  const defaultBase = project.postscriptName || "MyFont-Regular";
  const isFolder = format === "bundle" || format === "ufo" || (inFolder && format !== "glyphs");

  const closeDialog = () => {
    window.__adobe_cep__?.closeExtension?.();
  };

  useEffect(() => {
    if (!standalone) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDialog();
      if (e.key === "Enter") void exportRef.current();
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

  /** What the compiler left out, for the person who exports. */
  const notesRef = useRef<string[]>([]);

  const compileArtifacts = (p: typeof project, safeBase: string) => {
    const code = generateFeatures(p);
    const options = {
      quadraticTolerance: 1,
      features: code,
      includeColor: isInColor && includeColor,
      includeKerning: includeKerningAndMarks && hasFeature(p, "kern", code),
      includeMarks: includeKerningAndMarks && hasFeature(p, "mark", code)
    };
    const make = (compile: typeof compileOTF): Uint8Array => {
      const { bytes, report } = compile(p, options);
      for (const statement of report.unsupportedFeatures) notesRef.current.push(`Feature code that was left out: ${statement}`);
      for (const { table, message } of report.validation?.errors ?? []) throw new Error(`The font would be damaged (${table}: ${message})`);
      return bytes;
    };
    const wrap = (bytes: Uint8Array) => {
      const { zlib } = node ?? {};
      if (!zlib) throw new Error("Web fonts can be made in Illustrator only");
      return encodeWoff2(bytes, (data) => new Uint8Array(zlib.brotliCompressSync(data)));
    };
    const file = (extension: string, bytes: Uint8Array, name = safeBase) => ({ name: `${name}.${extension}`, bytes, mime: `font/${extension}` });
    switch (format) {
      case "otf":
        return [file("otf", make(compileOTF))];
      case "ttf":
        return [file("ttf", make(compileTTF))];
      case "woff2":
        return [file("woff2", wrap(make(compileTTF)))];
      case "variable":
        return [file("ttf", make(compileVariableTTF))];
      case "variable-woff2":
        return [file("woff2", wrap(make(compileVariableTTF)))];
      default: {
        const ttf = make(compileTTF);
        return [file("ttf", ttf), file("otf", make(compileOTF)), file("woff2", wrap(ttf))];
      }
    }
  };

  /** What a release has beside its fonts. */
  const writeCompanions = (p: typeof project, root: string, fonts: string[]) => {
    if (!node) return;
    const { fs, path } = node;
    fs.writeFileSync(path.join(root, "metadata.json"), buildMetadataJson(p));
    fs.writeFileSync(path.join(root, "features.fea"), generateFeatures(p));
    if (fonts.length > 0) fs.writeFileSync(path.join(root, "specimen.html"), buildSpecimenHtml(p, fonts[0]));
    if (p.license) {
      fs.writeFileSync(path.join(root, "LICENSE.txt"), `${p.license}\n${p.licenseURL || ""}\n${p.copyright || ""}\n`);
    }
  };

  /** Shows a file or folder that was written, in Finder or the Explorer. */
  const reveal = (target: string) => {
    if (!showWhenDone || !node?.cp) return;
    if (node.os.platform() === "darwin") node.cp.execFile("open", ["-R", target]);
    else node.cp.execFile("explorer.exe", [`/select,${target}`]);
  };

  const exportTo = (target: string) => {
    if (!node) return;
    const { fs, path } = node;
    const prepared = prepareProjectForCompile();
    if (!isFolder) {
      const extension = path.extname(target);
      const file = extension ? target : `${target}.${EXTENSIONS[format]}`;
      fs.writeFileSync(file, format === "glyphs" ? serializeGlyphs(prepared) : compileArtifacts(prepared, path.basename(target, extension))[0].bytes);
      reveal(file);
      return path.basename(file);
    }
    fs.mkdirSync(target, { recursive: true });
    if (format === "ufo") {
      for (const [name, content] of serializeUfoSources(prepared)) {
        const file = path.join(target, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
    } else {
      const fonts = compileArtifacts(prepared, defaultBase);
      const fontsDirectory = path.join(target, "fonts");
      fs.mkdirSync(fontsDirectory, { recursive: true });
      for (const font of fonts) fs.writeFileSync(path.join(fontsDirectory, font.name), font.bytes);
      writeCompanions(prepared, target, fonts.map(({ name }) => name));
    }
    reveal(target);
    return path.basename(target);
  };

  const handleExport = async () => {
    setStatusMsg(null);
    notesRef.current = [];
    try {
      if (problemCount > 0) {
        const count = `${problemCount} ${problemCount === 1 ? "Error" : "Errors"}`;
        if (!(await askUser(`The Font Has ${count}`, "Letters with errors may look wrong or be missing in other programs. The Problems list of the panel shows which ones. Do you want to export anyway?"))) return;
      }
      if (!node) {
        // In a browser there is no save dialog: the files are downloaded
        const prepared = prepareProjectForCompile();
        if (isSource(format)) throw new Error("Sources can be exported in Illustrator only");
        for (const font of compileArtifacts(prepared, defaultBase)) {
          triggerDownload(new Blob([new Uint8Array(font.bytes)], { type: font.mime }), font.name);
        }
        return;
      }
      const directory = window.localStorage.getItem(LAST_DIRECTORY_KEY) || node.path.join(node.os.homedir(), "Desktop");
      const extension = isFolder ? null : EXTENSIONS[format];
      const name = isFolder ? `${defaultBase}-${versionStr}` : isVariableFormat(format) ? `${defaultBase.replace(/-[^-]*$/, "")}-VF.${extension}` : `${defaultBase}.${extension}`;
      const target = askWhereToSave(directory, name, extension);
      if (!target) return;
      window.localStorage.setItem(LAST_DIRECTORY_KEY, node.path.dirname(target));
      const written = exportTo(target);
      setStatusMsg(`Exported ${written}`);
      if (isInColor && isSource(format)) notesRef.current.push("The colors of the letters: this format has the outlines only");
      const notes = [...new Set(notesRef.current)];
      if (notes.length > 0) {
        const more = notes.length > MAX_NOTES ? `\n…and ${notes.length - MAX_NOTES} more` : "";
        await showAlert(`"${written}" Was Exported Without Some Features`, `${notes.slice(0, MAX_NOTES).join("\n")}${more}`, false);
      }
      if (standalone) window.setTimeout(closeDialog, 400);
    } catch (err) {
      setStatusMsg("Not exported");
      await showAlert("The Font Could Not Be Exported", exportProblem(err));
    }
  };
  const exportRef = useRef(handleExport);
  exportRef.current = handleExport;

  return (
    <div className="ai-dialog">
      <div className="ai-dialog-body">
        <div className="ai-dialog-row">
          <span className="ai-dialog-label">Format:</span>
          <MenuSelect
            className="ai-menu-select--dialog"
            width={236}
            value={format}
            options={formatOptions}
            onChange={(v) => setFormat(v as ExportFormat)}
          />
        </div>

        <fieldset className="ai-dialog-group">
          <legend>Options</legend>
          <label className="ai-checkbox">
            <input
              type="checkbox"
              checked={includeKerningAndMarks || isSource(format)}
              disabled={isSource(format)}
              onChange={(e) => setIncludeKerningAndMarks(e.target.checked)}
            />
            Include Kerning and Marks
          </label>
          {isInColor && (
            <label className="ai-checkbox" title="Colors of the fills as layers (COLR). Programs without color fonts show the letters in one color.">
              <input
                type="checkbox"
                checked={includeColor && !isSource(format)}
                disabled={isSource(format)}
                onChange={(e) => setIncludeColor(e.target.checked)}
              />
              Include Fill Colors (Color Font)
            </label>
          )}
          <label className="ai-checkbox">
            <input
              type="checkbox"
              checked={isFolder}
              disabled={format === "bundle" || isSource(format)}
              onChange={(e) => setInFolder(e.target.checked)}
            />
            Release Folder with Metadata, License and Specimen
          </label>
          <label className="ai-checkbox">
            <input type="checkbox" checked={showWhenDone} onChange={(e) => setShowWhenDone(e.target.checked)} />
            Show in Finder When Done
          </label>
        </fieldset>
      </div>

      <footer className="ai-dialog-footer">
        <span className="ai-dialog-status" title={statusMsg ?? undefined}>
          {statusMsg ??
            `${project.familyName} ${project.styleName} · ${glyphCount} glyphs${
              problemCount > 0 ? ` · ${problemCount} ${problemCount === 1 ? "error" : "errors"}` : ""
            }`}
        </span>
        {standalone && (
          <button type="button" className="ai-dialog-button" onClick={closeDialog}>
            Cancel
          </button>
        )}
        <button type="button" className="ai-dialog-button is-default" disabled={glyphCount === 0} onClick={() => void handleExport()}>
          Export…
        </button>
      </footer>
    </div>
  );
}
