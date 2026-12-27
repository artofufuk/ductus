import { buildWebTest } from "@ductus/font-engine/web-test";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  compileOTF,
  compileTTF,
  compileVariableOTF,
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
  serializeUfoSources,
  sortedStyles,
  masterProject,
  styleProject
} from "@ductus/font-engine";
import { drawnCharacters } from "@ductus/font-engine/languages";
import { useAudit } from "../lib/outlines";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { askUser, reasonOf, showAlert } from "../lib/alert";
import { nodeModule } from "../lib/node";
import { askWhereToSave, nodeSystem } from "../lib/system";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { useStudio } from "../state/project-store";

type ExportFormat = "ttf" | "otf" | "woff2" | "variable" | "variable-otf" | "variable-woff2" | "bundle" | "glyphs" | "ufo";

const LAST_DIRECTORY_KEY = "ductus.export.directory";
const AUTOHINT_KEY = "ductus.export.autohint";

const EXTENSIONS: Record<ExportFormat, string | null> = {
  ttf: "ttf",
  otf: "otf",
  woff2: "woff2",
  variable: "ttf",
  "variable-otf": "otf",
  "variable-woff2": "woff2",
  bundle: null,
  glyphs: "glyphs",
  ufo: null
};
const isVariableFormat = (format: ExportFormat) => format.startsWith("variable");
/** Formats for other font editors, which have everything whatever the options say. */
const isSource = (format: ExportFormat) => format === "ufo" || format === "glyphs";

const MAX_NOTES = 6;

const within = (...ranges: [number, number][]) => (code: number) => ranges.some(([from, to]) => code >= from && code <= to);
/** Sets to keep web fonts small, as they are usually split. */
const CHARACTER_SETS: readonly { id: string; label: string; has: (code: number) => boolean }[] = [
  { id: "basic", label: "Basic Latin", has: within([0x41, 0x5a], [0x61, 0x7a]) },
  { id: "turkish", label: "Turkish and Western Europe", has: (code) => within([0x41, 0x5a], [0x61, 0x7a], [0xc0, 0xff], [0x152, 0x153])(code) || [0x11e, 0x11f, 0x130, 0x131, 0x15e, 0x15f, 0x178].includes(code) },
  { id: "latin", label: "All Latin", has: within([0x41, 0x5a], [0x61, 0x7a], [0xaa, 0xaa], [0xba, 0xba], [0xc0, 0x24f], [0x300, 0x36f], [0x1e00, 0x1eff], [0xfb00, 0xfb06]) },
  { id: "greek", label: "Greek", has: within([0x370, 0x3ff], [0x1f00, 0x1fff]) },
  { id: "cyrillic", label: "Cyrillic", has: within([0x400, 0x52f], [0x1c80, 0x1c8f]) },
  { id: "arabic", label: "Arabic", has: within([0x600, 0x6ff], [0x750, 0x77f], [0x8a0, 0x8ff], [0xfb50, 0xfdff], [0xfe70, 0xfeff]) },
  { id: "hebrew", label: "Hebrew", has: within([0x590, 0x5ff], [0xfb1d, 0xfb4f]) }
];
const isShared = (code: number) => /[\p{Nd}\p{P}\p{S}\p{Z}]/u.test(String.fromCodePoint(code));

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
  /** A master, a style, or all styles as fonts of their own. */
  const [style, setStyle] = useState(() => {
    const shown = project.masters.find(({ id }) => id === project.activeMasterId);
    const own = sortedStyles(project.instances ?? []).findIndex(({ name }) => name === shown?.name);
    return own >= 0 ? `style:${own}` : `master:${project.activeMasterId}`;
  });
  const [includeKerningAndMarks, setIncludeKerningAndMarks] = useState(true);
  const isInColor = useMemo(() => isColorFont(project), [project]);
  const [includeColor, setIncludeColor] = useState(true);
  const [characters, setCharacters] = useState("all");
  const [ownCharacters, setOwnCharacters] = useState("");
  const [autohint, setAutohint] = useState(() => window.localStorage.getItem(AUTOHINT_KEY) !== "off");
  const [inFolder, setInFolder] = useState(false);
  const [showWhenDone, setShowWhenDone] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const hasMultipleMasters = project.masters.length > 1 && project.axes.length > 0;
  const glyphCount = useMemo(
    () => Object.keys(project.glyphs).filter((k) => k !== ".notdef" && k !== "space").length,
    [project.glyphs]
  );
  const findings = useAudit(project);
  const problemCount = useMemo(() => findings.filter((d) => d.severity === "error").length, [findings]);

  const formatOptions: MenuOption[] = useMemo(
    () => [
      { value: "otf", label: "OpenType (.otf)" },
      { value: "ttf", label: "TrueType (.ttf)" },
      { value: "woff2", label: "Web Font (.woff2)" },
      ...(hasMultipleMasters
        ? [
            { value: "variable", label: "Variable TrueType (.ttf)", dividerBefore: true },
            { value: "variable-otf", label: "Variable OpenType (.otf)" },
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

  const styles = useMemo(() => sortedStyles(project.instances ?? []), [project.instances]);
  const isSingle = !hasMultipleMasters || isVariableFormat(format) || isSource(format);
  const styleOptions: MenuOption[] = useMemo(
    () => [
      ...(styles.length > 1 ? [{ value: "all", label: `All ${styles.length} Styles` }] : []),
      ...styles.map(({ name }, i) => ({ value: `style:${i}`, label: name, dividerBefore: i === 0 })),
      // Masters that no style is named after
      ...sortedStyles(project.masters)
        .filter(({ name }) => !styles.some((own) => own.name === name))
        .map(({ id, name }, i) => ({ value: `master:${id}`, label: name, dividerBefore: i === 0 && styles.length > 0 }))
    ],
    [project.masters, styles]
  );
  const isAll = !isSingle && style === "all";

  const chosenName = isSingle
    ? project.postscriptName
    : isAll
      ? `${(project.postscriptName || "MyFont").replace(/-[^-]*$/, "")}-Styles`
      : (() => {
          const own = style.startsWith("style:") ? styles[Number(style.slice(6))] : undefined;
          return own ? styleProject({ ...project, glyphs: {} }, own).postscriptName : masterProject({ ...project, glyphs: {} }, style.slice(7)).postscriptName;
        })();
  const defaultBase = chosenName || "MyFont-Regular";
  const isFolder = format === "bundle" || format === "ufo" || isAll || (inFolder && format !== "glyphs");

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

  /** Letters ready for a static font. Masters of a variable font and of sources keep their points, or they would not fit together. */
  const prepared = (font: typeof project): typeof project => {
    const isStatic = !isVariableFormat(format) && !isSource(format);
    const ready = <Layer extends { advanceWidth: number; contours: typeof project.glyphs[string]["contours"] }>(layer: Layer): Layer => ({
      ...layer,
      advanceWidth: Math.max(0, Math.round(layer.advanceWidth)),
      contours: roundContours(isStatic || font.masters.length < 2 ? addExtremes(correctDirection(layer.contours)) : layer.contours)
    });
    const glyphs = Object.entries(font.glyphs).map(([name, glyph]) => {
      const layers = glyph.layers && Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, ready(layer)]));
      return [name, { ...ready(glyph), ...(layers && { layers }) }] as const;
    });
    return { ...font, glyphs: Object.fromEntries(glyphs) };
  };

  /** The fonts to make: one, or every style. */
  const fontsToExport = (): (typeof project)[] => {
    if (isSingle) return [prepared(project)];
    if (isAll) return styles.map((own) => prepared(styleProject(project, own)));
    const [kind, id] = [style.slice(0, style.indexOf(":")), style.slice(style.indexOf(":") + 1)];
    const own = kind === "style" ? styles[Number(id)] : undefined;
    return [prepared(own ? styleProject(project, own) : masterProject(project, id))];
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
        metrics: p.metrics,
        glyphCount: Object.keys(p.glyphs).length,
        kerningPairCount: p.kerning.length,
        exportedAt: new Date().toISOString()
      },
      null,
      2
    );

  const drawn = useMemo(() => drawnCharacters(project), [project]);
  // Sets that the font has some letters of, and more than those
  const characterSets = useMemo(() => CHARACTER_SETS.filter(({ has }) => [...drawn].some(has)), [drawn]);
  const characterOptions: MenuOption[] = useMemo(
    () => [
      { value: "all", label: "All" },
      ...characterSets.map(({ id, label }, i) => ({ value: id, label, dividerBefore: i === 0 })),
      { value: "own", label: "Only These…", dividerBefore: true }
    ],
    [characterSets]
  );
  /** The characters to keep, or undefined for all. */
  const subset = (): { codepoints: number[] } | undefined => {
    if (characters === "all" || isSource(format)) return undefined;
    if (characters === "own") return { codepoints: [...new Set([...ownCharacters].map((character) => character.codePointAt(0)!))] };
    const set = CHARACTER_SETS.find(({ id }) => id === characters);
    // Figures, punctuation and spaces belong to every script
    return set && { codepoints: [...drawn, 0x20, 0xa0].filter((code) => set.has(code) || isShared(code)) };
  };

  /** What the compiler left out, for the person who exports. */
  const notesRef = useRef<string[]>([]);

  const compileArtifacts = (p: typeof project, safeBase: string) => {
    const code = generateFeatures(p);
    const options = {
      quadraticTolerance: 1,
      features: code,
      autohint,
      subset: subset(),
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
      case "variable-otf":
        return [file("otf", make(compileVariableOTF))];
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
    // The smallest that a browser can read
    const shown = fonts.find((name) => name.endsWith(".woff2")) ?? fonts[0];
    if (shown) {
      const formats = { woff2: "woff2", ttf: "truetype", otf: "opentype" } as const;
      const page = buildWebTest(p, {
        source: `./fonts/${encodeURIComponent(shown)}`,
        format: formats[shown.split(".").pop() as keyof typeof formats],
        features: generateFeatures(p),
        isVariable: isVariableFormat(format)
      });
      fs.writeFileSync(path.join(root, "specimen.html"), page);
    }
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
    const fontsToWrite = fontsToExport();
    const [first] = fontsToWrite;
    if (!isFolder) {
      const extension = path.extname(target);
      const file = extension ? target : `${target}.${EXTENSIONS[format]}`;
      fs.writeFileSync(file, format === "glyphs" ? serializeGlyphs(first) : compileArtifacts(first, path.basename(target, extension))[0].bytes);
      reveal(file);
      return path.basename(file);
    }
    fs.mkdirSync(target, { recursive: true });
    if (format === "ufo") {
      for (const [name, content] of serializeUfoSources(first)) {
        const file = path.join(target, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
    } else {
      const fonts = fontsToWrite.flatMap((font) => compileArtifacts(font, isAll ? font.postscriptName : defaultBase));
      const fontsDirectory = path.join(target, "fonts");
      fs.mkdirSync(fontsDirectory, { recursive: true });
      for (const font of fonts) fs.writeFileSync(path.join(fontsDirectory, font.name), font.bytes);
      writeCompanions(first, target, fonts.map(({ name }) => name));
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
        if (isSource(format)) throw new Error("Sources can be exported in Illustrator only");
        for (const own of fontsToExport()) {
          for (const font of compileArtifacts(own, isAll ? own.postscriptName : defaultBase)) triggerDownload(new Blob([new Uint8Array(font.bytes)], { type: font.mime }), font.name);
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

        {!isSingle && (
          <div className="ai-dialog-row">
            <span className="ai-dialog-label">Style:</span>
            <MenuSelect className="ai-menu-select--dialog" width={236} value={styleOptions.some(({ value }) => value === style) ? style : styleOptions[0].value} options={styleOptions} onChange={setStyle} />
          </div>
        )}

        {!isSource(format) && (
          <div className="ai-dialog-row">
            <span className="ai-dialog-label">Set:</span>
            <MenuSelect className="ai-menu-select--dialog" width={236} value={characters} options={characterOptions} onChange={setCharacters} />
            {characters === "own" && <input className="ai-dialog-input" autoFocus placeholder="Letters to keep" aria-label="Characters to Keep" value={ownCharacters} onChange={(e) => setOwnCharacters(e.target.value)} />}
          </div>
        )}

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
          <label className="ai-checkbox" title="Sets heads, feet and bars of letters on whole pixels at small sizes. Zones and stems are in the Masters panel.">
            <input
              type="checkbox"
              checked={autohint && !isSource(format)}
              disabled={isSource(format)}
              onChange={(e) => {
                setAutohint(e.target.checked);
                window.localStorage.setItem(AUTOHINT_KEY, e.target.checked ? "on" : "off");
              }}
            />
            Autohint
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
              disabled={format === "bundle" || isAll || isSource(format)}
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
            `${project.familyName}${hasMultipleMasters ? "" : ` ${project.styleName}`} · ${glyphCount} glyphs${
              problemCount > 0 ? ` · ${problemCount} ${problemCount === 1 ? "error" : "errors"}` : ""
            }`}
        </span>
        {standalone && (
          <button type="button" className="ai-dialog-button" onClick={closeDialog}>
            Cancel
          </button>
        )}
        <button type="button" className="ai-dialog-button is-default" disabled={glyphCount === 0 || (characters === "own" && !isSource(format) && ownCharacters.trim() === "")} onClick={() => void handleExport()}>
          Export…
        </button>
      </footer>
    </div>
  );
}
