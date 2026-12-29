/** Each master has a layer of its own in the document. */
import { artboardMasterId } from "@ductus/font-engine";
import type { FontMaster, FontProject } from "@ductus/shared";

const usualName = ({ name }: FontMaster) => `Master_${name.replace(/[^A-Za-z0-9]+/g, "") || "Regular"}`;

/**
 * The name of the layer of each master, no two the same. Fonts of earlier
 * versions may have saved one name for two masters: the master on the artboards
 * keeps it, for it is the one drawn there.
 */
function layerNamesOf(project: FontProject): Map<string, string> {
  const { masters } = project;
  const shown = artboardMasterId(project);
  const names = new Map<string, string>();
  const taken = new Set<string>();
  const give = (id: string, name: string) => {
    names.set(id, name);
    taken.add(name);
  };
  for (const { id, illustratorLayerName: own } of [...masters].sort((a, b) => Number(b.id === shown) - Number(a.id === shown))) {
    if (own && !taken.has(own)) give(id, own);
  }
  for (const master of masters) {
    if (names.has(master.id)) continue;
    const wanted = master.illustratorLayerName || usualName(master);
    let name = wanted;
    for (let n = 2; taken.has(name); n++) name = `${wanted}_${n}`;
    give(master.id, name);
  }
  return names;
}

/** Masters of a font from elsewhere have no layer yet, and get the usual one. */
export function layerNameOf(project: FontProject, masterId: string): string {
  const names = layerNamesOf(project);
  return names.get(masterId) ?? names.get(project.masters[0].id)!;
}

/** Keeps the names of the layers, which stay when a master is renamed. */
export function withLayerNames(project: FontProject): FontProject {
  const names = layerNamesOf(project);
  return {
    ...project,
    masters: project.masters.map((master) => (master.illustratorLayerName === names.get(master.id) ? master : { ...master, illustratorLayerName: names.get(master.id) }))
  };
}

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
