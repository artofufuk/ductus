import { defaultMasterId, sortedStyles } from "@ductus/font-engine";
import { useState } from "react";
import { Disclosure } from "../components/Disclosure";
import { Icon } from "../components/Icons";
import { MenuSelect, type MenuOption } from "../components/MenuSelect";
import { ToolbarFooter } from "../components/ToolbarFooter";
import { askUser, reasonOf, showAlert } from "../lib/alert";
import type { PanelActions } from "../panels";
import { useStudio } from "../state/project-store";
import { AxisFields } from "./masters/AxisFields";
import { HeightFields, MasterFields, MasterTools, type Commit } from "./masters/MasterTab";
import { NameInput } from "./masters/NameInput";
import { NewMaster, withMaster } from "./masters/NewMaster";
import type { Place } from "./masters/places";
import { StyleList, StyleTools } from "./masters/StyleList";
import { useStylePreview, useStyles } from "./masters/use-styles";

const ADD = "__add__";
const counted = (count: number, one: string, many: string) => (count === 0 ? "None" : `${count} ${count === 1 ? one : many}`);

/** The family, the master that is worked on, and below them the axes and styles of the font. */
export function MastersView({ onMaster, onOpenHinting }: { onMaster: PanelActions["master"]; onOpenHinting: () => void }) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const { axes, masters } = project;
  const master = masters.find(({ id }) => id === project.activeMasterId) ?? masters.find(({ id }) => id === defaultMasterId(project)) ?? masters[0];

  const [isAdding, setAdding] = useState(false);
  const [showsStyles, setShowsStyles] = useState(false);
  const [showsPreview, setShowsPreview] = useState(true);

  const commit: Commit = (next, message, isDrawnAnew = false) => {
    if (next === project) return;
    dispatch({ type: "COMMIT_PROJECT", project: next, message });
    if (isDrawnAnew) onMaster("redraw", next.activeMasterId);
  };
  const styles = useStyles(project, commit);
  useStylePreview(project, selectedGlyphName, styles.at, showsStyles && showsPreview && !isAdding);

  const createMaster = (wanted: Place, source: string) => {
    try {
      const added = withMaster(project, wanted, source);
      commit(added.project, `Added ${added.project.masters.at(-1)!.name}`);
      onMaster("show", added.masterId);
      setAdding(false);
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
        <NameInput title="Font Family" value={project.familyName} onCommit={(familyName) => commit({ ...project, familyName }, familyName)} />
        <MenuSelect className="ai-menu-select--char" width="100%" value={isAdding ? ADD : master.id} options={masterOptions} onChange={chooseMaster} />
      </div>

      {isAdding ? (
        <NewMaster project={project} onCancel={() => setAdding(false)} onAdd={createMaster} />
      ) : (
        <>
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
            <div className="ai-char-panel">
              <MasterFields {...common} onAddSlanted={(place) => createMaster(place, `draft:${master.id}`)} />
            </div>
            <Disclosure title="Heights" isOpenAtFirst>
              <HeightFields {...common} />
            </Disclosure>
            <Disclosure title="Axes" note={axes.length === 0 ? "None" : axes.map(({ name }) => name).join(", ")}>
              <AxisFields project={project} commit={commit} />
            </Disclosure>
            <Disclosure title="Styles" note={counted(styles.styles.length, "style", "styles")} onToggle={setShowsStyles}>
              <StyleList project={project} styles={styles} />
              <div className="ai-section-tools">
                <StyleTools styles={styles} hasAxes={axes.length > 0} showsPreview={showsPreview} onTogglePreview={() => setShowsPreview((v) => !v)} />
              </div>
            </Disclosure>
          </div>
          <ToolbarFooter>
            <button type="button" className="ai-flat-icon-btn" title="Hinting, in the Stage below the Letters" aria-label="Hinting" onClick={onOpenHinting}>
              <Icon name="hinting" />
            </button>
            <MasterTools {...common} onAdd={() => setAdding(true)} onDelete={() => void deleteMaster()} />
          </ToolbarFooter>
        </>
      )}
    </div>
  );
}
