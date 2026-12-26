/** What the masters of a family are hinted with, and how others hear of it. */
import { automaticHinting, resolveHinting, type Hinting } from "@ductus/compiler";
import type { AlignmentZone, FontMaster, FontProject, MasterHinting } from "@ductus/shared";
import { masterProject } from "./interpolation/index.js";

/** Zones and stems of a master: what is set for it, and what its letters say for the rest. */
export function hintingOf(project: FontProject, masterId: string): Hinting {
  const master = project.masters.find(({ id }) => id === masterId);
  return resolveHinting(masterProject(project, masterId), master?.hinting ?? {});
}

/** As its letters say, whatever is set. */
export const measuredHinting = (project: FontProject, masterId: string): Hinting => automaticHinting(masterProject(project, masterId));

/** Sets the zones and stems of a master, or with undefined leaves them to be measured. */
export function setHinting(project: FontProject, masterId: string, hinting: MasterHinting | undefined): FontProject {
  return { ...project, masters: project.masters.map((master): FontMaster => (master.id === masterId ? { ...master, hinting } : master)) };
}

/** Lists of zones and stems as PostScript fonts and UFO sources have them. */
export function blueValuesOf({ zones = [] }: MasterHinting): { blueValues: number[]; otherBlues: number[] } {
  const isFoot = ({ position, overshoot }: AlignmentZone) => overshoot < 0 || (overshoot === 0 && position <= 0);
  const range = ({ position, overshoot }: AlignmentZone) => [Math.min(position, position + overshoot), Math.max(position, position + overshoot)];
  const sorted = [...zones].sort((a, b) => a.position - b.position);
  const baseline = sorted.filter(isFoot).pop();
  return {
    blueValues: [...(baseline ? [baseline] : []), ...sorted.filter((zone) => !isFoot(zone))].flatMap(range),
    otherBlues: sorted.filter((zone) => isFoot(zone) && zone !== baseline).flatMap(range),
  };
}

/** The other way round. */
export function zonesOfBlues(blueValues: readonly number[], otherBlues: readonly number[]): AlignmentZone[] {
  const pairs = (values: readonly number[]) => Array.from({ length: Math.floor(values.length / 2) }, (_, i) => [values[i * 2], values[i * 2 + 1]] as const);
  const foot = ([low, high]: readonly [number, number]): AlignmentZone => ({ position: high, overshoot: low - high });
  const [baseline, ...heads] = pairs(blueValues);
  return [...pairs(otherBlues).map(foot), ...(baseline ? [foot(baseline)] : []), ...heads.map(([low, high]) => ({ position: low, overshoot: high - low }))];
}
