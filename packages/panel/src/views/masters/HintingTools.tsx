import { hintingOf, setHinting } from "@ductus/font-engine";
import type { FontMaster, FontProject } from "@ductus/shared";
import { Icon } from "../../components/Icons";
import type { Commit } from "./MasterTab";

/** Of the em: how far round letters reach beyond a new zone. */
const OVERSHOOT = 0.012;

export function HintingTools({ project, master, commit }: { project: FontProject; master: FontMaster; commit: Commit }) {
  const addZone = () => {
    const zone = { position: master.metrics.ascender, overshoot: Math.round(project.metrics.unitsPerEm * OVERSHOOT) };
    commit(setHinting(project, master.id, { ...master.hinting, zones: [...hintingOf(project, master.id).zones, zone] }), "Added a zone");
  };
  return (
    <>
      <button type="button" className="ai-flat-icon-btn" title="Measure Zones and Stems Again" aria-label="Measure Hinting" disabled={!master.hinting} onClick={() => commit(setHinting(project, master.id, undefined), "Measured")}>
        <Icon name="reset" />
      </button>
      <button type="button" className="ai-flat-icon-btn" title="Add Alignment Zone" aria-label="Add Zone" onClick={addZone}>
        <Icon name="plus" />
      </button>
    </>
  );
}
