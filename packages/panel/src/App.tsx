import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addExtremes,
  type BoundingBox,
  contoursBounds,
  codepointForGlyphName,
  correctDirection,
  glyphNameForCodepoint,
  mergeArtboards,
  onArtboard,
  roundContours
} from "@ductus/font-engine";
import {
  autoFitArtboardsInIllustrator,
  drawGlyphsInIllustrator,
  focusExistingGlyphArtboardInIllustrator,
  getDocumentSignatureFromIllustrator,
  insertLiveTypeSampleInIllustrator,
  isRunningInIllustrator,
  newDocumentInIllustrator,
  openExportExtension,
  openOrCreateGlyphArtboardInIllustrator,
  openSpacingExtension,
  prepareDocumentInIllustrator,
  pullArtboardsFromIllustrator,
  readAutoFitSetting,
  setAutoFitInIllustrator,
  TRUSTED_KEY,
  writeAutoFitSetting,
  readFontDataFromIllustrator,
  resizeCepPanel,
  writeFontDataToIllustrator
} from "./lib/cep";
import { defaultAdvanceForGlyph } from "./lib/glyph-metrics";
import { diagnosticErrorCode } from "./lib/diagnostic-codes";
import { useIllustratorTheme } from "./lib/use-illustrator-theme";
import { auditOnce, glyphOutline } from "./lib/outlines";
import { useStableCallback } from "./lib/use-stable-callback";
import { handOver } from "./lib/handover";
import { decodeFontData, encodeFontData, encodeProject } from "./lib/font-data";
import { askUser, reasonOf, showAlert } from "./lib/alert";
import { keepBackup, readBackup } from "./lib/backup";
import { pickFont } from "./lib/open-font";
import { onPanelMenu, setPanelMenu, type MenuItem } from "./lib/panel-menu";
import { changedOutlines, isWritingBack, writeOutlinesBack } from "./lib/write-back";
import { connectMcpBridge } from "./lib/bridge";
import { UNICODE_BLOCKS } from "./data/unicode-blocks";
import {
  createBlankProject,
  getActiveGlyphLayer,
  StudioProvider,
  updateActiveGlyphLayer,
  useStudio
} from "./state/project-store";
import { MenuSelect, type MenuOption } from "./components/MenuSelect";
import { Icon, SeverityIcon } from "./components/Icons";
import { ToolbarFooter } from "./components/ToolbarFooter";
import { GlyphsView, type GlyphSlot } from "./views/GlyphsView";

const KerningView = lazy(() => import("./views/KerningView").then((m) => ({ default: m.KerningView })));
const MastersView = lazy(() => import("./views/MastersView").then((m) => ({ default: m.MastersView })));
const FeaturesView = lazy(() => import("./views/FeaturesView").then((m) => ({ default: m.FeaturesView })));
const OpenTypeView = lazy(() => import("./views/OpenTypeView").then((m) => ({ default: m.OpenTypeView })));
const ExportView = lazy(() => import("./views/ExportView").then((m) => ({ default: m.ExportView })));
const ProofView = lazy(() => import("./views/ProofView").then((m) => ({ default: m.ProofView })));
const AccentsView = lazy(() => import("./views/AccentsView").then((m) => ({ default: m.AccentsView })));
const AlternatesView = lazy(() => import("./views/AlternatesView").then((m) => ({ default: m.AlternatesView })));
const SpacingView = lazy(() => import("./views/SpacingView").then((m) => ({ default: m.SpacingView })));
const UnicodeView = lazy(() => import("./views/UnicodeView").then((m) => ({ default: m.UnicodeView })));
const MetricsView = lazy(() => import("./views/MetricsView").then((m) => ({ default: m.MetricsView })));
const OutlineView = lazy(() => import("./views/OutlineView").then((m) => ({ default: m.OutlineView })));
const AnchorsView = lazy(() => import("./views/AnchorsView").then((m) => ({ default: m.AnchorsView })));
const DiagnosticsView = lazy(() => import("./views/DiagnosticsView").then((m) => ({ default: m.DiagnosticsView })));
const KerningStage = lazy(() => import("./components/KerningStage").then((m) => ({ default: m.KerningStage })));

/** The font compiler, loaded when the first live font is made. */
const loadLiveFont = () => import("./lib/live-font");

function slotLabel(slot: GlyphSlot | null): string {
  if (slot?.unicode !== null && slot?.unicode !== undefined) {
    return `U+${slot.unicode.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return slot?.name ?? "";
}

const MESSAGE_MS = 4000;

type HoverListener = (slot: GlyphSlot | null) => void;

/** The code point under the pointer. It holds the hover itself, so that moving over the sheet redraws only this. */
function CodepointReadout({
  selectedSlot,
  message,
  hoverListener
}: {
  selectedSlot: GlyphSlot | null;
  /** Shown in place of the code point for a few seconds after it changed. */
  message: string;
  hoverListener: React.RefObject<HoverListener | null>;
}) {
  const [hoveredSlot, setHoveredSlot] = useState<GlyphSlot | null>(null);
  useEffect(() => {
    hoverListener.current = setHoveredSlot;
    return () => {
      hoverListener.current = null;
    };
  }, [hoverListener]);
  const [shownMessage, setShownMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    setShownMessage(message);
    const id = window.setTimeout(() => setShownMessage(""), MESSAGE_MS);
    return () => window.clearTimeout(id);
  }, [message]);
  return (
    <span
      className="ai-mono"
      style={{
        fontSize: 11,
        color: "var(--ai-text-muted)",
        flex: "1 1 0",
        minWidth: 0,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap"
      }}
      title={shownMessage || undefined}
    >
      {shownMessage || slotLabel(hoveredSlot ?? selectedSlot)}
    </span>
  );
}

type DrawerTab =
  | "outline"
  | "anchors"
  | "metrics"
  | "kerning"
  | "masters"
  | "proof"
  | "accents"
  | "alternates"
  | "ot"
  | "opentype"
  | "diagnostics"
  | "export";

const DRAWER_WIDTH = 274;
const LEFT_DRAWER_WIDTH = 248;
const BOTTOM_KERN_HEIGHT = 192;
/** An em on the artboards, in points. */
const ARTBOARD_EM = 180;
/** Of Illustrator's canvas of 16383 pt, what artboards are placed on. */
const CANVAS = 15000;
const READING_PAUSE_MS = 150;
const SAVE_DELAY_MS = 900;
/** Between two copies of the font outside of the document. */
const BACKUP_INTERVAL_MS = 15_000;
/** From here on it is asked whether to draw every glyph of a font that is opened. */
const MANY_GLYPHS = 300;
/** Measured in Illustrator 2027 on an M2. */
const GLYPHS_PER_MINUTE = 1100;
/** Illustrator allows this many in a document. */
const MAX_ARTBOARDS = 1000;
/** Latin with its accents, punctuation and currency signs. */
const isCommonCharacter = (cp: number) => (cp > 0x20 && cp <= 0x17f) || (cp >= 0x2010 && cp <= 0x203a) || (cp >= 0x20a0 && cp <= 0x20bf);
const DRAW_BATCH = 12;
/** Adobe takes a moment to notice a new font file. */
const FONT_WAIT_MS = 900;
const FONT_TRIES = 4;

function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();

  const [blockId, setBlockId] = useState<string>("entire");
  const [leftOpen, setLeftOpen] = useState<boolean>(false);
  const [leftWidth, setLeftWidth] = useState<number>(LEFT_DRAWER_WIDTH);
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [drawerWidth, setDrawerWidth] = useState<number>(DRAWER_WIDTH);
  const [bottomKernOpen, setBottomKernOpen] = useState<boolean>(false);
  const [stageTypeMode, setStageTypeMode] = useState<boolean>(false);
  const [stageTypedText, setStageTypedText] = useState<string>("");
  const [multiSelectedNames, setMultiSelectedNames] = useState<string[]>([]);
  const [kernPair, setKernPair] = useState<[string, string] | null>(null);
  const [activePairIndex, setActivePairIndex] = useState<number>(0);
  const [draggingSplit, setDraggingSplit] = useState<boolean>(false);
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
  const leftDrawerRef = useRef<HTMLElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const splitRafRef = useRef<number | null>(null);
  const syncingRef = useRef<boolean>(false);
  const liveFontRef = useRef<typeof project | null>(null);
  /** The document that the project belongs to, empty until it is loaded, and what it has saved. */
  const documentRef = useRef<string>("");
  const savedDataRef = useRef<string>("");
  const openDocumentsRef = useRef<string[]>([]);
  /** What the artboard of a glyph looked like when the glyph was read from it; a changed glyph has none. */
  const artboardKeysRef = useRef(new WeakMap<object, string>());
  /** A large font that is still being read: what has come so far, shown when it is whole. */
  const partlyReadRef = useRef<{ base: typeof project; read: typeof project } | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const backupTimeRef = useRef(0);
  const openingRef = useRef(false);
  const [autoFit, setAutoFit] = useState(readAutoFitSetting);

  const report = (message: string) => dispatch({ type: "SET_STATUS", message });

  const saveFont = async () => {
    // Illustrator does one thing at a time
    while (syncingRef.current) await new Promise((resolve) => window.setTimeout(resolve, 100));
    await saveFontNow();
  };

  const saveFontNow = async () => {
    const document = documentRef.current;
    if (!document) return;
    const data = encodeFontData(projectRef.current);
    if (data === savedDataRef.current) return;
    savedDataRef.current = data;
    if (Date.now() - backupTimeRef.current > BACKUP_INTERVAL_MS) {
      backupTimeRef.current = Date.now();
      keepBackup(document, encodeProject(projectRef.current));
    }
    try {
      const { written } = await writeFontDataToIllustrator({ document, data });
      if (!written && documentRef.current === document) savedDataRef.current = "";
    } catch (error) {
      // Tried again with the next change; the copy has it until then
      if (documentRef.current === document) savedDataRef.current = "";
      keepBackup(document, encodeProject(projectRef.current));
      report(`Not saved in the document yet: ${reasonOf(error)}`);
    }
  };

  /** After a crash: the copy of the font, if the document that Illustrator brought back has less. */
  const recovered = async (document: string, data: string, artboards: string[]) => {
    const isRecovered = /\[[^\]]+\]/.test(document.split("#")[0]);
    if (data !== "" && !isRecovered) return null;
    const copy = decodeFontData(readBackup(document) ?? "");
    if (!copy || !artboards.some((name) => copy.glyphs[name])) return null;
    if (encodeFontData(copy) === data) return null;
    const question = `Ductus kept a copy of the kerning, features and names of "${copy.familyName}". Do you want to use it with this document?`;
    return (await askUser("Font Data Recovered", question)) ? copy : null;
  };

  /** Goes over to the font of `document`: what it has saved, or a new one. */
  const loadFontOf = async (document: string, mayBeRenamed: boolean) => {
    if (!mayBeRenamed) await saveFont().catch(() => {});
    const { data, artboards } = await readFontDataFromIllustrator();
    const hasOurGlyphs = artboards.some((name) => projectRef.current.glyphs[name]);
    if (!(mayBeRenamed && hasOurGlyphs)) {
      const loaded = (await recovered(document, data, artboards)) ?? decodeFontData(data) ?? createBlankProject();
      projectRef.current = loaded;
      savedDataRef.current = encodeFontData(loaded);
      dispatch({ type: "LOAD_PROJECT", project: loaded });
    } else {
      savedDataRef.current = "";
    }
    documentRef.current = document;
  };

  /** Takes over a font from an MCP client and draws it, a few glyphs at a time so that Illustrator stays responsive. */
  const drawFont = async (next: typeof project, names?: string[], newDocument = false) => {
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
      const layerName = next.masters.find((m) => m.id === next.activeMasterId)?.illustratorLayerName;
      await prepareDocumentInIllustrator({ familyName: next.familyName, layerName });
      documentRef.current = (await readFontDataFromIllustrator()).document;
      projectRef.current = next;
      dispatch({ type: "COMMIT_PROJECT", project: next });
      const { unitsPerEm } = next.metrics;
      const wanted = names && new Set(names);
      const boxes = new Map(
        Object.values(next.glyphs).flatMap((g) => {
          const { contours } = getActiveGlyphLayer(next, g);
          const box = contours.length > 0 && (!wanted || wanted.has(g.name)) ? contoursBounds(contours) : null;
          return box ? [[g.name, box] as const] : [];
        })
      );
      const drawable = [...boxes.keys()].map((name) => next.glyphs[name]);
      // Read back it would be the same, and that takes far longer than drawing it
      const placed = { ...next, glyphs: { ...next.glyphs, ...Object.fromEntries(drawable.map((g) => [g.name, onArtboard(g)])) } };
      const trustArtboards = () => {
        for (const { name } of drawable) artboardKeysRef.current.set(placed.glyphs[name], TRUSTED_KEY);
        projectRef.current = placed;
        dispatch({ type: "REPLACE_PROJECT_TRANSIENT", project: placed });
      };
      // As high as the font needs; a single ornament of several ems gets a larger artboard of its own
      const highest = (by: (box: BoundingBox) => number) => [...boxes.values()].reduce((most, box) => Math.max(most, by(box)), 0);
      const above = Math.min(1.25 * unitsPerEm, highest((box) => box.yMax));
      const below = Math.min(0.6 * unitsPerEm, highest((box) => -box.yMin));
      const scale = ARTBOARD_EM / unitsPerEm;
      const rows = Math.max(1, Math.floor(CANVAS / ((Math.max(above, unitsPerEm) + Math.max(below, 0.2 * unitsPerEm)) * scale + 36)));
      const total = drawable.reduce((sum, g) => sum + getActiveGlyphLayer(next, g).advanceWidth * scale + 40, 0);
      const rowWidth = Math.min(CANVAS, Math.max(2800, (total / rows) * 1.15));
      let artboards = 0;
      for (let i = 0; i < drawable.length; i += DRAW_BATCH) {
        const batch = drawable.slice(i, i + DRAW_BATCH);
        const result = await drawGlyphsInIllustrator({
          glyphs: batch.map((g) => {
            const { advanceWidth, contours } = getActiveGlyphLayer(next, g);
            const { xMin, xMax, yMin, yMax } = boxes.get(g.name)!;
            const room = { above, below, left: xMin, right: xMax, top: yMax, bottom: -yMin, rowWidth };
            return { glyphName: g.name, advanceWidth, contours, room };
          }),
          metrics: next.metrics,
          layerName,
          isNew: newDocument,
          isLast: i + DRAW_BATCH >= drawable.length
        });
        artboards = result.artboards;
        dispatch({
          type: "SET_STATUS",
          message: `Drawing ${Math.min(i + DRAW_BATCH, drawable.length)} of ${drawable.length}`
        });
      }
      trustArtboards();
      dispatch({ type: "SET_STATUS", message: `'${next.familyName}' is on ${artboards} artboards` });
      return { drawn: drawable.length, artboards, document: documentRef.current };
    } finally {
      syncingRef.current = false;
    }
  };

  /** File > Open for fonts: into a new document, with every letter on an artboard. */
  const handleOpenFont = async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    let fileName = "";
    try {
      const picked = pickFont();
      if (!picked) return;
      ({ fileName } = picked);
      const { project: opened, warnings } = picked;
      const drawable = Object.values(opened.glyphs).filter((glyph) => getActiveGlyphLayer(opened, glyph).contours.length > 0);
      let names: string[] | undefined;
      if (drawable.length > MANY_GLYPHS) {
        const minutes = Math.max(1, Math.round(drawable.length / GLYPHS_PER_MINUTE));
        const tooMany = drawable.length > MAX_ARTBOARDS;
        const all =
          !tooMany &&
          (await askUser(
            `"${opened.familyName}" Has ${drawable.length} Glyphs`,
            `Drawing all of them takes about ${minutes} ${minutes === 1 ? "minute" : "minutes"}. Choose No to draw letters, figures and punctuation only. The other glyphs stay in the font, and get an artboard when you double-click them.`
          ));
        if (!all) names = drawable.filter(({ unicode }) => unicode !== null && isCommonCharacter(unicode)).map(({ name }) => name).slice(0, MAX_ARTBOARDS);
      }
      await drawFont(opened, names, true);
      report(`Opened '${opened.familyName}'`);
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
    else toggleDrawer("export");
  };

  const toggleAutoFit = () => {
    writeAutoFitSetting(!autoFit);
    setAutoFit(!autoFit);
    setAutoFitInIllustrator(!autoFit).catch(() => {});
  };

  const toggleStageType = () => {
    if (bottomKernOpen && stageTypeMode) {
      setStageTypeMode(false);
    } else {
      setStageTypeMode(true);
      if (!bottomKernOpen) openBottomKern();
    }
  };

  const menuActions: Record<string, () => void> = {
    stageType: toggleStageType,
    open: () => void handleOpenFont(),
    export: () => handleExport(),
    add: () => setShowAddBar(true),
    sync: () => void handleSyncFromIllustrator(),
    spacing: () => void openSpacingExtension(),
    autofit: toggleAutoFit,
    problems: () => toggleDrawer("diagnostics"),
    info: () => toggleDrawer("opentype")
  };
  const menuActionsRef = useRef(menuActions);
  menuActionsRef.current = menuActions;
  useEffect(() => onPanelMenu((id) => menuActionsRef.current[id]?.()), []);

  // Kerning, features and names are kept in the document, a moment after the last edit
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const id = window.setTimeout(() => void saveFont().catch(() => {}), SAVE_DELAY_MS);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  // Undo and redo change outlines that the artboards have, too
  const beforeHistoryRef = useRef(project);
  const lastHistoryStepsRef = useRef(state.historySteps);
  useEffect(() => {
    if (lastHistoryStepsRef.current !== state.historySteps) {
      lastHistoryStepsRef.current = state.historySteps;
      writeOutlinesBack(project, changedOutlines(beforeHistoryRef.current, project));
    }
    beforeHistoryRef.current = project;
  }, [project, state.historySteps]);

  useEffect(() => {
    if (!isRunningInIllustrator()) return;

    const activeMaster = projectRef.current.masters.find(
      (m) => m.id === projectRef.current.activeMasterId
    );
    prepareDocumentInIllustrator({
      familyName: projectRef.current.familyName,
      layerName: activeMaster?.illustratorLayerName
    })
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
      try {
        if (isWritingBack()) return;
        const { sig, document, open = [] } = await getDocumentSignatureFromIllustrator();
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
        nextAsk = Date.now() + (Date.now() - asked) * 9;
      }
    }, 1200);

    return () => {
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const byAi = (next: typeof project) => ({
      ...next,
      aiAssisted: true,
      aiTool: next.aiTool || "Ductus MCP",
      aiTimestamp: next.aiTimestamp || new Date().toISOString().slice(0, 10)
    });
    return connectMcpBridge({
      getProject: () => projectRef.current,
      setProject: (next) =>
        dispatch({ type: "COMMIT_PROJECT", project: byAi(next), message: "Synced from MCP" }),
      drawFont: (next, names) => drawFont(byAi(next), names),
      onStatusChange: (connected) => {
        setMcpConnected(connected);
        if (connected) dispatch({ type: "SET_STATUS", message: "AI client connected" });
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
      { id: "stageType", label: "Type in the Kerning Stage", disabled: !hasOpenGlyphs, checked: bottomKernOpen && stageTypeMode },
      { id: "problems", label: "Problems", checked: drawerTab === "diagnostics" },
      { id: "info", label: "Font Info", checked: drawerTab === "opentype" }
    ];
    setPanelMenu(items);
  }, [hasOpenGlyphs, autoFit, bottomKernOpen, stageTypeMode, drawerTab]);

  useEffect(() => {
    if (!hasOpenGlyphs) {
      if (leftOpen) closeLeftDrawer();
      if (
        drawerTab === "kerning" ||
        drawerTab === "outline" ||
        drawerTab === "anchors" ||
        drawerTab === "metrics" ||
        drawerTab === "proof"
      ) {
        closeDrawer();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOpenGlyphs, drawerTab, leftOpen]);

  // Keep drawer width safely bounded proportionally so neither side ever collapses too small
  useEffect(() => {
    const onResize = () => {
      const minMainW = Math.max(280, Math.round(window.innerWidth * 0.46));
      setDrawerWidth((w) => {
        const leftReserve = leftOpen ? leftWidth : 0;
        const maxW = Math.max(236, Math.min(420, window.innerWidth - minMainW - leftReserve));
        return Math.max(236, Math.min(w, maxW));
      });
      setLeftWidth((w) => {
        const rightReserve = drawerTab ? drawerWidth : 0;
        const maxW = Math.max(216, Math.min(340, window.innerWidth - minMainW - rightReserve));
        return Math.max(216, Math.min(w, maxW));
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [leftOpen, leftWidth, drawerTab, drawerWidth]);

  const baseWidthRef = useRef<number | null>(null);
  const baseHeightRef = useRef<number | null>(null);

  // Guard against Illustrator restoring an old expanded drawer width on startup,
  // and always collapse back to compact size on unload so Illustrator never caches expanded drawers.
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    if (window.innerWidth > 460) {
      resizeCepPanel(380, Math.min(window.innerHeight || 480, 520));
    }
    const onBeforeUnload = () => {
      const targetW = baseWidthRef.current ?? window.innerWidth;
      const targetH = baseHeightRef.current ?? window.innerHeight;
      if (baseWidthRef.current !== null || baseHeightRef.current !== null) {
        resizeCepPanel(targetW, targetH);
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const openBottomKern = () => {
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
      setMultiSelectedNames([]);
    });
  };

  const toggleLeftDrawer = () => {
    const currentW = Math.max(320, Math.round(window.innerWidth || 380));
    if (leftOpen) {
      const targetW = Math.max(320, currentW - leftWidth);
      resizeCepPanel(targetW, window.innerHeight);
      window.requestAnimationFrame(() => setLeftOpen(false));
    } else {
      resizeCepPanel(currentW + leftWidth, window.innerHeight);
      window.requestAnimationFrame(() => setLeftOpen(true));
    }
  };

  const closeLeftDrawer = () => {
    if (!leftOpen) return;
    const currentW = Math.max(320, Math.round(window.innerWidth || 628));
    resizeCepPanel(Math.max(320, currentW - leftWidth), window.innerHeight);
    window.requestAnimationFrame(() => setLeftOpen(false));
  };

  const handleStartLeftSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = leftWidth;
    setDraggingSplit(true);
    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const rightReserve = drawerTab ? drawerWidth : 0;
      const minMainW = Math.max(280, Math.round(window.innerWidth * 0.46));
      const maxW = Math.max(216, Math.min(340, window.innerWidth - minMainW - rightReserve));
      const nextW = Math.max(216, Math.min(maxW, Math.round(startW + dx)));
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
      }
      splitRafRef.current = window.requestAnimationFrame(() => {
        splitRafRef.current = null;
        setLeftWidth(nextW);
        if (leftDrawerRef.current) {
          void leftDrawerRef.current.offsetWidth;
        }
      });
    };
    const onUp = () => {
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
        splitRafRef.current = null;
      }
      setDraggingSplit(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const toggleBottomKern = () => {
    if (bottomKernOpen) closeBottomKern();
    else openBottomKern();
  };

  const toggleDrawer = (tab: DrawerTab) => {
    if (drawerTab === tab) {
      closeDrawer();
      return;
    }
    if (drawerTab === null) {
      const currentW = Math.max(320, Math.round(window.innerWidth || 380));
      baseWidthRef.current = currentW;
      resizeCepPanel(currentW + drawerWidth, window.innerHeight);
      window.requestAnimationFrame(() => setDrawerTab(tab));
    } else {
      setDrawerTab(tab);
    }
  };

  const closeDrawer = () => {
    if (drawerTab === null) return;
    const currentW = Math.round(window.innerWidth || 654);
    const derivedBase = Math.max(320, currentW - drawerWidth);
    const targetW =
      baseWidthRef.current !== null && Math.abs(derivedBase - baseWidthRef.current) < 24
        ? baseWidthRef.current
        : derivedBase;
    baseWidthRef.current = null;
    resizeCepPanel(targetW, window.innerHeight);
    window.requestAnimationFrame(() => setDrawerTab(null));
  };

  const handleStartSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;
    setDraggingSplit(true);
    const onMove = (ev: MouseEvent) => {
      const dx = startX - ev.clientX;
      const leftReserve = leftOpen ? leftWidth : 0;
      const minMainW = Math.max(280, Math.round(window.innerWidth * 0.46));
      const maxW = Math.max(236, Math.min(420, window.innerWidth - minMainW - leftReserve));
      const nextW = Math.max(236, Math.min(maxW, Math.round(startW + dx)));
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
      }
      splitRafRef.current = window.requestAnimationFrame(() => {
        splitRafRef.current = null;
        setDrawerWidth(nextW);
        // Force CEF Chromium compositor to re-rasterize scroll containers cleanly without horizontal smearing
        if (drawerRef.current) {
          void drawerRef.current.offsetWidth;
        }
      });
    };
    const onUp = () => {
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
        splitRafRef.current = null;
      }
      setDraggingSplit(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleMultiSelectSlot = (slot: GlyphSlot, mode: "toggle" | "range") => {
    setSelectedSlot(slot);
    setMultiSelectedNames((prev) => {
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
        setActivePairIndex(next.length - 2);
        if (!bottomKernOpen) {
          openBottomKern();
        }
      }
      return next;
    });
  };

  const handleActivateSlot = async (slot: GlyphSlot) => {
    if (multiSelectedNames.length > 0) setMultiSelectedNames([]);
    setSelectedSlot(slot);
    const existing = project.glyphs[slot.name];
    const activeMaster = project.masters.find((m) => m.id === project.activeMasterId);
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
        layerName: activeMaster?.illustratorLayerName,
        cellHeightPt: 180,
        advanceWidth,
        contours,
        ...(bounds && { room: { above: bounds.yMax, below: -bounds.yMin, left: bounds.xMin, right: bounds.xMax, top: bounds.yMax, bottom: -bounds.yMin } })
      });
      openSpacingExtension();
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
      drawn: Boolean(existing && existing.contours.length > 0)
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
      if (readAutoFitSetting()) {
        const { unitsPerEm, descender } = projectRef.current.metrics;
        await autoFitArtboardsInIllustrator({ padPt: 10, gapX: 24, unitsPerEm, descender }).catch(() => {});
      }
      const partly = partlyReadRef.current;
      const curr = partly?.base === projectRef.current ? partly.read : projectRef.current;
      const known: Record<string, string> = {};
      for (const [name, glyph] of Object.entries(curr.glyphs)) {
        const key = artboardKeysRef.current.get(glyph);
        if (key) known[name] = key;
      }
      const { artboards, pending } = await pullArtboardsFromIllustrator({
        unitsPerEm: curr.metrics.unitsPerEm,
        descender: curr.metrics.descender,
        known
      });

      const { project: synced, drawnCount, changed } = mergeArtboards(curr, artboards);
      for (const { glyphName, key } of artboards) {
        const glyph = synced.glyphs[glyphName];
        if (glyph && key) artboardKeysRef.current.set(glyph, key);
      }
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
        // Adobe's fonts folder has this very font already
        if (silent && liveFontRef.current === synced) return;
        const { hotInstallLiveFont } = await loadLiveFont();
        const liveRes = hotInstallLiveFont(synced);
        liveFontRef.current = liveRes.ok ? synced : null;
        if (!silent) {
          dispatch({
            type: "SET_STATUS",
            message: liveRes.ok
              ? `Synced ${drawnCount} glyph(s) · Live font ready`
              : `Synced ${drawnCount} glyph(s)`
          });
        }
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
      .filter((g) => g.character && g.character.trim() && glyphOutline(project, g.name).path !== "")
      .map((g) => g.character)
      .slice(0, 12)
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

  const warnings = useMemo(() => {
    const raw = auditOnce(project).filter(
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
  }, [project]);

  const handleAutoFixWarnings = () => {
    let next = project;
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
    for (const gName of fixableGlyphs) {
      next = updateActiveGlyphLayer(next, gName, (layer) => ({
        ...layer,
        advanceWidth: Math.max(0, layer.advanceWidth),
        contours: roundContours(correctDirection(addExtremes(layer.contours)))
      }));
    }
    if (fixableGlyphs.size > 0) {
      writeOutlinesBack(next, fixableGlyphs);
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

  const showOptions: MenuOption[] = useMemo(
    () =>
      UNICODE_BLOCKS.map((b, idx) => ({
        value: b.id,
        label: b.label,
        dividerBefore: idx === 2 || idx === 7 || idx === 19
      })),
    []
  );

  const activeKernSequence = useMemo(() => {
    if (stageTypeMode && stageTypedText.trim().length > 0) {
      const chars = Array.from(stageTypedText);
      const resolved: string[] = [];
      for (const ch of chars) {
        if (ch === " ") {
          resolved.push("space");
          continue;
        }
        const byChar = Object.values(project.glyphs).find((g) => g.character === ch);
        if (byChar) {
          resolved.push(byChar.name);
          continue;
        }
        const cp = ch.codePointAt(0);
        const name = cp !== undefined ? glyphNameForCodepoint(cp) : ch;
        resolved.push(name);
      }
      if (resolved.length >= 2) return resolved;
      if (resolved.length === 1) return [resolved[0], resolved[0]];
    }
    if (multiSelectedNames.length >= 2) return multiSelectedNames;
    if (kernPair) return [kernPair[0], kernPair[1]];
    const open = Object.keys(project.glyphs).filter((k) => k !== ".notdef" && k !== "space");
    if (open.length >= 2) return [open[0], open[1]];
    if (open.length === 1) return [open[0], open[0]];
    return ["A", "V"];
  }, [stageTypeMode, stageTypedText, multiSelectedNames, kernPair, project.glyphs]);

  const allGlobalPairs = useMemo<Array<[string, string]>>(() => {
    const pairs: Array<[string, string]> = [];
    const seen = new Set<string>();
    for (const p of project.kerning) {
      const k = `${p.left}|${p.right}`;
      if (!seen.has(k)) {
        seen.add(k);
        pairs.push([p.left, p.right]);
      }
    }
    const open = Object.keys(project.glyphs)
      .filter((k) => k !== ".notdef" && k !== "space")
      .sort((a, b) => a.localeCompare(b));
    for (let i = 0; i < open.length && pairs.length < 300; i++) {
      for (let j = 0; j < open.length && pairs.length < 300; j++) {
        const k = `${open[i]}|${open[j]}`;
        if (!seen.has(k)) {
          seen.add(k);
          pairs.push([open[i], open[j]]);
        }
      }
    }
    return pairs;
  }, [project.glyphs, project.kerning]);

  const handleStepGlobalPair = (dir: -1 | 1) => {
    if (allGlobalPairs.length === 0) return;
    const curL = activeKernSequence[0];
    const curR = activeKernSequence[1];
    const idx = allGlobalPairs.findIndex(([l, r]) => l === curL && r === curR);
    const nextIdx =
      idx < 0
        ? 0
        : (idx + dir + allGlobalPairs.length) % allGlobalPairs.length;
    setKernPair(allGlobalPairs[nextIdx]);
    setActivePairIndex(0);
  };

  return (
    <div className="ai-root-col">
    <div className={`ai-split-shell ${draggingSplit ? "is-dragging" : ""}`}>
      {/* LEFT-EXPANDING UNICODE DRAWER (Added Glyphs & Codepoints) */}
      {leftOpen && (
        <>
          <aside ref={leftDrawerRef} className="ai-side-drawer" style={{ width: leftWidth }}>
            <div className="ai-native-topbar ai-drawer-topbar">
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--ink-e6)" }}>
                Unicode
              </span>
              <button
                className="ai-flat-icon-btn ai-drawer-close-btn"
                onClick={closeLeftDrawer}
                title="Close"
                aria-label="Close"
              >
                <Icon name="close" width={10} />
              </button>
            </div>
            <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
              <Suspense fallback={null}>
                <UnicodeView
                  onOpenGlyph={(name, char, unicode) =>
                    handleActivateSlot({
                      name,
                      unicode,
                      char,
                      drawn: Boolean(project.glyphs[name]?.contours.length)
                    })
                  }
                />
              </Suspense>
            </div>
          </aside>
          <div
            className={`ai-drawer-resizer ${draggingSplit ? "is-dragging" : ""}`}
            onMouseDown={handleStartLeftSplitDrag}
            title="Drag to resize Unicode panel"
          />
        </>
      )}

      {/* MAIN PANEL: Pure Native Illustrator Glyphs Panel (No inner tab bar) */}
      <div className="ai-main-col">
        <header className="ai-native-topbar">
          <div className="ai-row" style={{ flex: 1, minWidth: 0 }}>
            <span style={{ color: "var(--ai-text-muted)", fontSize: 11 }}>Show:</span>
            <MenuSelect
              value={blockId}
              options={showOptions}
              onChange={setBlockId}
              width={148}
            />
            <CodepointReadout selectedSlot={selectedSlot} message={state.statusMessage} hoverListener={hoverListener} />
          </div>

          {warnings.length > 0 && (() => {
            const hasErrors = warnings.some((w) => w.severity === "error");
            const triFill = hasErrors ? "var(--ink-ff)" : "var(--ink-b4)";
            const triFg = "#2b2b2b";
            return (
            <div ref={warningsRef} className="ai-warning-wrap">
              <button
                type="button"
                className="ai-warning-trigger"
                onClick={() => setWarningsOpen((v) => !v)}
                title={hasErrors ? "View font errors & warnings" : "View font preflight warnings"}
              >
                <SeverityIcon fill={triFill} mark={triFg} width={13} height={12} />
                <span className="ai-warning-text" style={hasErrors ? { color: "var(--ink-ff)" } : undefined}>
                  {warnings.length} {hasErrors ? (warnings.length === 1 ? "Error" : "Issues") : (warnings.length === 1 ? "Warning" : "Warnings")}
                </span>
              </button>

              {warningsOpen && (
                <div className="ai-warning-popover">
                  <div className="ai-warning-list">
                    {warnings.slice(0, 12).map((w, idx) => {
                      const errCode = diagnosticErrorCode(w.code, w.severity);
                      return (
                      <button
                        key={`${w.code}-${w.glyphName ?? idx}-${idx}`}
                        type="button"
                        className="ai-warning-item"
                        onClick={() => {
                          setWarningsOpen(false);
                          if (w.glyphName && project.glyphs[w.glyphName]) {
                            dispatch({ type: "SELECT_GLYPH", name: w.glyphName });
                            focusExistingGlyphArtboardInIllustrator(w.glyphName);
                          }
                          if (drawerTab !== "diagnostics") toggleDrawer("diagnostics");
                        }}
                      >
                        <span
                          className="ai-warning-glyph ai-mono"
                          style={{
                            color: w.severity === "error" ? "var(--ink-ff)" : "var(--ink-cf)",
                            minWidth: 32
                          }}
                        >
                          {errCode}
                        </span>
                        <span className="ai-warning-msg">{w.message}</span>
                      </button>
                      );
                    })}
                  </div>
                  <div className="ai-warning-foot" style={{ justifyContent: "space-between" }}>
                    <button
                      type="button"
                      className="ai-warning-link"
                      onClick={handleAutoFixWarnings}
                    >
                      Fix All
                    </button>
                    <button
                      type="button"
                      className="ai-warning-link"
                      onClick={() => {
                        setWarningsOpen(false);
                        if (drawerTab !== "diagnostics") toggleDrawer("diagnostics");
                      }}
                    >
                      Problems Log…
                    </button>
                  </div>
                </div>
              )}
            </div>
            );
          })()}
        </header>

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
          multiSelectedNames={multiSelectedNames}
          onActivateSlot={stableActivateSlot}
          onMultiSelectSlot={stableMultiSelectSlot}
          onHoverSlot={handleHoverSlot}
        />

        {/* Clean Native Illustrator Borderless Footer (Uniform 14px Vector Icons) */}
        <ToolbarFooter>
          {/* In the order of the work: which letters, their shapes, the room between them, trying them, the font as a whole, out */}
          <button
            className={`ai-flat-icon-btn ${leftOpen ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={toggleLeftDrawer}
            title={hasOpenGlyphs ? "Unicode List (Added Glyphs)" : "Unicode List (add a glyph first)"}
            aria-label="Unicode List"
          >
            <Icon name="unicode" />
          </button>
          <button
            className={`ai-flat-icon-btn ${showAddBar ? "is-active" : ""}`}
            onClick={() => setShowAddBar((v) => !v)}
            title="Add a Character (letter, name or U+XXXX)"
            aria-label="Add Character"
          >
            <Icon name="plus" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "accents" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("accents")}
            title="Diacritics: Accented Letters from Anchors"
            aria-label="Accents"
          >
            <Icon name="accents" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "alternates" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("alternates")}
            title="Ligatures and Alternates"
            aria-label="Ligatures & Alternates"
          >
            <Icon name="alternates" />
          </button>
          <button
            className={`ai-flat-icon-btn is-group-start ${drawerTab === "outline" ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={() => toggleDrawer("outline")}
            title="Outline: Weight, Cleanup and Transform"
            aria-label="Outline"
          >
            <Icon name="outline" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "anchors" ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={() => toggleDrawer("anchors")}
            title="Anchors for Marks (top / bottom)"
            aria-label="Anchors"
          >
            <Icon name="anchors" />
          </button>
          <button
            className="ai-flat-icon-btn is-group-start"
            disabled={!hasOpenGlyphs}
            onClick={() => openSpacingExtension()}
            title="Spacing Panel (LSB / RSB / Width)"
            aria-label="Spacing"
          >
            <Icon name="spacing" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "metrics" ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={() => toggleDrawer("metrics")}
            title="Metrics: Optical Spacing and Metrics Keys"
            aria-label="Metrics"
          >
            <Icon name="metrics" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "kerning" ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={() => toggleDrawer("kerning")}
            title={hasOpenGlyphs ? "Kerning Pairs List" : "Kerning (open a glyph first)"}
            aria-label="Kerning"
          >
            <Icon name="kerning" />
          </button>
          <button
            className={`ai-flat-icon-btn ${bottomKernOpen ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={toggleBottomKern}
            title={hasOpenGlyphs ? "Toggle Bottom Kerning Panel" : "Kerning Panel (open a glyph first)"}
            aria-label="Kerning Stage"
          >
            <Icon name={bottomKernOpen ? "kernStageOpen" : "kernStage"} />
          </button>
          <button
            className={`ai-flat-icon-btn is-group-start ${bottomKernOpen && stageTypeMode ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={toggleStageType}
            title="Type in the Kerning Stage"
            aria-label="Live Type in Stage"
            data-overflow={5}
          >
            <Icon name="stageType" />
          </button>
          <button
            className="ai-flat-icon-btn"
            disabled={!hasOpenGlyphs}
            onClick={handleLiveTypeOnArtboard}
            title="Live Type on the Artboard"
            aria-label="Live Type"
          >
            <Icon name="typeTool" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "proof" ? "is-active" : ""}`}
            disabled={!hasOpenGlyphs}
            onClick={() => toggleDrawer("proof")}
            title="Proof: Text in Your Font"
            aria-label="Type Tester"
          >
            <Icon name="proof" />
          </button>
          <button
            className={`ai-flat-icon-btn is-group-start ${drawerTab === "masters" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("masters")}
            title="Masters and Variable Font"
            aria-label="Masters"
          >
            <Icon name="masters" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "ot" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("ot")}
            title="OpenType Features"
            aria-label="OpenType"
          >
            <Icon name="openType" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "opentype" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("opentype")}
            title="Metadata: Names, Credits and License"
            aria-label="Metadata"
            data-overflow={4}
          >
            <Icon name="info" />
          </button>
          <button
            className={`ai-flat-icon-btn is-group-start ${drawerTab === "diagnostics" ? "is-active" : ""}`}
            onClick={() => toggleDrawer("diagnostics")}
            title={warnings.length > 0 ? `Problems Log (${warnings.length})` : "Problems & Warnings Log"}
            aria-label="Problems Log"
            data-overflow={3}
            style={{
              marginLeft: "auto",
              ...(warnings.some((w) => w.severity === "error") && { color: "var(--ink-ff)" })
            }}
          >
            <Icon name="problems" />
          </button>
          <button
            className="ai-flat-icon-btn"
            disabled={!hasOpenGlyphs}
            onClick={handleSyncFromIllustrator}
            title="Read the Artboards Again"
            aria-label="Sync"
            data-overflow={2}
          >
            <Icon name="sync" />
          </button>
          <button className="ai-flat-icon-btn" onClick={() => void handleOpenFont()} title="Open Font…" aria-label="Open Font" data-overflow={1}>
            <Icon name="open" />
          </button>
          <button
            className={`ai-flat-icon-btn ${drawerTab === "export" ? "is-active" : ""}`}
            onClick={handleExport}
            title="Export Font…"
            aria-label="Export"
          >
            <Icon name="export" />
          </button>
        </ToolbarFooter>
      </div>

      {/* DRAGGABLE CENTER DIVIDER + RIGHT-EXPANDING NATIVE DRAWER */}
      {drawerTab && (
        <>
          <div
            className={`ai-drawer-resizer ${draggingSplit ? "is-dragging" : ""}`}
            onMouseDown={handleStartSplitDrag}
            title="Drag to resize right panel"
          />
          <aside ref={drawerRef} className="ai-side-drawer" style={{ width: drawerWidth }}>
          <div className="ai-native-topbar ai-drawer-topbar">
            <span style={{ fontSize: 11, fontWeight: 600, color: "var(--ink-e6)" }}>
              {drawerTab === "outline" && "Outline"}
              {drawerTab === "anchors" && "Anchors"}
              {drawerTab === "metrics" && "Metrics"}
              {drawerTab === "kerning" && "Kerning"}
              {drawerTab === "proof" && "Proof"}
              {drawerTab === "accents" && "Diacritics"}
              {drawerTab === "alternates" && "Ligatures"}
              {drawerTab === "masters" && "Masters"}
              {drawerTab === "ot" && "OpenType"}
              {drawerTab === "opentype" && "Metadata"}
              {drawerTab === "diagnostics" && "Problems"}
              {drawerTab === "export" && "Export"}
            </span>
            <button
              className="ai-flat-icon-btn ai-drawer-close-btn"
              onClick={closeDrawer}
              title="Close"
              aria-label="Close"
            >
              <Icon name="close" width={10} />
            </button>
          </div>

          <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
            <Suspense fallback={null}>
              {drawerTab === "outline" && <OutlineView />}
              {drawerTab === "anchors" && <AnchorsView />}
              {drawerTab === "metrics" && <MetricsView />}
              {drawerTab === "kerning" && (
                <KerningView
                  selectedSequence={multiSelectedNames}
                  onSelectPair={(left, right) => {
                    if (multiSelectedNames.length >= 2) {
                      const idx = multiSelectedNames.findIndex(
                        (n, i) => n === left && multiSelectedNames[i + 1] === right
                      );
                      if (idx >= 0) setActivePairIndex(idx);
                    } else {
                      setKernPair([left, right]);
                      setActivePairIndex(0);
                    }
                  }}
                />
              )}
              {drawerTab === "proof" && <ProofView />}
              {drawerTab === "accents" && (
                <AccentsView
                  onOpenGlyph={(name, char, unicode) =>
                    handleActivateSlot({
                      name,
                      unicode,
                      char,
                      drawn: Boolean(project.glyphs[name]?.contours.length)
                    })
                  }
                />
              )}
              {drawerTab === "alternates" && (
                <AlternatesView
                  onOpenGlyph={(name, char, unicode) =>
                    handleActivateSlot({
                      name,
                      unicode,
                      char,
                      drawn: Boolean(project.glyphs[name]?.contours.length)
                    })
                  }
                />
              )}
              {drawerTab === "masters" && <MastersView />}
              {drawerTab === "ot" && <OpenTypeView />}
              {drawerTab === "opentype" && <FeaturesView />}
              {drawerTab === "diagnostics" && (
                <DiagnosticsView
                  onSelectGlyph={(name) => {
                    dispatch({ type: "SELECT_GLYPH", name });
                    focusExistingGlyphArtboardInIllustrator(name);
                  }}
                />
              )}
              {drawerTab === "export" && (
                <ExportView
                  mcpConnected={mcpConnected}
                  onSelectGlyph={(name) => {
                    const g = project.glyphs[name];
                    if (g) {
                      handleActivateSlot({
                        name: g.name,
                        unicode: g.unicode,
                        char: g.character ?? g.name,
                        drawn: g.contours.length > 0
                      });
                    }
                  }}
                />
              )}
            </Suspense>
          </div>
          </aside>
        </>
      )}
    </div>

    {/* BOTTOM-EXPANDING INTERACTIVE KERNING STAGE (Never opens a separate Illustrator artboard) */}
    {bottomKernOpen && (
      <Suspense fallback={null}>
        <KerningStage
          sequence={activeKernSequence}
          activePairIndex={activePairIndex}
          typeMode={stageTypeMode}
          typedText={stageTypedText}
          onChangeTypedText={(t) => {
            setStageTypedText(t);
            setActivePairIndex(0);
          }}
          onToggleTypeMode={() => setStageTypeMode((v) => !v)}
          onSelectPairIndex={setActivePairIndex}
          onStepGlobalPair={handleStepGlobalPair}
          onClearSequence={() => {
            setMultiSelectedNames([]);
            setStageTypedText("");
          }}
          onClose={() => {
            setStageTypeMode(false);
            closeBottomKern();
          }}
        />
      </Suspense>
    )}
    </div>
  );
}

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
      ) : (
        <StudioShell />
      )}
    </StudioProvider>
  );
}
