/** The width and the sidebearings of single letters, wherever in the panels they are changed. */
import { applyMetricsKeys, placeGlyph } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";

/** A letter with another width, and with its drawing moved by `deltaLsb`. Letters that are made of it or whose metrics follow it change with it. */
export function withSpacing(project: FontProject, name: string, { width, deltaLsb = 0 }: { width: number; deltaLsb?: number }, masterId = project.activeMasterId): FontProject {
  const placed = placeGlyph(project, name, { shift: deltaLsb, advanceWidth: Math.max(0, Math.round(width)) }, masterId);
  return applyMetricsKeys(placed, undefined, masterId).project;
}
