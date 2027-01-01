import { isColorFont, sortedStyles } from "@ductus/font-engine";
import { drawnCharacters } from "@ductus/font-engine/languages";
import type { FontInstance, FontProject } from "@ductus/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { askUser, showAlert } from "../lib/alert";
import { exportChecks } from "../lib/export-checks";
import { safeFileBase } from "../lib/file-names";
import { nodeModule } from "../lib/node";
import { useAudit } from "../lib/outlines";
import { tellPanels } from "../lib/panel-messages";
import { askWhereToSave, nodeSystem, type NodeSystem } from "../lib/system";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { useStableCallback } from "../lib/use-stable-callback";
import { useStudio } from "../state/project-store";
import { ChecksPage } from "./export/ChecksPage";
import { Checkbox } from "./export/Checkbox";
import { ALL_CHARACTERS, characterOptions, EXTENSIONS, formatOptions, isSource, isVariable, OWN_CHARACTERS, subsetOf, type ExportFormat } from "./export/formats";
import { MetadataPage } from "./export/MetadataPage";
import { ALL_STYLES, fontOf, fontsOfStyles, prepared } from "./export/make-fonts";
import { versionOf } from "./export/release-folder";
import { download, ExportCancelledError, exportProblem, saveFileInSlices, saveFolderInSlices, type Export } from "./export/save";

const LAST_DIRECTORY_KEY = "ductus.export.directory";
const AUTOHINT_KEY = "ductus.export.autohint";
const MAX_NOTES = 6;
const MENU_WIDTH = 236;

/** All styles, each of them, and the masters that no style is named after. */
function styleOptions({ masters }: FontProject, styles: readonly FontInstance[]): MenuOption[] {
  const unnamed = sortedStyles(masters).filter(({ name }) => !styles.some((own) => own.name === name));
  return [
    ...(styles.length > 1 ? [{ value: ALL_STYLES, label: `All ${styles.length} Styles` }] : []),
    ...styles.map(({ name }, i) => ({ value: `style:${i}`, label: name, dividerBefore: i === 0 })),
    ...unnamed.map(({ id, name }, i) => ({ value: `master:${id}`, label: name, dividerBefore: i === 0 && styles.length > 0 }))
  ];
}

/** The style that is named after the master in the panel, or that master. */
function shownStyle({ masters, activeMasterId }: FontProject, styles: readonly FontInstance[]): string {
  const shown = masters.find(({ id }) => id === activeMasterId);
  const own = styles.findIndex(({ name }) => name === shown?.name);
  return own >= 0 ? `style:${own}` : `master:${activeMasterId}`;
}

/** Shows a file or folder that was written, in Finder or the Explorer. */
function reveal({ os }: NodeSystem, target: string): void {
  const processes = nodeModule<{ execFile: (file: string, args: string[], options?: { windowsVerbatimArguments?: boolean }) => void }>("child_process");
  if (os.platform() === "darwin") processes?.execFile("open", ["-R", target]);
  else processes?.execFile("explorer.exe", [`/select,"${target}"`], { windowsVerbatimArguments: true });
}

const closeDialog = () => window.__adobe_cep__?.closeExtension?.();
const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

const PAGES = ["Format", "Metadata", "Checks"] as const;

/** `onShowGlyph` goes to a letter. A window of its own asks the main panel, and closes. */
export function ExportView({ standalone = false, onShowGlyph }: { standalone?: boolean; onShowGlyph?: (name: string) => void }) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const styles = useMemo(() => sortedStyles(project.instances ?? []), [project.instances]);
  const [format, setFormat] = useState<ExportFormat>("otf");
  const [wantedStyle, setStyle] = useState(() => shownStyle(project, styles));
  const [includeKerningAndMarks, setIncludeKerningAndMarks] = useState(true);
  const [includeColor, setIncludeColor] = useState(true);
  const [removeOverlaps, setRemoveOverlaps] = useState(true);
  const [autohint, setAutohint] = useState(() => window.localStorage.getItem(AUTOHINT_KEY) !== "off");
  const [characters, setCharacters] = useState(ALL_CHARACTERS);
  const [ownCharacters, setOwnCharacters] = useState("");
  const [wantsFolder, setWantsFolder] = useState(false);
  const [showsWhenDone, setShowsWhenDone] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [page, setPage] = useState<(typeof PAGES)[number]>("Format");
  const [isExporting, setIsExporting] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const platform = nodeSystem()?.os.platform() ?? null;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const hasVariations = project.masters.length > 1 && project.axes.length > 0;
  const isForEditors = isSource(format);
  /** There is nothing to choose: the font has one style, or its file has all of them. */
  const isSingle = !hasVariations || isVariable(format) || isForEditors;
  const formats = useMemo(() => formatOptions(hasVariations), [hasVariations]);
  const styleMenu = useMemo(() => styleOptions(project, styles), [project, styles]);
  // The one that was chosen may be gone
  const style = styleMenu.some(({ value }) => value === wantedStyle) ? wantedStyle : styleMenu[0].value;
  const isAll = !isSingle && style === ALL_STYLES;
  const isFolder = format === "bundle" || format === "ufo" || isAll || (wantsFolder && format !== "glyphs");

  const drawn = useMemo(() => drawnCharacters(project), [project]);
  const characterMenu = useMemo(() => characterOptions(drawn), [drawn]);
  const isInColor = useMemo(() => isColorFont(project), [project]);
  const glyphCount = useMemo(() => Object.keys(project.glyphs).filter((name) => name !== ".notdef" && name !== "space").length, [project.glyphs]);
  const findings = useAudit(project);
  const checks = useMemo(() => exportChecks(project, findings), [project, findings]);
  const errorCount = checks.filter(({ level }) => level === "critical").length;
  const canExport = glyphCount > 0 && (isForEditors || characters !== OWN_CHARACTERS || ownCharacters.trim() !== "");

  /** The name of the font, or of what all styles share, without that of a style. */
  const baseName = (snapshot: FontProject): string => {
    const own = isSingle || isAll ? snapshot.postscriptName : fontOf({ ...snapshot, glyphs: {} }, style, styles).postscriptName;
    return safeFileBase(isAll ? `${(own || "MyFont").replace(/-[^-]*$/, "")}-Styles` : own || "MyFont-Regular");
  };
  const wantedExport = (snapshot: FontProject, name: string): Export => {
    const fonts = isSingle ? [snapshot] : isAll ? fontsOfStyles(snapshot, styles) : [fontOf(snapshot, style, styles)];
    return {
      name,
      format,
      fonts: fonts.map((font) => prepared(font, format)),
      options: { autohint, includeKerningAndMarks, includeColor: isInColor && includeColor, removeOverlaps: !isVariable(format) && !isForEditors && removeOverlaps, subset: subsetOf(characters, ownCharacters, drawn) }
    };
  };

  /** What was left out of `target`, or null when nobody chose where to save. */
  const save = async (system: NodeSystem, snapshot: FontProject, controller: AbortController): Promise<{ target: string; notes: string[] } | null> => {
    const { path, os } = system;
    const name = baseName(snapshot);
    const extension = isFolder ? null : EXTENSIONS[format];
    const suggested = isFolder ? `${name}-${versionOf(snapshot)}` : isVariable(format) ? `${name.replace(/-[^-]*$/, "")}-VF.${extension}` : `${name}.${extension}`;
    const chosen = askWhereToSave(window.localStorage.getItem(LAST_DIRECTORY_KEY) || path.join(os.homedir(), "Desktop"), suggested, extension);
    if (!chosen) return null;
    window.localStorage.setItem(LAST_DIRECTORY_KEY, path.dirname(chosen));
    const target = isFolder || path.extname(chosen) ? chosen : `${chosen}.${extension}`;
    const control = {
      signal: controller.signal,
      onProgress: (fraction: number, label: string) => setStatus(`${Math.round(fraction * 100)}% · ${label}`),
    };
    const lazyWanted = () => wantedExport(snapshot, name);
    const notes = isFolder ? await saveFolderInSlices(system, target, lazyWanted, control) : await saveFileInSlices(system, target, lazyWanted, control);
    if (isInColor && isForEditors) notes.push("The colors of the letters: this format has the outlines only");
    return { target, notes: [...new Set(notes)] };
  };

  const exportFont = async (snapshot: FontProject, controller: AbortController) => {
    setStatus(null);
    if (errorCount > 0 && !(await askUser(`The Font Has ${counted(errorCount, "Critical Problem")}`, "Letters may look wrong or be missing in other programs. Checks shows which ones, and leads to them. Do you want to export anyway?"))) return;
    const system = nodeSystem();
    if (!system) {
      await download(() => wantedExport(snapshot, baseName(snapshot)), {
        signal: controller.signal,
        onProgress: (fraction, label) => setStatus(`${Math.round(fraction * 100)}% · ${label}`),
      });
      return;
    }
    const saved = await save(system, snapshot, controller);
    if (!saved) return;
    const { target, notes } = saved;
    const written = system.path.basename(target);
    if (showsWhenDone) reveal(system, target);
    setStatus(`Exported ${written}`);
    if (notes.length > 0) {
      const more = notes.length > MAX_NOTES ? `\n…and ${notes.length - MAX_NOTES} more` : "";
      await showAlert(`"${written}" Was Exported with Notes`, `${notes.slice(0, MAX_NOTES).join("\n")}${more}`, false);
    }
    if (standalone) window.setTimeout(closeDialog, 400);
  };
  const cancelExport = () => {
    if (abortRef.current) abortRef.current.abort();
    else if (standalone) closeDialog();
  };
  const startExport = useStableCallback(async () => {
    if (!canExport || abortRef.current) return;
    const snapshot = project;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsExporting(true);
    try {
      await exportFont(snapshot, controller);
    } catch (error) {
      if (error instanceof ExportCancelledError) setStatus("Export cancelled");
      else {
        setStatus("Not exported");
        await showAlert("The Font Could Not Be Exported", exportProblem(error));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsExporting(false);
    }
  });

  // As in every dialog: Return is the default button, unless another one has the focus
  useEffect(() => {
    if (!standalone) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const { key, target } = event;
      if (key === "Escape") closeDialog();
      // In a field of the metadata it ends the edit, and the next one exports
      const isInField = page === "Metadata" && (target as Element | null)?.localName === "input";
      if (key === "Enter" && !isInField && !(target as Element | null)?.closest?.("button")) void startExport();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [standalone, startExport, page]);

  const changeInfo = (fields: Partial<FontProject>) => {
    dispatch({ type: "PATCH_PROJECT", fields });
    // The panel that has the font stands still while this window is open, and hears of it then
    if (standalone) tellPanels({ type: "fontInfo", fields });
  };
  const showGlyph = (name: string) => {
    if (!standalone) return onShowGlyph?.(name);
    tellPanels({ type: "showGlyph", name });
    window.setTimeout(closeDialog, 100);
  };
  const styleName = isVariable(format) || isForEditors || isAll ? (hasVariations ? `All ${styles.length || project.masters.length}` : project.styleName) : (styleMenu.find(({ value }) => value === style)?.label ?? project.styleName);

  const about = [`${project.familyName}${hasVariations ? "" : ` ${project.styleName}`}`, `${glyphCount} glyphs`, ...(errorCount > 0 ? [`${errorCount} critical`] : [])].join(" · ");

  return (
    <div className="ai-dialog">
      <div className="ai-dialog-tabs" role="tablist">
        {PAGES.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={page === name} className={page === name ? "is-active" : ""} onClick={() => setPage(name)}>
            {name === "Checks" && checks.length > 0 ? `Checks (${checks.length})` : name}
          </button>
        ))}
      </div>
      <div className={`ai-dialog-body ${page === "Format" ? "" : "is-list"}`} role="tabpanel" aria-label={page}>
        {page === "Metadata" && <MetadataPage project={project} style={styleName} onChange={changeInfo} />}
        {page === "Checks" && <ChecksPage checks={checks} onShowGlyph={showGlyph} />}
        {page === "Format" && (
          <>
          <div className="ai-dialog-row">
            <span className="ai-dialog-label">Format:</span>
            <MenuSelect className="ai-menu-select--dialog" width={standalone ? MENU_WIDTH : 196} value={format} options={formats} onChange={(value) => setFormat(value as ExportFormat)} />
          </div>
          {!isSingle && (
            <div className="ai-dialog-row">
              <span className="ai-dialog-label">Style:</span>
              <MenuSelect className="ai-menu-select--dialog" width={standalone ? MENU_WIDTH : 196} value={style} options={styleMenu} onChange={setStyle} />
            </div>
          )}
          {!isForEditors && (
            <div className="ai-dialog-row">
              <span className="ai-dialog-label">Set:</span>
              <MenuSelect className="ai-menu-select--dialog" width={standalone ? MENU_WIDTH : 196} value={characters} options={characterMenu} onChange={setCharacters} />
              {characters === OWN_CHARACTERS && <input className="ai-dialog-input" autoFocus placeholder="Letters to keep" aria-label="Characters to Keep" value={ownCharacters} onChange={(e) => setOwnCharacters(e.target.value)} />}
            </div>
          )}

          <fieldset className="ai-dialog-group">
            <legend>Options</legend>
            <Checkbox label="Include Kerning and Marks" isChecked={includeKerningAndMarks || isForEditors} isDisabled={isForEditors} onChange={setIncludeKerningAndMarks} />
            <Checkbox
              label="Remove Overlaps"
              title={isVariable(format) ? "Disabled for variable fonts so masters remain compatible." : "Joins overlapping contours in static fonts without modifying the source drawing."}
              isChecked={removeOverlaps && !isForEditors && !isVariable(format)}
              isDisabled={isForEditors || isVariable(format)}
              onChange={setRemoveOverlaps}
            />
            <Checkbox
              label="Autohint"
              title="Sets heads, feet and bars of letters on whole pixels at small sizes. Zones and stems are in the Masters panel."
              isChecked={autohint && !isForEditors}
              isDisabled={isForEditors}
              onChange={(isOn) => {
                setAutohint(isOn);
                window.localStorage.setItem(AUTOHINT_KEY, isOn ? "on" : "off");
              }}
            />
            {isInColor && (
              <Checkbox
                label="Include Fill Colors (Color Font)"
                title="Colors of the fills as layers (COLR). Programs without color fonts show the letters in one color."
                isChecked={includeColor && !isForEditors}
                isDisabled={isForEditors}
                onChange={setIncludeColor}
              />
            )}
            <Checkbox label="Release Folder with Metadata, License and Specimen" isChecked={isFolder} isDisabled={format === "bundle" || isAll || isForEditors} onChange={setWantsFolder} />
            {platform && <Checkbox label={platform === "win32" ? "Show in Explorer When Done" : "Show in Finder When Done"} isChecked={showsWhenDone} onChange={setShowsWhenDone} />}
          </fieldset>
          </>
        )}
      </div>

      <footer className="ai-dialog-footer">
        <span className="ai-dialog-status" title={status ?? undefined}>
          {status ?? about}
        </span>
        {(standalone || isExporting) && (
          <button type="button" className="ai-dialog-button" onClick={cancelExport}>
            Cancel
          </button>
        )}
        <button type="button" className="ai-dialog-button is-default" disabled={!canExport || isExporting} onClick={() => void startExport()}>
          Export…
        </button>
      </footer>
    </div>
  );
}
