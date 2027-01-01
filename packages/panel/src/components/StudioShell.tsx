import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasOutline } from "@ductus/font-engine";
import { askUser, messageOf, showAlert } from "../lib/alert";
import { isRunningInIllustrator, openExportExtension, readAutoFitSetting, writeAutoFitSetting } from "../lib/cep";
import { focusExistingGlyphArtboardInIllustrator, setAutoFitInIllustrator } from "../lib/illustrator";
import { handOver, takeBack, wasTakenOver } from "../lib/handover";
import { tellKernMaster } from "../lib/kern-master";
import { slotOf, withGlyphFor } from "../lib/new-glyph";
import { useFindings } from "../lib/outlines";
import { hasMoreLetters, nextLetters } from "../lib/letters";
import { onPanelMessage, tellPanels, type PanelMessage } from "../lib/panel-messages";
import { openPanel, watchOpenedPanels } from "../lib/panel-window";
import { useShellMenu, type ShellCommand } from "../lib/shell-menu";
import { answerAboutWindow, openAbout } from "../lib/about-window";
import { checkForUpdates, dismissUpdate, watchReleases, type ReleaseNote } from "../lib/updates";
import { UpdateCard } from "./UpdateCard";
import { useBottomStage } from "../lib/use-bottom-stage";
import { showInStage, tellStageMode } from "../lib/stage-mode";
import { SIDES, useDrawers } from "../lib/use-drawers";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { useStableCallback } from "../lib/use-stable-callback";
import { useStageSequence } from "../lib/use-stage-sequence";
import { countOpenNotes } from "../lib/reviews";
import { warningsOf } from "../lib/warnings";
import { isPanelView, loadPanels, panelOf, type PanelActions } from "../panels";
import type { FontFaceSummary } from "@ductus/font-engine";
import { CollectionPickerDialog } from "./CollectionPickerDialog";
import { openFontFile } from "../session/open-font";
import { useArtboardSession } from "../session/use-artboard-session";
import { isDrawn, useStudio } from "../state/project-store";
import { GlyphsView, type GlyphSlot } from "../views/GlyphsView";
import { ENTIRE_FONT } from "../data/unicode-blocks";
import { AddCharacterBar } from "./AddCharacterBar";
import type { HoverListener } from "./CodepointReadout";
import { StatusNotice } from "./StatusNotice";
import { Icon } from "./Icons";
import { PanelBar } from "./PanelBar";
import { SideDrawer } from "./SideDrawer";
import { TopBar } from "./TopBar";

const ExportView = lazy(() => import("../views/ExportView").then((m) => ({ default: m.ExportView })));
const BottomStage = lazy(() => import("./BottomStage").then((m) => ({ default: m.BottomStage })));

const FIRST_SLOT: GlyphSlot = { name: "A", unicode: 0x0041, char: "A", drawn: true };
/** So long the export window may take to open. While it is open this panel stands still, and looks after that. */
const EXPORT_OPENS_MS = 8000;
/** After the panel has come up. */
const LOAD_PANELS_AFTER_MS = 1000;
/** For an edit in another panel to arrive before the masters change. */
const EDIT_ARRIVES_MS = 60;

/** The main panel: the sheet of letters, with a drawer at each side and the kerning stage below. */
export function StudioShell() {
  const { state, dispatch } = useStudio();
  const { project } = state;
  useIllustratorTheme();
  const { session, files } = useArtboardSession(state, dispatch);
  const { report } = session;

  const [blockId, setBlockId] = useState(ENTIRE_FONT);
  const [news, setNews] = useState<ReleaseNote | null>(null);
  useEffect(() => (isRunningInIllustrator() ? watchReleases(setNews) : undefined), []);
  useEffect(() => answerAboutWindow(), []);
  const [isExporting, setExporting] = useState(false);
  const [collectionChoice, setCollectionChoice] = useState<{ fileName: string; faces: readonly FontFaceSummary[]; resolve: (index: number | null) => void } | null>(null);
  const chooseCollectionFont = useStableCallback(
    (fileName: string, faces: readonly FontFaceSummary[]) =>
      new Promise<number | null>((resolve) => setCollectionChoice({ fileName, faces, resolve }))
  );
  const [isAdding, setAdding] = useState(false);
  const [addedText, setAddedText] = useState("");
  const [isFitting, setFitting] = useState(readAutoFitSetting);
  const [selectedSlot, setSelectedSlot] = useState<GlyphSlot | null>(FIRST_SLOT);
  const hoverListener = useRef<HoverListener | null>(null);
  const handleHoverSlot = useCallback((slot: GlyphSlot | null) => hoverListener.current?.(slot), []);

  const drawers = useDrawers((view) => (view === "unicode" ? "left" : "right"));
  const sequence = useStageSequence(project);
  const { chosenNames, setChosenNames } = sequence;
  const stage = useBottomStage(drawers, () => setChosenNames([]));
  const isTypingInStage = stage.isOpen && sequence.isTyping;

  const { findings } = useFindings(project, state.openedFonts);
  const warnings = useMemo(() => findings ? warningsOf(findings) : [], [findings]);
  const openNotes = useMemo(() => countOpenNotes(project), [project.glyphs]);
  const hasLetters = useMemo(() => Object.keys(project.glyphs).some((name) => name !== ".notdef" && name !== "space"), [project.glyphs]);

  // Drawers that say nothing about a font without letters close
  const { open: openDrawers } = drawers;
  const closeDrawer = useStableCallback(drawers.close);
  useEffect(() => {
    if (hasLetters) return;
    for (const side of SIDES) {
      const view = openDrawers[side];
      if (view && !panelOf(view).worksWithoutGlyphs) closeDrawer(side);
    }
  }, [hasLetters, openDrawers, closeDrawer]);

  const openStage = () => (drawers.isStageOut ? openPanel("stage") : stage.open());
  const toggleStage = () => (stage.isOpen ? stage.close() : openStage());
  const toggleTyping = () => {
    showInStage("kerning");
    sequence.setTyping(!isTypingInStage);
    if (!stage.isOpen) openStage();
  };

  const handleMultiSelectSlot = useStableCallback((slot: GlyphSlot, mode: "toggle" | "range") => {
    setSelectedSlot(slot);
    if (sequence.chooseNext(slot.name, selectedSlot?.name, mode).length >= 2 && !stage.isOpen) openStage();
  });

  /** Goes to the artboard of a letter, and makes one if there is none. */
  const activateSlot = async (slot: GlyphSlot) => {
    if (chosenNames.length > 0) setChosenNames([]);
    setSelectedSlot(slot);
    if (!project.glyphs[slot.name]) dispatch({ type: "COMMIT_PROJECT", project: withGlyphFor(slot, project) });
    dispatch({ type: "SELECT_GLYPH", name: slot.name });
    if (!isRunningInIllustrator()) return report(`Selected '${slot.name}'`);
    try {
      const { action, putAway, reason } = await session.openArtboard(slot, project);
      if (action === "full") return void showAlert(`'${slot.name}' Has No Artboard`, `${reason}. The glyph is in the font, and can be spaced and kerned without one.`, false);
      openPanel("spacing");
      report(action !== "created" ? `Artboard '${slot.name}'` : putAway.length > 0 ? `Artboard '${slot.name}' created. ${putAway.join(", ")} made room and stays in the font` : `Artboard '${slot.name}' created`);
    } catch (error) {
      report(messageOf(error));
    }
  };
  const handleActivateSlot = useStableCallback((slot: GlyphSlot) => void activateSlot(slot));

  const addCharacter = () => {
    const text = addedText.trim();
    if (!text) return;
    const slot = slotOf(text, project);
    const existing = project.glyphs[slot.name];
    setAddedText("");
    setAdding(false);
    void activateSlot({ ...slot, drawn: Boolean(existing && isDrawn(project, existing)) });
  };

  const openExportWindow = () => {
    const sayWhy = () => {
      takeBack();
      void showAlert("The Export Window Did Not Open", "Illustrator has not opened it. Close other windows of Illustrator that wait for an answer, and choose Export Font… again. If that does not help, quit Illustrator and open it again. The font is as it was.");
    };
    if (!openExportExtension()) return sayWhy();
    window.setTimeout(() => wasTakenOver() || sayWhy(), EXPORT_OPENS_MS);
  };
  const exportFont = () => {
    if (!hasLetters) return void showAlert("There Is Nothing to Export", "Draw a letter on an artboard first, or open a font.", false);
    if (!handOver(session.font) && isRunningInIllustrator()) {
      return void showAlert("The Font Cannot Be Exported Now", "Ductus could not leave it for the export window in its folder Ductus/Temporary. The disk may be full, or the folder may belong to another account.");
    }
    // Not before the click is over: the panel stands still while the dialog is open
    if (isRunningInIllustrator()) window.setTimeout(openExportWindow, 0);
    else setExporting(true);
  };

  const toggleFitting = () => {
    writeAutoFitSetting(!isFitting);
    setFitting(!isFitting);
    setAutoFitInIllustrator(!isFitting).catch(() => {});
  };

  const hasOthers = useMemo(() => isRunningInIllustrator() && hasMoreLetters(project), [project]);
  const checks: [ShellCommand, boolean][] = [
    ["autofit", isFitting],
    ["stageType", isTypingInStage],
    ["languages", drawers.sideOf("languages") !== null],
    ["problems", drawers.sideOf("problems") !== null],
    ["notes", drawers.sideOf("notes") !== null],
    ["info", drawers.sideOf("info") !== null]
  ];
  useShellMenu(
    { hasLetters, hasMoreLetters: hasOthers, checked: checks.flatMap(([command, isOn]) => (isOn ? [command] : [])) },
    {
      open: () => void openFontFile(session, chooseCollectionFont),
      openProject: () => void files.open(),
      saveProject: () => void files.save(),
      saveProjectAs: () => void files.save(true),
      openVersion: () => void files.openVersion(),
      recoverProject: () => void files.openRecovered(),
      export: exportFont,
      add: () => setAdding(true),
      sync: () => void session.sync(),
      nextLetters: () => void session.changeLetters(nextLetters(session.font)),
      arrange: () => void session.arrange(),
      autofit: toggleFitting,
      spacing: () => openPanel("spacing"),
      stageType: toggleTyping,
      languages: () => drawers.toggle("languages"),
      problems: () => drawers.toggle("problems"),
      notes: () => drawers.toggle("notes"),
      info: () => drawers.toggle("info"),
      removeLiveFonts: () => {
        void (async () => {
          const { listDuctusLiveFonts, removeAllDuctusLiveFonts } = await import("../lib/live-font");
          const files = listDuctusLiveFonts();
          if (files.length === 0) return session.report("No live fonts to remove");
          const label = files.length === 1 ? "1 live font" : `${files.length} live fonts`;
          if (!(await askUser(`Remove ${label}?`, "Documents that use a live font will ask for a replacement until you reopen them."))) return;
          const { removed, skipped } = removeAllDuctusLiveFonts();
          session.report(skipped > 0 ? `Removed ${removed} live font(s); ${skipped} in use` : `Removed ${removed} live font(s)`);
        })();
      },
      about: () => openAbout(),
      updates: () => void checkForUpdates()
    }
  );

  const actions: PanelActions = {
    openGlyph: (name, char, unicode) => void activateSlot({ name, unicode, char, drawn: Boolean(project.glyphs[name] && hasOutline(project.glyphs[name])) }),
    showGlyph: (name) => {
      const glyph = project.glyphs[name];
      setExporting(false);
      setSelectedSlot({ name, unicode: glyph?.unicode ?? null, char: glyph?.character ?? name, drawn: Boolean(glyph && hasOutline(glyph)) });
      dispatch({ type: "SELECT_GLYPH", name });
      focusExistingGlyphArtboardInIllustrator(name);
    },
    selectPair: (left, right) => {
      sequence.showPair(left, right);
      // The stage may be a panel of its own
      tellPanels({ type: "selectPair", left, right });
    },
    openHinting: () => {
      showInStage("hinting");
      openStage();
    },
    // After the edit that may have made it
    master: (action, masterId) =>
      void window.setTimeout(() => void (action === "delete" ? session.deleteMaster(masterId) : session.showMaster(masterId, action === "redraw")), EDIT_ARRIVES_MS),
    exportFont: () => exportFont(),
    chosenNames
  };

  // Panels that stand on their own ask here for what only this one does
  const onMessage = useStableCallback((message: PanelMessage) => {
    switch (message.type) {
      case "openGlyph":
        return actions.openGlyph(message.name, message.character, message.unicode);
      case "selectPair":
        return sequence.showPair(message.left, message.right);
      case "exportFont":
        return exportFont();
      case "showGlyph":
        return actions.showGlyph(message.name);
      case "fontInfo":
        return dispatch({ type: "PATCH_PROJECT", fields: message.fields });
      case "openStage":
        return void openStage();
      case "master":
        return actions.master(message.action, message.masterId);
      case "opened": {
        tellPanels({ type: "choose", names: chosenNames });
        const [left, right] = sequence.sequence.slice(sequence.pairIndex);
        if (chosenNames.length < 2 && right) tellPanels({ type: "selectPair", left, right });
        tellStageMode();
        return tellKernMaster();
      }
      case "dock":
        if (message.view === "stage") {
          drawers.dockStage();
          stage.open();
        } else if (isPanelView(message.view)) drawers.dock(message.view);
    }
  });
  useEffect(() => onPanelMessage(onMessage), [onMessage]);
  useEffect(() => tellPanels({ type: "choose", names: chosenNames }), [chosenNames]);
  useEffect(() => watchOpenedPanels(), []);
  useEffect(() => {
    const timer = window.setTimeout(loadPanels, LOAD_PANELS_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const drawerOnly = drawers.compact && (isExporting || drawers.open.left !== null || drawers.open.right !== null);
  return (
    <div className="ai-root-col">
      <StatusNotice />
      {news && (
        <UpdateCard
          note={news}
          onUpdate={() => void checkForUpdates()}
          onDetails={() => openAbout("news", news.version)}
          onClose={() => {
            dismissUpdate(news.version);
            setNews(null);
          }}
        />
      )}
      <div className={`ai-split-shell ${drawers.resizing ? "is-dragging" : ""} ${drawerOnly ? "is-drawer-only" : ""}`}>
        {!(isExporting && drawers.compact) && <SideDrawer side="left" drawers={drawers} actions={actions} />}

        <div className="ai-main-col">
          <TopBar
            glyphs={project.glyphs}
            blockId={blockId}
            onChangeBlock={setBlockId}
            selectedSlot={selectedSlot}
            chosenNames={chosenNames}
            onChosenDeleted={() => setChosenNames([])}
            hoverListener={hoverListener}
            warnings={warnings}
            onShowProblems={() => drawers.show("problems")}
          />
          {isAdding && <AddCharacterBar text={addedText} onChange={setAddedText} onAdd={addCharacter} onClose={() => setAdding(false)} />}
          <GlyphsView
            blockId={blockId}
            search={addedText}
            selectedSlot={selectedSlot}
            multiSelectedNames={chosenNames}
            onActivateSlot={handleActivateSlot}
            onMultiSelectSlot={handleMultiSelectSlot}
            onHoverSlot={handleHoverSlot}
          />
          <PanelBar
            drawers={drawers}
            hasLetters={hasLetters}
            warnings={warnings}
            openNotes={openNotes}
            isAdding={isAdding}
            isExporting={isExporting}
            isStageOpen={stage.isOpen}
            isTypingInStage={isTypingInStage}
            onToggleAdding={() => setAdding((v) => !v)}
            onToggleStage={toggleStage}
            onToggleTyping={toggleTyping}
            onTypeOnArtboard={() => void session.liveFont.typeOnArtboard(project)}
            onSync={() => void session.sync()}
            onOpenFont={() => void openFontFile(session, chooseCollectionFont)}
            onExport={exportFont}
          />
        </div>

        {isExporting ? (
          // Illustrator has a dialog for it; this is for the browser
          <aside className="ai-side-drawer" style={{ width: 274 }} aria-label="Export">
            <div className="ai-native-topbar ai-drawer-topbar">
              <span className="ai-drawer-title">Export</span>
              <button className="ai-flat-icon-btn ai-drawer-close-btn" onClick={() => setExporting(false)} title="Close" aria-label="Close">
                <Icon name="close" width={10} />
              </button>
            </div>
            <div className="ai-main" style={{ borderTop: "none", borderBottom: "none" }}>
              <Suspense fallback={null}>
                <ExportView onShowGlyph={actions.showGlyph} />
              </Suspense>
            </div>
          </aside>
        ) : (
          <SideDrawer side="right" drawers={drawers} actions={actions} />
        )}
      </div>

      {stage.isOpen && (
        <Suspense fallback={null}>
          <BottomStage
            sequence={sequence.sequence}
            activePairIndex={sequence.pairIndex}
            typeMode={sequence.isTyping}
            typedText={sequence.typedText}
            onChangeTypedText={(text) => {
              sequence.setTypedText(text);
              sequence.setPairIndex(0);
            }}
            onToggleTypeMode={() => sequence.setTyping((typing) => !typing)}
            onSelectPairIndex={sequence.setPairIndex}
            onStepGlobalPair={sequence.stepPair}
            onClearSequence={() => {
              setChosenNames([]);
              sequence.setTypedText("");
            }}
            onDetach={() => {
              stage.close();
              drawers.detach("stage");
            }}
            onClose={() => {
              sequence.setTyping(false);
              stage.close();
            }}
          />
        </Suspense>
      )}
      {collectionChoice && (
        <CollectionPickerDialog
          fileName={collectionChoice.fileName}
          faces={collectionChoice.faces}
          onChoose={(index) => {
            const { resolve } = collectionChoice;
            setCollectionChoice(null);
            resolve(index);
          }}
        />
      )}
    </div>
  );
}
