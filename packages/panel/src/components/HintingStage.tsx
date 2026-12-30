import type { FontProject } from "@ductus/shared";
import { useKernMaster } from "../lib/kern-master";
import { showInStage } from "../lib/stage-mode";
import { useStudio } from "../state/project-store";
import { HintingTools } from "../views/masters/HintingTools";
import { HintingEditor } from "./HintingEditor";
import { HintPreview } from "./HintPreview";
import { Icon } from "./Icons";
import { ToolbarFooter } from "./ToolbarFooter";

interface HintingStageProps {
  /** The letters of the kerning stage, and the one that is worked on. */
  sequence: readonly string[];
  glyphName: string;
  onDetach?: () => void;
  onClose?: () => void;
}

/** The letters of the stage as a screen shows them, with the zones and stems of the master beside them. */
export function HintingStage({ sequence, glyphName, onDetach, onClose }: HintingStageProps) {
  const { state, dispatch } = useStudio();
  const { project } = state;
  const { masterId } = useKernMaster(project);
  const master = project.masters.find(({ id }) => id === masterId) ?? project.masters[0];
  const commit = (next: FontProject, message: string) => {
    if (next !== project) dispatch({ type: "COMMIT_PROJECT", project: next, message });
  };
  return (
    <section className="ai-bottom-kern ai-hint-stage" aria-label="Hinting Stage">
      <div className="ai-hint-stage-columns">
        <div className="ai-hint-stage-preview">
          <HintPreview project={project} master={master} sample={sequence} glyphName={glyphName} height={104} onChange={commit} />
        </div>
        <HintingEditor project={project} master={master} onChange={commit} />
      </div>
      <ToolbarFooter style={{ justifyContent: "space-between" }}>
        <div className="ai-row is-joined">
          <button type="button" className="ai-flat-icon-btn" title="Back to Kerning, with the Same Letters" aria-label="Show Kerning" onClick={() => showInStage("kerning")}>
            <Icon name="kerning" />
          </button>
          <span className="ai-hint-stage-master" title="The master whose hints these are">{master.name}</span>
        </div>
        <div className="ai-row is-joined" style={{ justifyContent: "flex-end" }}>
          <HintingTools project={project} master={master} commit={commit} />
          {onDetach && (
            <button type="button" className="ai-flat-icon-btn" onClick={onDetach} title="Open as a Panel of Its Own" aria-label="Open Hinting Stage as a Panel">
              <Icon name="detach" />
            </button>
          )}
          {onClose && (
            <button type="button" className="ai-flat-icon-btn" onClick={onClose} title="Close" aria-label="Close Hinting Stage">
              <Icon name="close" width={10} />
            </button>
          )}
        </div>
      </ToolbarFooter>
    </section>
  );
}
