/** Whether one place on the disk is close enough to another to belong to the same font. */

/** Folders up from a designspace or a UFO: `sources/variable/Font.designspace` with `../../masters/Bold.ufo`. */
export const FOLDERS_UP = 2;

/** The parts of a path. Only Windows has backslashes between them, and there capitals do not count. */
const partsOf = (path: string): string[] => (/^(?:[A-Za-z]:|\\\\)/.test(path) ? path.toLowerCase().split(/[\\/]+/) : path.split("/")).filter(Boolean);

/** Whether `path` is under `folder`, or under a folder that is no more than `up` above it. Both are whole and without links. */
export function isNear(folder: string, path: string, up = FOLDERS_UP): boolean {
  const [own, other] = [partsOf(folder), partsOf(path)];
  let shared = 0;
  while (shared < own.length && shared < other.length && own[shared] === other[shared]) shared++;
  // At the root of the disk everything would be near
  return shared > 0 && own.length - shared <= up;
}

/** How many folders above its start a relative path gets to, at the highest. */
export function foldersUp(path: string): number {
  let [depth, highest] = [0, 0];
  for (const part of path.split(/[\\/]+/)) {
    if (part === "..") {
      depth--;
      highest = Math.max(highest, -depth);
    }
    else if (part !== "" && part !== ".") depth++;
  }
  return highest;
}
