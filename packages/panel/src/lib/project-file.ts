/**
 * Fonts that one panel leaves for another in a file of this user: a line of its
 * own for each part of `packProject`, after one with a mark.
 */
import type { FontProject } from "@ductus/shared";
import { packProject, unpackProject } from "@ductus/font-engine";
import { readPrivately, removePrivately, writePrivately } from "./private-files";
import { nodeSystem } from "./system";

function* linesOf(project: FontProject, mark: string): Generator<string> {
  yield mark;
  for (const part of packProject(project)) yield `\n${part}`;
}

/** False where there are no files, as in a browser. */
export function leaveProject(name: string, project: FontProject, mark = ""): boolean {
  const system = nodeSystem();
  if (!system) return false;
  try {
    writePrivately(system, name, linesOf(project, mark));
    return true;
  } catch {
    return false;
  }
}

/** The font that was left with this mark. */
export function readLeftProject(name: string, mark = ""): FontProject | null {
  const system = nodeSystem();
  const text = system && readPrivately(system, name);
  if (text === null) return null;
  try {
    const [found, ...parts] = text.split("\n");
    return found === mark ? unpackProject(parts) : null;
  } catch {
    return null;
  }
}

export function removeLeftProject(name: string): void {
  const system = nodeSystem();
  if (system) removePrivately(system, name);
}

export function isProjectLeft(name: string): boolean {
  const system = nodeSystem();
  return system !== null && readPrivately(system, name) !== null;
}
