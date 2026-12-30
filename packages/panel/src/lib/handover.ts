import type { FontProject } from "@ductus/shared";
import { isProjectLeft, leaveProject, readLeftProject, removeLeftProject } from "./project-file";

const NAME = "export";

/**
 * Leaves the font for the export dialog. While that is open this panel stands
 * still and could not answer, and each of them has a storage of its own. False
 * when it could not be written.
 */
export function handOver(project: FontProject): boolean {
  return leaveProject(NAME, project);
}

/** The font that was left, once. */
export function takeOver(): FontProject | null {
  const project = readLeftProject(NAME);
  removeLeftProject(NAME);
  return project;
}

/** Whether the export dialog has taken the font. It does so as soon as it is open, and nothing else tells: Illustrator does not say when a window fails to open. */
export const wasTakenOver = (): boolean => !isProjectLeft(NAME);

/** Nobody is going to take it. */
export const takeBack = (): void => removeLeftProject(NAME);
