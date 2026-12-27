import { PanelBar } from "./components/PanelBar";
import type { HoverListener } from "./components/CodepointReadout";
import { TopBar } from "./components/TopBar";
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addExtremes,
  artboardMasterId,
  type BoundingBox,
  codepointForGlyphName,
  contoursBounds,
  correctDirection,
  defaultMasterId,
  glyphNameForCodepoint,
  hasOutline,
  masterLayer,
  mergeArtboards,
  onArtboard,
  outlineOf,
  removeMaster,
  roundContours,
  withoutDrawings
} from "@ductus/font-engine";
import {
  autoFitArtboardsInIllustrator,
  drawGlyphsInIllustrator,
  focusExistingGlyphArtboardInIllustrator,
  documentNameFromIllustrator,
  getDocumentSignatureFromIllustrator,
  insertLiveTypeSampleInIllustrator,
  isRunningInIllustrator,
  newDocumentInIllustrator,
  openExportExtension,
  openOrCreateGlyphArtboardInIllustrator,
  prepareDocumentInIllustrator,
  pullArtboardsFromIllustrator,
  readAutoFitSetting,
  reloadHost,
  removeMasterLayerInIllustrator,
  setAutoFitInIllustrator,
  showMasterInIllustrator,
  syncGuidesInIllustrator,
  TRUSTED_KEY,
  writeAutoFitSetting,
  readFontDataFromIllustrator,
  writeFontPartsToIllustrator,
  resizeCepPanel,
  writeFontDataToIllustrator
} from "./lib/cep";
import { defaultAdvanceForGlyph } from "./lib/glyph-metrics";
import { useIllustratorTheme } from "./lib/use-illustrator-theme";
import { useAudit, glyphOutline } from "./lib/outlines";
import { useStableCallback } from "./lib/use-stable-callback";
import { handOver } from "./lib/handover";
import { decodeFontData, encodeFontData, encodeProject, FontParts, isLargeFont, isSameFont } from "./lib/font-data";
import { askUser, reasonOf, showAlert } from "./lib/alert";
import { keepBackup, keepLargeBackup, readBackup } from "./lib/backup";
import { useOutlinesBehind } from "./lib/behind";
import { layerNameOf, layersFor, layersToRead, withLayerNames } from "./lib/master-layers";
import { filtersInUse, lettersToBeginWith, MOST_ARTBOARDS, SHEET_FILTERS } from "./lib/letters";
import { pickFont } from "./lib/open-font";
import { onPanelMenu, setPanelMenu, type MenuItem } from "./lib/panel-menu";
import { checkForUpdates } from "./lib/updates";
import type { FontProject, FontVerticalMetrics } from "@ductus/shared";
import { mergeReading } from "./lib/merge-reading";
import { isWritingBack, onCrowdedCanvas, writeChangesBack } from "./lib/write-back";
import { connectMcpBridge } from "./lib/bridge";
import { chooseKernMaster, tellKernMaster } from "./lib/kern-master";
import { onPanelMessage, tellPanels, type PanelMessage } from "./lib/panel-messages";
import { openPanel, watchOpenedPanels } from "./lib/panel-window";
import { useDrawers, type Side } from "./lib/use-drawers";
import { useStageSequence } from "./lib/use-stage-sequence";
import { UNICODE_BLOCKS } from "./data/unicode-blocks";
import {
  createBlankProject,
  activeDrawing,
  getActiveGlyphLayer,
  isDrawn,
  StudioProvider,
  updateActiveGlyphLayers,
  useStudio
} from "./state/project-store";
import { type MenuOption } from "./components/MenuSelect";
import { Icon } from "./components/Icons";
import { DrawerHeader } from "./components/DrawerHeader";
import { isPanelView, loadPanels, PanelContent, panelOf, type PanelActions } from "./panels";
import { GlyphsView, type GlyphSlot } from "./views/GlyphsView";

const ExportView = lazy(() => import("./views/ExportView").then((m) => ({ default: m.ExportView })));
const SpacingView = lazy(() => import("./views/SpacingView").then((m) => ({ default: m.SpacingView })));
const DetachedPanel = lazy(() => import("./views/DetachedPanel").then((m) => ({ default: m.DetachedPanel })));
const KerningStage = lazy(() => import("./components/KerningStage").then((m) => ({ default: m.KerningStage })));

/** The font compiler, loaded when the first live font is made. */
const loadLiveFont = () => import("./lib/live-font");



const SIDES = ["left", "right"] as const;

const BOTTOM_KERN_HEIGHT = 192;
const READING_PAUSE_MS = 150;
const SAVE_DELAY_MS = 900;
/** Illustrator may stand still for saving a large font for a twentieth of the time, but none waits longer than this. */
const SAVE_SHARE = 20;
const LONGEST_SAVE_DELAY_MS = 20_000;
/** Between two parts of long work, for the panel to answer a click. */
const REST_MS = 6;
/** Between two copies of the font outside of the document. */
const BACKUP_INTERVAL_MS = 15_000;
const LARGE_BACKUP_INTERVAL_MS = 60_000;
/** After the last change on the artboards. */
const LIVE_FONT_DELAY_MS = 700;
/** How long Illustrator may stand still to tell whether something was drawn. */
const LOOKING_MS = 60;
const LONGEST_LOOK_PAUSE_MS = 4000;
/** From here on it is asked whether to draw every glyph of a font that is opened. */
const MANY_GLYPHS = 300;
/** Measured in Illustrator 2027 on an M2. */
const GLYPHS_PER_MINUTE = 1100;
const DRAW_BATCH = 12;
/** A batch has no more points than this, unless a single letter does. */
const DRAW_BATCH_NODES = 1200;
const rest = () => new Promise<void>((resolve) => window.setTimeout(resolve, REST_MS));
/** Adobe takes a moment to notice a new font file. */
const FONT_WAIT_MS = 900;
const FONT_TRIES = 4;

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const [blockId, setBlockId] = useState<string>("entire");
  const drawers = useDrawers((view) => (view === "unicode" ? "left" : "right"));
  const [exportOpen, setExportOpen] = useState(false);
  const [bottomKernOpen, setBottomKernOpen] = useState<boolean>(false);
  const stage = useStageSequence(project);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const [showAddBar, setShowAddBar] = useState(false);
  const [anyCharInput, setAnyCharInput] = useState("");
  const [mcpConnected, setMcpConnected] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<GlyphSlot | null>({
    name: "A",
    unicode: 0x0041,
    char: "A",
    drawn: true
  });
  const hoverListener = useRef<HoverListener | null>(null);
  const handleHoverSlot = useCallback((slot: GlyphSlot | null) => hoverListener.current?.(slot), []);

  const lastSigRef = useRef<string>("");
  const warningsRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef<boolean>(false);
  const liveFontRef = useRef<typeof project | null>(null);
  /** The document that the project belongs to, empty until it is loaded, and what it has saved. */
  const documentRef = useRef<string>("");
  const savedDataRef = useRef<string>("");
  /** The font as it was last saved, and the parts of a large one that the document has. */
  const savedFontRef = useRef<typeof project | null>(null);
  const partsRef = useRef<FontParts | null>(null);
  const savingRef = useRef<Promise<void> | null>(null);
  const saveDelayRef = useRef(SAVE_DELAY_MS);
  const liveFontTimerRef = useRef(0);
  const openDocumentsRef = useRef<string[]>([]);
  /** What the artboard of a glyph looked like when the glyph was read from it; a changed glyph has none. */
  const artboardKeysRef = useRef(new WeakMap<object, string>());
  /** A large font that is still being read: what has come so far, shown when it is whole. */
  const partlyReadRef = useRef<{ base: typeof project; read: typeof project } | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const backupTimeRef = useRef(0);
  const openingRef = useRef(false);
  const switchingRef = useRef(false);
  const [autoFit, setAutoFit] = useState(readAutoFitSetting);

  const report = (message: string) => dispatch({ type: "SET_STATUS", message });
  const isBusy = useStableCallback(() => syncingRef.current || switchingRef.current || openingRef.current || isWritingBack());
  useOutlinesBehind(project, isBusy);

  const saveFont = async () => {
    // Illustrator does one thing at a time
    while (syncingRef.current) await new Promise((resolve) => window.setTimeout(resolve, 100));
    await saveFontNow();
  };

  const saveFontNow = async () => {
    // One after the other: the second would not know what the first has written
    while (savingRef.current) await savingRef.current;
    const document = documentRef.current;
    const font = projectRef.current;
    if (!document || font === savedFontRef.current) return;
    savingRef.current = isLargeFont(font) ? saveLargeFont(document, font) : saveSmallFont(document, font);
    try {
      await savingRef.current;
    } finally {
      savingRef.current = null;
    }
  };

  const saveSmallFont = async (document: string, font: typeof project) => {
    partsRef.current = null;
    saveDelayRef.current = SAVE_DELAY_MS;
    const data = encodeFontData(font);
    savedFontRef.current = font;
    if (data === savedDataRef.current) return;
    savedDataRef.current = data;
    if (Date.now() - backupTimeRef.current > BACKUP_INTERVAL_MS) {
      backupTimeRef.current = Date.now();
      keepBackup(document, encodeProject(font));
    }
    const forget = () => {
      if (documentRef.current === document) [savedDataRef.current, savedFontRef.current] = ["", null];
    };
    try {
      const { written } = await writeFontDataToIllustrator({ document, data });
      if (!written) forget();
    } catch (error) {
      // Tried again with the next change; the copy has it until then
      forget();
      keepBackup(document, encodeProject(projectRef.current));
      report(`Not saved in the document yet: ${reasonOf(error)}`);
    }
  };

  /** Writes the parts of a large font that have changed, with pauses in which the panel stays awake. */
  const saveLargeFont = async (document: string, font: typeof project) => {
    const parts = (partsRef.current ??= new FontParts());
    savedDataRef.current = "";
    savedFontRef.current = font;
    let longest = 0;
    try {
      const written = await parts.save(
        withoutDrawings(font),
        async (opts) => {
          const began = Date.now();
          const answer = await writeFontPartsToIllustrator(document, opts);
          longest = Math.max(longest, Date.now() - began);
          return answer;
        },
        rest
      );
      saveDelayRef.current = Math.min(LONGEST_SAVE_DELAY_MS, Math.max(SAVE_DELAY_MS, longest * SAVE_SHARE));
      if (!written && documentRef.current === document) savedFontRef.current = null;
    } catch (error) {
      // Tried again with the next change; the copy has it until then
      if (documentRef.current === document) savedFontRef.current = null;
      backupTimeRef.current = 0;
      report(`Not saved in the document yet: ${reasonOf(error)}`);
    }
    if (Date.now() - backupTimeRef.current > LARGE_BACKUP_INTERVAL_MS) {
      backupTimeRef.current = Date.now();
      await keepLargeBackup(document, parts.copy(font));
    }
  };

  /** After a crash: the copy of the font, if the document that Illustrator brought back has less. */
  const recovered = async (document: string, data: string, stored: typeof project | null, artboards: string[]) => {
    const isRecovered = /\[[^\]]+\]/.test(document.split("#")[0]);
    if (data !== "" && !isRecovered) return null;
    const copy = decodeFontData(readBackup(document) ?? "");
    if (!copy || !artboards.some((name) => copy.glyphs[name])) return null;
    if (stored && isSameFont(copy, stored)) return null;
    const question = `Ductus kept a copy of the kerning, features and names of "${copy.familyName}". Do you want to use it with this document?`;
    return (await askUser("Font Data Recovered", question)) ? copy : null;
  };

  /** Goes over to the font of `document`: what it has saved, or a new one. */
  const loadFontOf = async (document: string, mayBeRenamed: boolean) => {
    if (!mayBeRenamed) await saveFont().catch(() => {});
    const { data, artboards } = await readFontDataFromIllustrator();
    const hasOurGlyphs = artboards.some((name) => projectRef.current.glyphs[name]);
    if (!(mayBeRenamed && hasOurGlyphs)) {
      const large = await FontParts.read(data, rest).catch(() => null);
      const own = large?.project ?? decodeFontData(data);
      const copy = await recovered(document, data, own, artboards);
      const stored = copy ?? own ?? createBlankProject();
      const loaded = { ...stored, activeMasterId: artboardMasterId(stored) };
      projectRef.current = loaded;
      partsRef.current = copy ? null : (large?.parts ?? null);
      savedDataRef.current = copy || isLargeFont(loaded) ? "" : encodeFontData(loaded);
      savedFontRef.current = copy ? null : loaded;
      dispatch({ type: "LOAD_PROJECT", project: loaded });
      chooseKernMaster("");
    } else {
      savedDataRef.current = "";
      savedFontRef.current = null;
    }
    documentRef.current = document;
    const font = projectRef.current;
    if (artboards.length > 0) await syncGuidesInIllustrator(metricsOnArtboards(font), true).catch(() => {});
  };

  /** Takes over a font from an MCP client and draws it, a few glyphs at a time so that Illustrator stays responsive. */
  const drawFont = async (font: typeof project, names?: string[], newDocument = false) => {
    // It begins with the default master on the artboards
    const next = { ...withLayerNames(font), activeMasterId: defaultMasterId(font), artboardMasterId: undefined };
    if (!isRunningInIllustrator()) {
      dispatch({ type: "COMMIT_PROJECT", project: next, message: `Received '${next.familyName}'` });
      return { drawn: 0, note: "The panel runs outside Illustrator; the project was taken over." };
    }
    while (syncingRef.current) await new Promise((resolve) => window.setTimeout(resolve, 50));
    syncingRef.current = true;
    try {
      if (newDocument) {
        // What was not saved yet belongs to the document in front now
        await saveFontNow();
        await newDocumentInIllustrator({ title: next.familyName });
      }
      const layerName = layerNameOf(next, next.activeMasterId);
      await prepareDocumentInIllustrator({ familyName: next.familyName, layerName });
      if (next.masters.length > 1) await showMasterInIllustrator(layersFor(next, next.activeMasterId));
      documentRef.current = await documentNameFromIllustrator();
      projectRef.current = next;
      partsRef.current = null;
      savedFontRef.current = null;
      // Edit > Undo does not lead to the font of another document
      dispatch(newDocument ? { type: "LOAD_PROJECT", project: next } : { type: "COMMIT_PROJECT", project: next });
      chooseKernMaster("");
      const { unitsPerEm } = next.metrics;
      const wanted = names && new Set(names);
      const boxes = new Map(
        Object.values(next.glyphs).flatMap((g) => {
          const drawing = activeDrawing(next, g);
          const box = hasOutline(drawing) && (!wanted || wanted.has(g.name)) ? contoursBounds(outlineOf(drawing)) : null;
          return box ? [[g.name, box] as const] : [];
        })
      );
      const drawable = [...boxes.keys()].map((name) => next.glyphs[name]);
      const trustArtboards = () => {
        // Read back it would be the same, and that takes far longer than drawing it. What found no place stays in the font
        const missing = new Set(left);
        const drawn = drawable.filter(({ name }) => !missing.has(name));
        const placed = { ...next, glyphs: { ...next.glyphs, ...Object.fromEntries(drawn.map((g) => [g.name, onArtboard(g)])) } };
        for (const { name } of drawn) artboardKeysRef.current.set(placed.glyphs[name], TRUSTED_KEY);
        projectRef.current = placed;
        dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: placed });
      };
      // As high as the font needs; a single ornament of several ems gets a larger artboard of its own
      const highest = (by: (box: BoundingBox) => number) => [...boxes.values()].reduce((most, box) => Math.max(most, by(box)), 0);
      const above = Math.min(1.25 * unitsPerEm, highest((box) => box.yMax));
      const below = Math.min(0.6 * unitsPerEm, highest((box) => -box.yMin));
      let artboards = 0;
      const left: string[] = [];
      let reason = "";
      for (let i = 0; i < drawable.length; ) {
        const batch: typeof drawable = [];
        for (let nodes = 0; i < drawable.length && batch.length < DRAW_BATCH; i++) {
          nodes += getActiveGlyphLayer(next, drawable[i]).contours.reduce((sum, contour) => sum + contour.nodes.length, 0);
          if (batch.length > 0 && nodes > DRAW_BATCH_NODES) break;
          batch.push(drawable[i]);
        }
        const result = await drawGlyphsInIllustrator({
          glyphs: batch.map((g) => {
            const { advanceWidth, contours } = getActiveGlyphLayer(next, g);
            const { xMin, xMax, yMin, yMax } = boxes.get(g.name)!;
            return { glyphName: g.name, advanceWidth, contours, room: { above, below, left: xMin, right: xMax, top: yMax, bottom: -yMin } };
          }),
          metrics: next.metrics,
          layerName,
          isNew: newDocument,
          isLast: i >= drawable.length
        });
        artboards = result.artboards;
        left.push(...result.left);
        reason = result.reason || reason;
        dispatch({ type: "SET_STATUS", message: `Drawing ${i} of ${drawable.length}` });
      }
      trustArtboards();
      dispatch({ type: "SET_STATUS", message: `'${next.familyName}' is on ${artboards} artboards` });
      if (left.length > 0) {
        await showAlert(`${left.length} ${left.length === 1 ? "Glyph Has" : "Glyphs Have"} No Artboard`, `${reason}.\n\nNothing is lost: they are in the font, and only without an artboard. The first are ${left.slice(0, 12).join(", ")}.`, false);
      }
      return { drawn: drawable.length - left.length, artboards, ...(left.length > 0 && { left, reason }), document: documentRef.current };
    } finally {
      syncingRef.current = false;
      // Learns at once what the artboards look like, or the first edit after this would be taken for a part of it
      window.setTimeout(() => void syncFromIllustrator(true), 0);
    }
  };

  const deleteMaster = async (masterId: string) => {
    const { project: before } = { project: projectRef.current };
    const gone = before.masters.find(({ id }) => id === masterId);
    if (!gone || masterId === defaultMasterId(before)) return;
    if (before.activeMasterId === masterId) await showMaster(defaultMasterId(before));
    const next = removeMaster(isRunningInIllustrator() ? projectRef.current : { ...before, activeMasterId: defaultMasterId(before) }, masterId);
    dispatch({ type: "COMMIT_PROJECT", project: next, message: `Deleted ${gone.name}` });
    if (isRunningInIllustrator()) await removeMasterLayerInIllustrator(layerNameOf(before, masterId)).catch(() => {});
  };

  /**
   * Puts the letters of a master on the artboards, each master on a layer of its
   * own. After an edit in the panel, `isRedrawn`, the artboards are not read before.
   */
  const showMaster = async (masterId: string, isRedrawn = false) => {
    if (!isRunningInIllustrator()) {
      dispatch({ type: "SET_ACTIVE_MASTER", masterId });
      chooseKernMaster(masterId);
      return;
    }
    if (switchingRef.current) return;
    switchingRef.current = true;
    try {
      // The last strokes of the master that is in front belong to it
      const settle = async () => {
        while (syncingRef.current || isWritingBack() || partlyReadRef.current) await new Promise((resolve) => window.setTimeout(resolve, 50));
      };
      await settle();
      if (!isRedrawn) {
        await syncFromIllustrator(true);
        await settle();
      }
      syncingRef.current = true;
      const from = withLayerNames(projectRef.current);
      const target = from.masters.find(({ id }) => id === masterId);
      if (!target) return;
      const leaving = artboardMasterId(from);
      const { hidden } = await showMasterInIllustrator(layersFor(from, masterId));
      const next = {
        ...from,
        activeMasterId: masterId,
        artboardMasterId: masterId === defaultMasterId(from) ? undefined : masterId,
        masters: from.masters.map((master) => (master.id === leaving && leaving !== masterId ? { ...master, moreLayers: hidden } : master))
      };
      const onBoards = Object.values(next.glyphs).filter(({ sourceDrawing }) => sourceDrawing);
      for (let i = 0; i < onBoards.length; i += DRAW_BATCH) {
        const batch = onBoards.slice(i, i + DRAW_BATCH).map((glyph) => {
          const layer = masterLayer(next, glyph.name, masterId);
          const contours = layer && layer.contours.length > 0 ? layer.contours : undefined;
          const { xMin, xMax, yMin, yMax } = contoursBounds(contours ?? []) ?? { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
          const room = { above: yMax, below: -yMin, left: xMin, right: xMax, top: yMax, bottom: -yMin };
          return { glyphName: glyph.name, advanceWidth: layer?.advanceWidth ?? glyph.advanceWidth, contours, room };
        });
        await drawGlyphsInIllustrator({ glyphs: batch, metrics: target.metrics, layerName: layerNameOf(from, masterId), isLast: false });
        if (onBoards.length > DRAW_BATCH) report(`Drawing ${Math.min(i + DRAW_BATCH, onBoards.length)} of ${onBoards.length}`);
      }
      const isSameHeight = (["ascender", "descender", "capHeight", "xHeight"] as const).every((key) => target.metrics[key] === from.masters.find(({ id }) => id === leaving)?.metrics[key]);
      if (!isSameHeight) await syncGuidesInIllustrator(target.metrics);
      const placed = { ...next, glyphs: { ...next.glyphs, ...Object.fromEntries(onBoards.map((glyph) => [glyph.name, onArtboard(glyph)])) } };
      // The others are read: what is on the layer belongs to the font
      for (const { name } of onBoards) if (masterLayer(placed, name, masterId)?.contours.length) artboardKeysRef.current.set(placed.glyphs[name], TRUSTED_KEY);
      projectRef.current = placed;
      dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: placed });
      chooseKernMaster(masterId);
      report(target.name);
    } catch (error) {
      // The font still has the last one on the artboards
      const font = projectRef.current;
      await showMasterInIllustrator(layersFor(font, artboardMasterId(font))).catch(() => {});
      await showAlert("The Master Could Not Be Shown", reasonOf(error));
    } finally {
      syncingRef.current = false;
      switchingRef.current = false;
    }
    void syncFromIllustrator(true);
  };

  /** File > Open for fonts: into a new document, with every letter on an artboard. */
  const handleOpenFont = async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    let fileName = "";
    try {
      const picked = await pickFont((name, done) => report(done > 0 ? `Opening '${name}': ${Math.round(done * 100)}%` : `Opening '${name}'`));
      if (!picked) return;
      ({ fileName } = picked);
      const { project: opened, warnings } = picked;
      const drawable = Object.values(opened.glyphs).filter((glyph) => hasOutline(activeDrawing(opened, glyph)));
      const isTooMany = drawable.length > MOST_ARTBOARDS;
      let names: string[] | undefined;
      if (drawable.length > MANY_GLYPHS) {
        const minutes = Math.max(1, Math.round(drawable.length / GLYPHS_PER_MINUTE));
        const isWhole =
          !isTooMany &&
          (await askUser(
            `"${opened.familyName}" Has ${drawable.length} Glyphs`,
            `Drawing all of them takes about ${minutes} ${minutes === 1 ? "minute" : "minutes"}. Choose No to draw letters, figures and punctuation only. The other glyphs stay in the font, and get an artboard when you double-click them.`
          ));
        if (!isWhole) names = lettersToBeginWith(drawable);
      }
      await drawFont(opened, names, true);
      report(`Opened '${opened.familyName}'`);
      if (isTooMany && names) {
        await showAlert(
          `${names.length} of ${drawable.length} Glyphs Are on Artboards`,
          `Illustrator allows ${MOST_ARTBOARDS} artboards in a document. The other glyphs of "${opened.familyName}" are in the font as well, and get an artboard when you double-click them.`,
          false
        );
      }
      if (warnings.length > 0) {
        await showAlert(`Parts of "${fileName}" Were Not Read`, `The font is open. These parts are missing from it:\n\n${warnings.map((line) => `• ${line}`).join("\n")}`, false);
      }
    } catch (error) {
      await showAlert(fileName ? `"${fileName}" Could Not Be Drawn` : "The Font Could Not Be Opened", reasonOf(error));
    } finally {
      openingRef.current = false;
    }
  };

  const handleExport = () => {
    if (!hasOpenGlyphs) {
      void showAlert("There Is Nothing to Export", "Draw a letter on an artboard first, or open a font.", false);
      return;
    }
    handOver(projectRef.current);
    // Not before the click is over: the panel stands still while the dialog is open
    if (isRunningInIllustrator()) window.setTimeout(openExportExtension, 0);
    else setExportOpen(true);
  };

  const toggleAutoFit = () => {
    writeAutoFitSetting(!autoFit);
    setAutoFit(!autoFit);
    setAutoFitInIllustrator(!autoFit).catch(() => {});
  };

  const toggleStageType = () => {
    if (bottomKernOpen && stage.isTyping) {
      stage.setTyping(false);
    } else {
      stage.setTyping(true);
      if (!bottomKernOpen) openBottomKern();
    }
  };

  const menuActions: Record<string, () => void> = {
    stageType: toggleStageType,
    open: () => void handleOpenFont(),
    export: () => handleExport(),
    add: () => setShowAddBar(true),
    sync: () => void handleSyncFromIllustrator(),
    spacing: () => openPanel("spacing"),
    autofit: toggleAutoFit,
    languages: () => drawers.toggle("languages"),
    problems: () => drawers.toggle("problems"),
    info: () => drawers.toggle("info"),
    updates: () => void checkForUpdates()
  };
  const menuActionsRef = useRef(menuActions);
  menuActionsRef.current = menuActions;
  useEffect(() => onPanelMenu((id) => menuActionsRef.current[id]?.()), []);

  // Kerning, features and names are kept in the document, a moment after the last edit
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const id = window.setTimeout(() => void saveFont().catch(() => {}), saveDelayRef.current);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  // Somebody who leaves the panel may be about to save the document
  const saveBeforeLeaving = useStableCallback(() => {
    if (saveDelayRef.current > SAVE_DELAY_MS) void saveFont().catch(() => {});
  });
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const { documentElement } = window.document;
    documentElement.addEventListener("mouseleave", saveBeforeLeaving);
    window.addEventListener("blur", saveBeforeLeaving);
    return () => {
      documentElement.removeEventListener("mouseleave", saveBeforeLeaving);
      window.removeEventListener("blur", saveBeforeLeaving);
    };
  }, [saveBeforeLeaving]);

  useEffect(() => onCrowdedCanvas(() => report("The canvas is full: some artboards lie on others. A smaller scale makes room again")), []);

  // Undo and redo change outlines that the artboards have, too
  const beforeHistoryRef = useRef(project);
  const lastHistoryStepsRef = useRef(state.historySteps);
  useEffect(() => {
    if (lastHistoryStepsRef.current !== state.historySteps) {
      lastHistoryStepsRef.current = state.historySteps;
      const before = beforeHistoryRef.current;
      writeChangesBack(before, project);
      const now = metricsOnArtboards(project);
      if (metricsOnArtboards(before) !== now && isRunningInIllustrator()) syncGuidesInIllustrator(now).catch(() => {});
    }
    beforeHistoryRef.current = project;
  }, [project, state.historySteps]);

  useEffect(() => {
    if (!isRunningInIllustrator()) return;

    reloadHost()
      .then(() =>
        prepareDocumentInIllustrator({
          familyName: projectRef.current.familyName,
          layerName: layerNameOf(projectRef.current, projectRef.current.activeMasterId)
        })
      )
      .then(async () => {
        const { document } = await readFontDataFromIllustrator();
        await loadFontOf(document, false);
        // Read before the sync, so that the first tick of the timer does not repeat it
        const { sig } = await getDocumentSignatureFromIllustrator().catch(() => ({ sig: "" }));
        lastSigRef.current = sig;
        await syncFromIllustrator(true);
      })
      .catch(() => {});

    let isAsking = false;
    let nextAsk = 0;
    const interval = window.setInterval(async () => {
      // A busy Illustrator answers late; asking again meanwhile only makes a queue
      if (syncingRef.current || isAsking || Date.now() < nextAsk) return;
      isAsking = true;
      const asked = Date.now();
      let answered = asked;
      try {
        if (isWritingBack()) return;
        let look = await getDocumentSignatureFromIllustrator(LOOKING_MS);
        while (look.pending) {
          // A document with hundreds of letters is looked at bit by bit
          await new Promise((resolve) => window.setTimeout(resolve, LOOKING_MS * 4));
          if (isWritingBack() || syncingRef.current) return;
          look = await getDocumentSignatureFromIllustrator(LOOKING_MS);
        }
        const { sig, document, open = [] } = look;
        answered = Date.now();
        if (sig && sig !== lastSigRef.current && !isWritingBack()) {
          lastSigRef.current = sig;
          if (document && document !== documentRef.current) {
            // Saved under a (new) name, and not another document
            const renamed =
              !open.includes(documentRef.current) &&
              !openDocumentsRef.current.includes(document) &&
              open.length === openDocumentsRef.current.length;
            await loadFontOf(document, renamed);
          }
          openDocumentsRef.current = open;
          await syncFromIllustrator(true);
        }
      } catch {
        // Ignore transient busy states while user is mid-drag in Illustrator
      } finally {
        isAsking = false;
        // Illustrator stands still while it answers, longer the larger the font: never for more than a tenth of the time
        nextAsk = Date.now() + Math.min(LONGEST_LOOK_PAUSE_MS, (answered - asked) * 9 + (Date.now() - answered));
      }
    }, 1200);

    return () => {
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return connectMcpBridge({
      getProject: () => projectRef.current,
      setProject: (next) =>
        dispatch({ type: "COMMIT_PROJECT", project: next, message: "Synced from MCP" }),
      drawFont: (next, names) => drawFont(next, names),
      onStatusChange: (connected) => {
        setMcpConnected(connected);
        if (connected) dispatch({ type: "SET_STATUS", message: "MCP client connected" });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch]);

  const hasOpenGlyphs = useMemo(
    () => Object.keys(project.glyphs).some((k) => k !== ".notdef" && k !== "space"),
    [project.glyphs]
  );

  useEffect(() => {
    const items: (MenuItem | null)[] = [
      { id: "open", label: "Open Font…" },
      { id: "export", label: "Export Font…", disabled: !hasOpenGlyphs },
      null,
      { id: "add", label: "Add Character…" },
      { id: "sync", label: "Read Artboards Again", disabled: !hasOpenGlyphs },
      { id: "autofit", label: "Fit Artboards to Glyphs", checked: autoFit },
      null,
      { id: "spacing", label: "Spacing…", disabled: !hasOpenGlyphs },
      { id: "stageType", label: "Type in the Kerning Stage", disabled: !hasOpenGlyphs, checked: bottomKernOpen && stage.isTyping },
      { id: "languages", label: "Languages", checked: drawers.sideOf("languages") !== null },
      { id: "problems", label: "Problems", checked: drawers.sideOf("problems") !== null },
      { id: "info", label: "Font Info", checked: drawers.sideOf("info") !== null },
      null,
      { id: "updates", label: "Check for Updates…" }
    ];
    setPanelMenu(items);
  }, [hasOpenGlyphs, autoFit, bottomKernOpen, stage.isTyping, drawers]);

  useEffect(() => {
    if (hasOpenGlyphs) return;
    for (const side of SIDES) {
      const view = drawers.open[side];
      if (view && !panelOf(view).worksWithoutGlyphs) drawers.close(side);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOpenGlyphs, drawers.open]);

  const baseHeightRef = useRef<number | null>(null);
  const drawersRef = useRef(drawers);
  drawersRef.current = drawers;

  // Guard against Illustrator restoring an old expanded drawer width on startup,
  // and always collapse back to compact size on unload so Illustrator never caches expanded drawers.
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    if (window.innerWidth > 460) {
      resizeCepPanel(380, Math.min(window.innerHeight || 480, 520));
    }
    const onBeforeUnload = () => {
      const { open, widths } = drawersRef.current;
      const extra = SIDES.reduce((sum, side) => sum + (open[side] ? widths[side] : 0), 0);
      if (extra > 0 || baseHeightRef.current !== null) {
        resizeCepPanel(Math.max(320, window.innerWidth - extra), baseHeightRef.current ?? window.innerHeight);
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const openBottomKern = (docked = false) => {
    if (drawers.isStageOut && !docked) {
      openPanel("stage");
      return;
    }
    if (bottomKernOpen) return;
    const currentH = Math.max(340, Math.round(window.innerHeight || 480));
    baseHeightRef.current = currentH;
    resizeCepPanel(window.innerWidth, currentH + BOTTOM_KERN_HEIGHT);
    window.requestAnimationFrame(() => setBottomKernOpen(true));
  };

  const closeBottomKern = () => {
    if (!bottomKernOpen) return;
    const currentH = Math.round(window.innerHeight || 632);
    const derivedH = Math.max(340, currentH - BOTTOM_KERN_HEIGHT);
    const targetH =
      baseHeightRef.current !== null && Math.abs(derivedH - baseHeightRef.current) < 24
        ? baseHeightRef.current
        : derivedH;
    baseHeightRef.current = null;
    resizeCepPanel(window.innerWidth, targetH);
    window.requestAnimationFrame(() => {
      setBottomKernOpen(false);
      stage.setChosenNames([]);
    });
  };

  const toggleBottomKern = () => {
    if (bottomKernOpen) closeBottomKern();
    else openBottomKern();
  };

  const detachStage = () => {
    closeBottomKern();
    drawers.detach("stage");
  };

  const handleMultiSelectSlot = (slot: GlyphSlot, mode: "toggle" | "range") => {
    setSelectedSlot(slot);
    stage.setChosenNames((prev) => {
      let next: string[];
      if (prev.length === 0) {
        if (mode === "range" && selectedSlot && selectedSlot.name !== slot.name) {
          next = [selectedSlot.name, slot.name];
        } else {
          next = [slot.name];
        }
      } else if (mode === "toggle") {
        next = prev.includes(slot.name)
          ? prev.filter((n) => n !== slot.name)
          : [...prev, slot.name];
      } else {
        next = [...prev, slot.name];
      }

      if (next.length >= 2) {
        stage.setPairIndex(next.length - 2);
        if (!bottomKernOpen) {
          openBottomKern();
        }
      }
      return next;
    });
  };

  const handleActivateSlot = async (slot: GlyphSlot) => {
    if (stage.chosenNames.length > 0) stage.setChosenNames([]);
    setSelectedSlot(slot);
    const existing = project.glyphs[slot.name];
    const activeLayer = existing ? getActiveGlyphLayer(project, existing) : null;
    const contours = activeLayer ? activeLayer.contours : [];
    const advanceWidth =
      activeLayer?.advanceWidth ??
      defaultAdvanceForGlyph(slot.char, slot.unicode, project.metrics.unitsPerEm);

    if (!existing) {
      dispatch({
        type: "COMMIT_PROJECT",
        project: {
          ...project,
          glyphs: {
            ...project.glyphs,
            [slot.name]: {
              name: slot.name,
              unicode: slot.unicode,
              character: slot.char,
              status: "draft",
              advanceWidth,
              contours: [],
              anchors: [],
              components: []
            }
          }
        }
      });
    }
    dispatch({ type: "SELECT_GLYPH", name: slot.name });

    if (!isRunningInIllustrator()) {
      dispatch({ type: "SET_STATUS", message: `Selected '${slot.name}'` });
      return;
    }

    try {
      const bounds = contoursBounds(contours);
      const res = await openOrCreateGlyphArtboardInIllustrator({
        glyphName: slot.name,
        glyphChar: slot.char,
        metrics: project.metrics,
        layerName: layerNameOf(project, project.activeMasterId),
        cellHeightPt: 180,
        advanceWidth,
        contours,
        ...(bounds && { room: { above: bounds.yMax, below: -bounds.yMin, left: bounds.xMin, right: bounds.xMax, top: bounds.yMax, bottom: -bounds.yMin } })
      });
      openPanel("spacing");
      dispatch({
        type: "SET_STATUS",
        message:
          res.action === "created"
            ? `Artboard '${slot.name}' created`
            : `Artboard '${slot.name}'`
      });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const stableActivateSlot = useStableCallback((slot: GlyphSlot) => void handleActivateSlot(slot));
  const stableMultiSelectSlot = useStableCallback(handleMultiSelectSlot);

  const handleAddAnyCharacter = async () => {
    const raw = anyCharInput.trim();
    if (!raw) return;

    let unicode: number | null = null;
    let name = raw;
    let char = raw;

    if (/^U\+[0-9A-Fa-f]{4,6}$/i.test(raw)) {
      unicode = parseInt(raw.slice(2), 16);
      name = glyphNameForCodepoint(unicode);
      char = String.fromCodePoint(unicode);
    } else if (Array.from(raw).length === 1) {
      unicode = raw.codePointAt(0) ?? null;
      if (unicode !== null) {
        name = glyphNameForCodepoint(unicode);
        char = raw;
      }
    } else {
      unicode = codepointForGlyphName(raw);
      if (unicode !== null) char = String.fromCodePoint(unicode);
    }

    setAnyCharInput("");
    setShowAddBar(false);
    const existing = project.glyphs[name];
    await handleActivateSlot({
      name,
      unicode,
      char,
      drawn: Boolean(existing && isDrawn(project, existing))
    });
  };

  const syncFromIllustrator = async (silent = false) => {
    if (!isRunningInIllustrator()) {
      if (!silent) {
        dispatch({ type: "SET_STATUS", message: "Sync reads glyph artboards in Illustrator." });
      }
      return;
    }
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      while (isWritingBack()) await new Promise((resolve) => window.setTimeout(resolve, 100));
      // The rest of a large font that was not read whole
      const isMore = partlyReadRef.current !== null;
      if (readAutoFitSetting() && !isMore) {
        const { unitsPerEm, descender } = projectRef.current.metrics;
        await autoFitArtboardsInIllustrator({ padPt: 10, gapX: 24, unitsPerEm, descender }).catch(() => {});
      }
      const partly = partlyReadRef.current;
      const start = projectRef.current;
      const curr = partly?.base === start ? partly.read : start;
      const known: Record<string, string> = {};
      for (const [name, glyph] of Object.entries(curr.glyphs)) {
        const key = artboardKeysRef.current.get(glyph);
        if (key) known[name] = key;
      }
      const { artboards, pending } = await pullArtboardsFromIllustrator({
        unitsPerEm: curr.metrics.unitsPerEm,
        descender: curr.metrics.descender,
        ...layersToRead(curr),
        known,
        isMore
      });

      const { project: synced, drawnCount, changed, keys } = mergeReading(start, curr, projectRef.current, artboards);
      for (const [name, key] of keys) if (synced.glyphs[name]) artboardKeysRef.current.set(synced.glyphs[name], key);
      if (pending > 0) {
        partlyReadRef.current = { base: projectRef.current, read: synced };
        // The rest of a large font, after Illustrator had time for the user
        report(`Reading ${artboards.length - pending} of ${artboards.length}`);
        window.setTimeout(() => void syncFromIllustrator(silent), READING_PAUSE_MS);
        return;
      }
      partlyReadRef.current = null;
      if (changed || synced !== projectRef.current) {
        projectRef.current = synced;
        dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: synced });
      }

      if (drawnCount > 0) {
        if (silent) {
          installLiveFontLater();
          return;
        }
        const { hotInstallLiveFont } = await loadLiveFont();
        const liveRes = hotInstallLiveFont(synced);
        liveFontRef.current = liveRes.ok ? synced : null;
        dispatch({ type: "SET_STATUS", message: `Synced ${drawnCount} glyph(s)${liveRes.ok ? " · Live font ready" : ""}` });
      } else if (!silent) {
        dispatch({ type: "SET_STATUS", message: "No drawn artboards yet" });
      }
    } catch (err) {
      if (!silent) {
        dispatch({
          type: "SET_STATUS",
          message: err instanceof Error ? err.message : String(err)
        });
      }
    } finally {
      syncingRef.current = false;
    }
  };

  /** Not with every stroke: a font is made of the letters when the hand rests. */
  const installLiveFontLater = () => {
    window.clearTimeout(liveFontTimerRef.current);
    liveFontTimerRef.current = window.setTimeout(async () => {
      const font = projectRef.current;
      // Adobe's fonts folder has this very font already
      if (liveFontRef.current === font || openingRef.current) return;
      const { hotInstallLiveFont } = await loadLiveFont();
      liveFontRef.current = hotInstallLiveFont(font).ok ? font : null;
    }, LIVE_FONT_DELAY_MS);
  };

  const handleSyncFromIllustrator = () => syncFromIllustrator(false);

  const handleLiveTypeOnArtboard = async () => {
    const { hotInstallLiveFont } = await loadLiveFont();
    const res = hotInstallLiveFont(project);
    if (!res.ok) {
      dispatch({ type: "SET_STATUS", message: res.error ?? "Live font install failed." });
      return;
    }
    dispatch({ type: "SET_STATUS", message: `Loading '${res.familyName}'...` });
    // Only letters that the font has: others would show as empty boxes
    const drawn = Object.values(project.glyphs)
      .filter((g) => g.character?.trim() && (hasOutline(g) || g.components.length > 0))
      .slice(0, 12)
      .map((g) => g.character)
      .join("");
    if (!drawn) {
      dispatch({ type: "SET_STATUS", message: "Draw a glyph first" });
      return;
    }
    try {
      for (let attempt = 0; attempt < FONT_TRIES; attempt++) {
        await new Promise((resolve) => window.setTimeout(resolve, FONT_WAIT_MS));
        const { foundFont } = await insertLiveTypeSampleInIllustrator({
          postscriptName: res.postscriptName,
          familyName: res.familyName,
          text: drawn
        });
        if (foundFont) {
          dispatch({ type: "SET_STATUS", message: `Typing live with '${res.familyName}'` });
          return;
        }
      }
      dispatch({ type: "SET_STATUS", message: `Illustrator has not loaded '${res.familyName}' yet` });
    } catch (err) {
      dispatch({
        type: "SET_STATUS",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const findings = useAudit(project);
  const warnings = useMemo(() => {
    const raw = findings.filter(
      (d) => d.severity === "error" || d.severity === "warning"
    );
    // Deduplicate repetitive node-level diagnostics per glyph+code so counts stay crisp and actionable
    const seen = new Set<string>();
    return raw.filter((d) => {
      const k = `${d.glyphName ?? ""}|${d.code}|${d.contourIndex ?? ""}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [findings]);

  const handleAutoFixWarnings = () => {
    const fixableGlyphs = new Set(
      warnings
        .filter((w) =>
          w.glyphName &&
          (w.code === "WRONG_WINDING" ||
            w.code === "MISSING_EXTREMA" ||
            w.code === "NEGATIVE_ADVANCE")
        )
        .map((w) => w.glyphName!)
    );
    const next = updateActiveGlyphLayers(project, fixableGlyphs, (layer) => ({
      ...layer,
      advanceWidth: Math.max(0, layer.advanceWidth),
      contours: roundContours(correctDirection(addExtremes(layer.contours)))
    }));
    if (fixableGlyphs.size > 0) {
      writeChangesBack(project, next);
      dispatch({
        type: "COMMIT_PROJECT",
        project: next,
        message: `Auto-fixed ${fixableGlyphs.size} glyph(s)`
      });
    }
    setWarningsOpen(false);
  };

  useEffect(() => {
    if (!warningsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (warningsRef.current && !warningsRef.current.contains(e.target as Node)) {
        setWarningsOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [warningsOpen]);

  const usedFilters = useMemo(() => filtersInUse(project.glyphs), [project.glyphs]);
  const showOptions: MenuOption[] = useMemo(
    () =>
      [
        ...UNICODE_BLOCKS.map((b, idx) => ({
          value: b.id,
          label: b.label,
          dividerBefore: idx === 2 || idx === 7 || idx === 19
        })),
        // Only labels that some letter has
        ...SHEET_FILTERS.filter((filter) => filter.id === blockId || usedFilters.includes(filter)).map(({ id, label }, i) => ({ value: id, label, dividerBefore: i === 0 }))
      ],
    [usedFilters, blockId]
  );

  const panelActions: PanelActions = {
    openGlyph: (name, char, unicode) => void handleActivateSlot({ name, unicode, char, drawn: Boolean(project.glyphs[name] && hasOutline(project.glyphs[name])) }),
    showGlyph: (name) => {
      dispatch({ type: "SELECT_GLYPH", name });
      focusExistingGlyphArtboardInIllustrator(name);
    },
    selectPair: (left, right) => {
      stage.showPair(left, right);
      // The stage may be a panel of its own
      tellPanels({ type: "selectPair", left, right });
    },
    // After the edit that may have made it
    master: (action, masterId) => void window.setTimeout(() => void (action === "delete" ? deleteMaster(masterId) : showMaster(masterId, action === "redraw")), 60),
    chosenNames: stage.chosenNames
  };

  // Panels that stand on their own ask here for what only this one does
  const onMessage = useStableCallback((message: PanelMessage) => {
    if (message.type === "openGlyph") panelActions.openGlyph(message.name, message.character, message.unicode);
    else if (message.type === "selectPair") stage.showPair(message.left, message.right);
    else if (message.type === "master") panelActions.master(message.action, message.masterId);
    else if (message.type === "opened") {
      tellPanels({ type: "choose", names: stage.chosenNames });
      const [left, right] = stage.sequence.slice(stage.pairIndex);
      if (stage.chosenNames.length < 2 && right) tellPanels({ type: "selectPair", left, right });
      tellKernMaster();
    }
    else if (message.type !== "dock") return;
    else if (message.view === "stage") {
      drawers.dockStage();
      openBottomKern(true);
    }
    else if (isPanelView(message.view)) drawers.dock(message.view);
  });
  useEffect(() => onPanelMessage(onMessage), [onMessage]);
  useEffect(() => watchOpenedPanels(), []);
  useEffect(() => {
    const timer = window.setTimeout(loadPanels, 1000);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => tellPanels({ type: "choose", names: stage.chosenNames }), [stage.chosenNames]);

  const drawer = (side: Side) => {
    const view = drawers.open[side];
    if (!view) return null;
    const handle = (
      <div
        className={`ai-drawer-resizer ${drawers.resizing ? "is-dragging" : ""}`}
        onPointerDown={(e) => drawers.startResize(side, e)}
        title="Drag to change the width"
      />
    );
    return (
      <>
        {side === "right" && handle}
        <aside className="ai-side-drawer" style={{ width: drawers.widths[side] }} aria-label={panelOf(view).title}>
          <DrawerHeader
            title={panelOf(view).title}
            onClose={() => drawers.close(side)}
            onDetach={() => drawers.detach(view)}
            onMove={(to) => drawers.move(side, to)}
          />
          <PanelContent view={view} actions={panelActions} />
        </aside>
        {side === "left" && handle}
      </>
    );
  };

  return (
    <div className="ai-root-col">
    <div className={`ai-split-shell ${drawers.resizing ? "is-dragging" : ""}`}>
      {drawer("left")}

      {/* MAIN PANEL: Pure Native Illustrator Glyphs Panel (No inner tab bar) */}
      <div className="ai-main-col">
        <TopBar
          blockId={blockId}
          dispatch={dispatch}
          drawers={drawers}
          handleAutoFixWarnings={handleAutoFixWarnings}
          hoverListener={hoverListener}
          project={project}
          selectedSlot={selectedSlot}
          setBlockId={setBlockId}
          setWarningsOpen={setWarningsOpen}
          showOptions={showOptions}
          stage={stage}
          state={state}
          warnings={warnings}
          warningsOpen={warningsOpen}
          warningsRef={warningsRef}
        />

        {showAddBar && (
          <div className="ai-inline-add-bar">
            <input
              className="ai-form-input"
              style={{ flex: 1, minWidth: 0 }}
              autoFocus
              placeholder="Type any char in the world or U+XXXX (Enter)..."
              value={anyCharInput}
              onChange={(e) => setAnyCharInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleAddAnyCharacter();
                if (e.key === "Escape") setShowAddBar(false);
              }}
            />
            <button
              type="button"
              className="ai-kern-chip"
              style={{ padding: "0 10px", cursor: "pointer", flexShrink: 0 }}
              onClick={handleAddAnyCharacter}
            >
              Add
            </button>
          </div>
        )}

        <GlyphsView
          blockId={blockId}
          search={anyCharInput}
          selectedSlot={selectedSlot}
          multiSelectedNames={stage.chosenNames}
          onActivateSlot={stableActivateSlot}
          onMultiSelectSlot={stableMultiSelectSlot}
          onHoverSlot={handleHoverSlot}
        />

        {/* Clean Native Illustrator Borderless Footer (Uniform 14px Vector Icons) */}
        <PanelBar
          bottomKernOpen={bottomKernOpen}
          exportOpen={exportOpen}
          handleExport={handleExport}
          handleLiveTypeOnArtboard={handleLiveTypeOnArtboard}
          handleOpenFont={handleOpenFont}
          handleSyncFromIllustrator={handleSyncFromIllustrator}
          hasOpenGlyphs={hasOpenGlyphs}
          drawers={drawers}
          setShowAddBar={setShowAddBar}
          showAddBar={showAddBar}
          stage={stage}
          toggleBottomKern={toggleBottomKern}
          toggleStageType={toggleStageType}
          warnings={warnings}
        />
      </div>

      {exportOpen ? (
        // Illustrator has a dialog for it; this is for the browser
        <aside className="ai-side-drawer" style={{ width: 274 }} aria-label="Export">
          <div className="ai-native-topbar ai-drawer-topbar">
            <span className="ai-drawer-title">Export</span>
            <button className="ai-flat-icon-btn ai-drawer-close-btn" onClick={() => setExportOpen(false)} title="Close" aria-label="Close">
              <Icon name="close" width={10} />
            </button>
          </div>
          <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
            <Suspense fallback={null}>
              <ExportView mcpConnected={mcpConnected} onSelectGlyph={(name) => project.glyphs[name] && panelActions.showGlyph(name)} />
            </Suspense>
          </div>
        </aside>
      ) : (
        drawer("right")
      )}
    </div>

    {/* BOTTOM-EXPANDING INTERACTIVE KERNING STAGE (Never opens a separate Illustrator artboard) */}
    {bottomKernOpen && (
      <Suspense fallback={null}>
        <KerningStage
          sequence={stage.sequence}
          activePairIndex={stage.pairIndex}
          typeMode={stage.isTyping}
          typedText={stage.typedText}
          onChangeTypedText={(text) => {
            stage.setTypedText(text);
            stage.setPairIndex(0);
          }}
          onToggleTypeMode={() => stage.setTyping((typing) => !typing)}
          onSelectPairIndex={stage.setPairIndex}
          onStepGlobalPair={stage.stepPair}
          onClearSequence={() => {
            stage.setChosenNames([]);
            stage.setTypedText("");
          }}
          onDetach={detachStage}
          onClose={() => {
            stage.setTyping(false);
            closeBottomKern();
          }}
        />
      </Suspense>
    )}
    </div>
  );
}

/** The heights that the guides show. */
const metricsOnArtboards = (font: FontProject): FontVerticalMetrics => font.masters.find(({ id }) => id === artboardMasterId(font))?.metrics ?? font.metrics;

export function App() {
  const view =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("view")
      : null;

  return (
    <StudioProvider>
      {view === "spacing" ? (
        <Suspense fallback={null}>
          <SpacingView />
        </Suspense>
      ) : view === "export" ? (
        <Suspense fallback={null}>
          <ExportView standalone />
        </Suspense>
      ) : view === "stage" || isPanelView(view) ? (
        <Suspense fallback={null}>
          <DetachedPanel view={view} />
        </Suspense>
      ) : (
        <StudioShell />
      )}
    </StudioProvider>
  );
}
