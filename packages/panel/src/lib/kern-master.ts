/**
 * The master whose kerning the kerning list, the stage and the Spacing panel show
 * and change. It is one choice for all panels, and no part of the font: the
 * artboards keep the default master, whichever is kerned.
 */
import { defaultMasterId, kerningOfMaster } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useMemo, useSyncExternalStore } from "react";
import { onPanelMessage, tellPanels } from "./panel-messages";

let chosen = "";
const listeners = new Set<() => void>();

function choose(masterId: string): void {
  if (chosen === masterId) return;
  chosen = masterId;
  for (const listener of listeners) listener();
}

onPanelMessage((message) => message.type === "kernMaster" && choose(message.masterId));

/** An empty name stands for the default master. */
export function chooseKernMaster(masterId: string): void {
  choose(masterId);
  tellKernMaster();
}

export const tellKernMaster = () => tellPanels({ type: "kernMaster", masterId: chosen });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export interface KernMaster {
  masterId: string;
  /** The artboards show this master, too. */
  isDefault: boolean;
  /** The font as this master has it, to look at only: changes are made to the project itself. */
  view: FontProject;
}

export function useKernMaster(project: FontProject): KernMaster {
  const wanted = useSyncExternalStore(subscribe, () => chosen);
  return useMemo(() => {
    const defaultId = defaultMasterId(project);
    const masterId = project.masters.some(({ id }) => id === wanted) ? wanted : defaultId;
    const kerning = kerningOfMaster(project, masterId);
    const isSame = project.activeMasterId === masterId && kerning === project.kerning;
    return { masterId, isDefault: masterId === defaultId, view: isSame ? project : { ...project, activeMasterId: masterId, kerning } };
  }, [project, wanted]);
}
