import { addMaster, defaultMasterId, masterPlace, missingStyles, sortedStyles, styleNameAt } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useState } from "react";
import { MenuSelect, type MenuOption } from "../../components/MenuSelect";
import { NEW_MASTER_OPTIONS, optionAt, placeOf, type Place } from "./places";
import { PlaceFields } from "./PlaceFields";

/** The font with another master at `wanted`, and the styles that it leads to. Its letters come from the master in `source`: `draft:` moves them to the new place, `copy:` leaves them as they are. */
export function withMaster(project: FontProject, wanted: Place, source: string): { project: FontProject; masterId: string } {
  const { axes, masters } = project;
  const standard = masterPlace(project, defaultMasterId(project));
  const from = source.slice(source.indexOf(":") + 1);
  // An axis that the font does not have is added only when the master needs it
  const tags = (Object.keys(wanted) as (keyof Place)[]).filter((tag) => axes.some((axis) => axis.tag === tag) || wanted[tag] !== standard[tag]);
  const added = addMaster(project, {
    location: Object.fromEntries(tags.map((tag) => [tag, wanted[tag]])),
    from: masters.some(({ id }) => id === from) ? from : defaultMasterId(project),
    isCopy: source.startsWith("copy:")
  });
  return { project: { ...added.project, instances: sortedStyles([...(added.project.instances ?? []), ...missingStyles(added.project)]) }, masterId: added.masterId };
}

/** What a new master shall be, and what its letters begin with. */
export function NewMaster({ project, onCancel, onAdd }: { project: FontProject; onCancel: () => void; onAdd: (wanted: Place, source: string) => void }) {
  const defaultId = defaultMasterId(project);
  const standard = masterPlace(project, defaultId);
  const [wanted, setWanted] = useState<Place>({ wght: 700, wdth: 100, slnt: 0 });
  const [chosenSource, setSource] = useState(`draft:${defaultId}`);
  const masters = sortedStyles(project.masters);
  const sources: MenuOption[] = [
    ...masters.map(({ id, name }) => ({ value: `draft:${id}`, label: `Draft from ${name}` })),
    ...masters.map(({ id, name }, i) => ({ value: `copy:${id}`, label: `Copy of ${name}`, dividerBefore: i === 0 }))
  ];
  const source = sources.some(({ value }) => value === chosenSource) ? chosenSource : `draft:${defaultId}`;

  return (
    <div className="ai-char-panel" style={{ flex: 1, overflowY: "auto" }}>
      <MenuSelect className="ai-menu-select--char" width="100%" value={optionAt(wanted, standard)} options={NEW_MASTER_OPTIONS} onChange={(option) => setWanted((own) => placeOf(option, standard) ?? own)} />
      <div className="ai-char-grid">
        <PlaceFields place={wanted} onChange={(tag, value) => setWanted((own) => ({ ...own, [tag]: value }))} />
      </div>
      <MenuSelect className="ai-menu-select--char" width="100%" value={source} options={sources} onChange={setSource} />
      <div className="ai-master-buttons">
        <button type="button" className="ai-dialog-button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="ai-dialog-button is-default" onClick={() => onAdd(wanted, source)}>
          Add {styleNameAt(wanted)}
        </button>
      </div>
    </div>
  );
}
