/**
 * The files of a font that is a folder. It may come from anybody, so nothing is
 * read that lies elsewhere and is only linked into it.
 */
import { isNear } from "./near.js";

/** What it takes of the system; the panel and Node bring their own. */
export interface Disk {
  readdirSync(path: string): string[];
  /** Of the entry itself, and not of what a link leads to. */
  lstatSync(path: string): { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean };
  /** Of what a link leads to. */
  statSync(path: string): { isDirectory(): boolean; isFile(): boolean };
  /** The path without links. */
  realpathSync(path: string): string;
}

/** What to tell about links that were left out. */
export function leftOutWarning(source: string, paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  const [shown, more] = [paths.slice(0, 5), paths.length - 5];
  return [`Not read, because these are links to something outside of '${source}': ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}. Put the files themselves in their place`];
}

/** A UFO has its letters one folder down, and a Glyphs package too. What other programs keep deeper is not read. */
const DEEPEST = 8;
/** More than 65,535 letters in seven layers have. */
const MOST_ENTRIES = 500_000;

const isFeatures = (path: string) => /\.fea$/i.test(path);

/**
 * Paths of the files under a directory, relative to it and with forward slashes.
 * A link to a file counts when that is in the directory as well. Masters often
 * share one feature file, which may lie beside them. Links to folders are not
 * followed, since they can lead in circles. `leaveOut` hears of each link that
 * was not.
 */
export function filesOfSource(directory: string, disk: Disk, leaveOut: (path: string) => void = () => {}): string[] {
  const found: string[] = [];
  let entries = 0;
  let root: string | undefined;
  const mayFollow = (path: string): boolean => {
    try {
      const target = disk.realpathSync(path);
      if (disk.statSync(target).isFile() !== true) return false;
      root ??= disk.realpathSync(directory);
      return isNear(root, target, isFeatures(path) && isFeatures(target) ? undefined : 0);
    } catch {
      return false; // It leads nowhere
    }
  };
  const look = (prefix: string, depth: number): void => {
    for (const name of disk.readdirSync(`${directory}/${prefix}`)) {
      if (++entries > MOST_ENTRIES) throw new Error(`The folder has more than ${MOST_ENTRIES.toLocaleString("en")} files in it, which is too much for a font`);
      const own = `${prefix}${name}`;
      const kind = disk.lstatSync(`${directory}/${own}`);
      if (kind.isSymbolicLink()) {
        if (mayFollow(`${directory}/${own}`)) found.push(own);
        else leaveOut(own);
      } else if (kind.isDirectory()) {
        if (depth < DEEPEST) look(`${own}/`, depth + 1);
      } else if (kind.isFile()) found.push(own);
    }
  };
  look("", 1);
  return found;
}
