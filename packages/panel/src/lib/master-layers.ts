/** Each master has a layer of its own in the document. */
import { artboardMasterId } from "@ductus/font-engine";
import type { FontMaster, FontProject } from "@ductus/shared";

const usualName = ({ name }: FontMaster) => `Master_${name.replace(/[^A-Za-z0-9]+/g, "") || "Regular"}`;

/** Masters of a font from elsewhere have no layer yet, and get the usual one. */
export function layerNameOf({ masters }: FontProject, masterId: string): string {
  const master = masters.find(({ id }) => id === masterId) ?? masters[0];
  return master.illustratorLayerName || usualName(master);
}

/** Keeps the names of the layers, which stay when a master is renamed. */
export const withLayerNames = (project: FontProject): FontProject => ({
  ...project,
  masters: project.masters.map((master) => (master.illustratorLayerName ? master : { ...master, illustratorLayerName: usualName(master) }))
});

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
