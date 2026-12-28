import { defaultMasterId, sortedStyles } from "@ductus/font-engine";
import { useState } from "react";
import { HintingEditor } from "../components/HintingEditor";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { askUser, reasonOf, showAlert } from "../lib/alert";
import type { PanelActions } from "../panels";
import { useStudio } from "../state/project-store";
import { AxesTab } from "./masters/AxesTab";
import { HintingTools } from "./masters/HintingTools";
import { MasterTab, MasterTools, type Commit } from "./masters/MasterTab";
import { NewMaster, withMaster } from "./masters/NewMaster";
import type { Place } from "./masters/places";
import { StylesTab, StylesTools } from "./masters/StylesTab";
import { useStylePreview, useStyles } from "./masters/use-styles";

const TABS = [["master", "Master"], ["axes", "Axes"], ["styles", "Styles"], ["hinting", "Hinting"]] as const;
type Tab = (typeof TABS)[number][0];

const ADD = "__add__";

/** The masters of the font, with their axes, styles and hints. */
export function MastersView({ onMaster }: { onMaster: PanelActions["master"] }) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const { axes, masters } = project;
  const master = masters.find(({ id }) => id === project.activeMasterId) ?? masters.find(({ id }) => id === defaultMasterId(project)) ?? masters[0];

  const [tab, setTab] = useState<Tab>("master");
  const [isAdding, setAdding] = useState(false);
  const [slantsLetters, setSlantsLetters] = useState(true);
  const [showsPreview, setShowsPreview] = useState(true);

  const commit: Commit = (next, message, isDrawnAnew = false) => {
    if (next === project) return;
    dispatch({ type: "COMMIT_PROJECT", project: next, message });
    if (isDrawnAnew) onMaster("redraw", next.activeMasterId);
  };
  const styles = useStyles(project, commit);
  useStylePreview(project, selectedGlyphName, styles.at, tab === "styles" && showsPreview);

  const createMaster = (wanted: Place, source: string) => {
    try {
      const added = withMaster(project, wanted, source);
      commit(added.project, `Added ${added.project.masters.at(-1)!.name}`);
      onMaster("show", added.masterId);
      setAdding(false);
      setTab("master");
    } catch (error) {
      void showAlert("The Master Cannot Be Added", reasonOf(error));
    }
  };
  const deleteMaster = async () => {
    if (await askUser(`Delete ${master.name}?`, "Its letters and its kerning are deleted, with the layer it has in the document.")) onMaster("delete", master.id);
  };

  const masterOptions: MenuOption[] = [...sortedStyles(masters).map(({ id, name }) => ({ value: id, label: name || id })), { value: ADD, label: "New Master…", dividerBefore: true }];
  const chooseMaster = (id: string) => {
    setAdding(id === ADD);
    if (id !== ADD && id !== project.activeMasterId) onMaster("show", id);
  };
  const common = { project, master, commit };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="ai-char-panel" style={{ flexShrink: 0, paddingBottom: 0 }}>
        <MenuSelect className="ai-menu-select--char" width="100%" value={isAdding ? ADD : master.id} options={masterOptions} onChange={chooseMaster} />
        {!isAdding && (
          <div className="ai-subtabs" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={`ai-subtab ${tab === id ? "is-active" : ""}`} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {isAdding ? (
        <NewMaster project={project} onCancel={() => setAdding(false)} onAdd={createMaster} />
      ) : (
        <>
          {tab === "master" && <MasterTab {...common} slantsLetters={slantsLetters} />}
          {tab === "axes" && <AxesTab project={project} commit={commit} />}
          {tab === "styles" && <StylesTab project={project} styles={styles} />}
          {tab === "hinting" && <HintingEditor project={project} master={master} onChange={commit} />}
          <ToolbarFooter>
            {tab === "styles" ? (
              <StylesTools styles={styles} hasAxes={axes.length > 0} showsPreview={showsPreview} onTogglePreview={() => setShowsPreview((v) => !v)} />
            ) : tab === "hinting" ? (
              <HintingTools {...common} />
            ) : (
              <MasterTools {...common} slantsLetters={slantsLetters} onToggleSlanting={() => setSlantsLetters((v) => !v)} onAdd={() => setAdding(true)} onDelete={() => void deleteMaster()} />
            )}
          </ToolbarFooter>
        </>
      )}
    </div>
  );
}
