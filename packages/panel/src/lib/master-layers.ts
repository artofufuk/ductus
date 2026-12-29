/** Each master has a layer of its own in the document. */
import { artboardMasterId } from "@ductus/font-engine";
import type { FontMaster, FontProject } from "@ductus/shared";

const usualName = ({ name }: FontMaster) => `Master_${name.replace(/[^A-Za-z0-9]+/g, "") || "Regular"}`;

function freeLayerName(taken: ReadonlySet<string>, wanted: string): string {
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted}_${n}`;
  return name;
}

function assignedLayerNames(masters: readonly FontMaster[]): string[] {
  const taken = new Set<string>();
  for (const master of masters) {
    if (master.illustratorLayerName) taken.add(master.illustratorLayerName);
  }
  return masters.map((master) => {
    if (master.illustratorLayerName) return master.illustratorLayerName;
    const name = freeLayerName(taken, usualName(master));
    taken.add(name);
    return name;
  });
}

/** Masters of a font from elsewhere have no layer yet, and get the usual one. */
export function layerNameOf({ masters }: FontProject, masterId: string): string {
  const names = assignedLayerNames(masters);
  const index = masters.findIndex(({ id }) => id === masterId);
  return names[index >= 0 ? index : 0] ?? "Master_Regular";
}

/** Keeps the names of the layers, which stay when a master is renamed. */
export const withLayerNames = (project: FontProject): FontProject => {
  const names = assignedLayerNames(project.masters);
  return {
    ...project,
    masters: project.masters.map((master, index) => (master.illustratorLayerName ? master : { ...master, illustratorLayerName: names[index] }))
  };
};

/** The layer that the artboards show now. */
export const shownLayerName = (project: FontProject) => layerNameOf(project, artboardMasterId(project));

/** The layer that a sync reads, and those of the other masters, which it must not. */
export function layersToRead(project: FontProject): { layerName: string; otherLayers: string[] } {
  const layerName = shownLayerName(project);
  return { layerName, otherLayers: project.masters.map(({ id }) => layerNameOf(project, id)).filter((name) => name !== layerName) };
}

/** What the host has to know to bring one master to the front. */
export function layersFor(project: FontProject, masterId: string): { layerName: string; more: string[]; masterLayers: string[] } {
  const target = project.masters.find(({ id }) => id === masterId);
  return { layerName: layerNameOf(project, masterId), more: target?.moreLayers ?? [], masterLayers: project.masters.map(({ id }) => layerNameOf(project, id)) };
}
