/** The width and the sidebearings of single letters, wherever in the panels they are changed. */
import { applyMetricsKeys } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { updateActiveGlyphLayer } from "../state/project-store";
import { shiftContoursX } from "./glyph-metrics";

/** A letter with another width, and with its outline moved by `deltaLsb`. Letters whose metrics follow others change with them. */
export function withSpacing(project: FontProject, name: string, { width, deltaLsb = 0 }: { width: number; deltaLsb?: number }, masterId = project.activeMasterId): FontProject {
  const spaced = updateActiveGlyphLayer({ ...project, activeMasterId: masterId }, name, (layer) => ({
    ...layer,
    advanceWidth: Math.max(0, Math.round(width)),
    contours: deltaLsb !== 0 ? shiftContoursX(layer.contours, deltaLsb) : layer.contours
  }));
  return applyMetricsKeys({ ...spaced, activeMasterId: project.activeMasterId }, undefined, masterId).project;
}
