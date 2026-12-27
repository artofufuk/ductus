import type { FontProject } from "@ductus/shared";
import { leaveProject, readLeftProject, removeLeftProject } from "./project-file";

const NAME = "export";

/**
 * Leaves the font for the export dialog. While that is open this panel stands
 * still and could not answer, and each of them has a storage of its own.
 */
export function handOver(project: FontProject): void {
  leaveProject(NAME, project);
}

/** The font that was left, once. */
export function takeOver(): FontProject | null {
  const project = readLeftProject(NAME);
  removeLeftProject(NAME);
  return project;
}
