import { lazy, Suspense, useEffect, useRef } from "react";
import { StatusNotice } from "../components/StatusNotice";
import { focusExistingGlyphArtboardInIllustrator } from "../lib/illustrator";
import { onPanelMenu, setPanelMenu } from "../lib/panel-menu";
import { onPanelMessage, tellPanels } from "../lib/panel-messages";
import { settlePanel } from "../lib/panel-window";
import { useIllustratorTheme } from "../lib/use-illustrator-theme";
import { showInStage } from "../lib/stage-mode";
import { useStageSequence } from "../lib/use-stage-sequence";
import { PanelContent, type PanelActions, type PanelView } from "../panels";
import { BROADCAST_INTERVAL_MS, useStudio } from "../state/project-store";

const BottomStage = lazy(() => import("../components/BottomStage").then((m) => ({ default: m.BottomStage })));

const closePanel = () => {
  if (window.__adobe_cep__) window.__adobe_cep__.closeExtension?.();
  else window.close();
};

/** A view of the main panel, or its kerning stage, as a panel of its own. Artboards are the main panel's business, so that is asked. */
export function DetachedPanel({ view }: { view: PanelView | "stage" }) {
  const { state, dispatch } = useStudio();
  useIllustratorTheme();
  const stage = useStageSequence(state.project);
  const stageRef = useRef(stage);
  stageRef.current = stage;

  useEffect(() => settlePanel(view), [view]);

  useEffect(() => {
    const dock = () => {
      tellPanels({ type: "dock", view });
      closePanel();
    };
    setPanelMenu([{ id: "dock", label: "Dock in Ductus" }]);
    return onPanelMenu((id) => id === "dock" && dock());
  }, [view]);

  useEffect(
    () =>
      onPanelMessage((message) => {
        if (message.type === "selectPair") stageRef.current.showPair(message.left, message.right);
        if (message.type === "choose") {
          stageRef.current.setChosenNames(message.names);
          stageRef.current.setPairIndex(Math.max(0, message.names.length - 2));
        }
      }),
    []
  );

  if (view === "stage") {
    return (
      <div className="ai-root-col is-stage-only">
        <Suspense fallback={null}>
          <BottomStage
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
            onClearSequence={() => stage.setTypedText("")}
          />
        </Suspense>
      </div>
    );
  }

  const actions: PanelActions = {
    // The glyph may be new, and has to be there first
    openGlyph: (name, character, unicode) => void window.setTimeout(() => tellPanels({ type: "openGlyph", name, character, unicode }), BROADCAST_INTERVAL_MS + 100),
    selectPair: (left, right) => tellPanels({ type: "selectPair", left, right }),
    openHinting: () => {
      showInStage("hinting");
      tellPanels({ type: "openStage" });
    },
    // The last edit has to be in the font that is exported
    exportFont: () => void window.setTimeout(() => tellPanels({ type: "exportFont" }), BROADCAST_INTERVAL_MS + 100),
    chosenNames: stage.chosenNames,
    // The master may be new, too
    master: (action, masterId) => void window.setTimeout(() => tellPanels({ type: "master", action, masterId }), BROADCAST_INTERVAL_MS + 100),
    showGlyph: (name) => {
      dispatch({ type: "SELECT_GLYPH", name });
      void focusExistingGlyphArtboardInIllustrator(name);
    }
  };
  return (
    <div className="ai-root-col">
      <StatusNotice />
      <PanelContent view={view} actions={actions} />
    </div>
  );
}
