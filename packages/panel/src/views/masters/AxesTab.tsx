import { addAxis, removeAxis, setAxis, STANDARD_AXES } from "@ductus/font-engine";
import type { DesignAxis, FontProject } from "@ductus/shared";
import { Icon } from "../../components/Icons";
import { MenuSelect } from "../../components/MenuSelect";
import { NumberInput } from "../../components/NumberInput";
import { askUser, showAlert } from "../../lib/alert";
import { useStableCallback } from "../../lib/use-stable-callback";
import type { Commit } from "./MasterTab";

const ENDS = ["min", "default", "max"] as const;

/** The axes of a variable font, and how far each goes. */
export function AxesTab({ project, commit }: { project: FontProject; commit: Commit }) {
  const { axes, masters } = project;
  const missing = STANDARD_AXES.filter(({ tag }) => !axes.some((axis) => axis.tag === tag));

  // The font may have changed while the question was open
  const remove = useStableCallback((axis: DesignAxis) => commit(removeAxis(project, axis.tag), `Deleted ${axis.name}`));
  const deleteAxis = async (axis: DesignAxis) => {
    const gone = masters.filter(({ location }) => (location[axis.tag] ?? axis.default) !== axis.default);
    const question = gone.length > 0 ? `The masters that it leads to are deleted with it: ${gone.map(({ name }) => name).join(", ")}.` : "No master is deleted.";
    if (!(await askUser(`Delete the Axis ${axis.name}?`, question))) return;
    const shown = gone.find(({ id }) => id === project.activeMasterId);
    if (shown) await showAlert("Choose Another Master First", `${shown.name} is on the artboards, and would be deleted with the axis.`, false);
    else remove(axis);
  };

  return (
    <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
      {axes.length > 0 && (
        <div className="ai-axis-row ai-axis-head">
          <span />
          <span>Min</span>
          <span>Default</span>
          <span>Max</span>
          <span />
        </div>
      )}
      {axes.map((axis) => (
        <div key={axis.tag} className="ai-axis-row">
          <span className="ai-axis-name" title={`${axis.name} (${axis.tag})`}>
            {axis.name}
          </span>
          {ENDS.map((end) => (
            <NumberInput key={end} title={`${axis.name}: ${end}`} value={axis[end]} onCommit={(value) => commit(setAxis(project, axis.tag, { [end]: value }), `${axis.name}: ${value}`)} />
          ))}
          <button type="button" className="ai-flat-icon-btn" title={`Delete ${axis.name}`} aria-label={`Delete ${axis.name}`} onClick={() => void deleteAxis(axis)}>
            <Icon name="trash" />
          </button>
        </div>
      ))}
      {missing.length > 0 && (
        <MenuSelect
          className="ai-menu-select--char"
          width="100%"
          value=""
          options={[{ value: "", label: "Add Axis" }, ...missing.map(({ tag, name }, i) => ({ value: tag, label: name, dividerBefore: i === 0 }))]}
          onChange={(tag) => tag && commit(addAxis(project, tag), tag)}
        />
      )}
    </div>
  );
}
