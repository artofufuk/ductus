/** Feature files beside a UFO or a designspace, which most families share: `include(../kern.fea);`. */
import { isNear } from "./near.js";

export interface IncludeFiles {
  readText(path: string): string;
  /** The place of a file without links, whole. Throws for one that is not there. */
  realPath?: ((path: string) => string) | undefined;
}

export type ResolveInclude = (fromPath: string, target: string) => { path: string; content: string } | null;

const OUTSIDE = "@file:";

/** `a/b/../c` as `a/c`, with the folders above the start in front; the start of a whole path stays. */
function plainPath(path: string): string {
  const [start] = /^(?:[A-Za-z]:)?\/*/.exec(path) ?? [""];
  const parts: string[] = [];
  for (const part of path.slice(start.length).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return start + parts.join("/");
}

/**
 * Reads what the feature file of a UFO includes from outside of it. That is a
 * feature file as near to `home`, the UFO or the designspace that was opened,
 * as the sources of a designspace have to be, also where a link leads to it.
 */
export function includesOf(ufo: string, home: string, files: IncludeFiles): ResolveInclude {
  const slashed = (path: string) => path.replace(/\\/g, "/");
  const known = new Map<string, string>();
  const root = slashed(ufo).replace(/\/+$/, "");
  return (fromPath, target) => {
    const name = slashed(target.trim());
    if (!files.realPath || !/\.fea$/i.test(name) || /^(?:\/|[A-Za-z]:)/.test(name)) return null;
    const from = fromPath.startsWith(OUTSIDE) ? fromPath.slice(OUTSIDE.length) : `${root}/${slashed(fromPath)}`;
    // The format counts from the folder of the font first, and then from the file that includes another
    for (const folder of new Set([`${root}/`, from.slice(0, from.lastIndexOf("/") + 1)])) {
      try {
        const real = files.realPath(plainPath(`${folder}${name}`));
        if (!/\.fea$/i.test(real) || !isNear(files.realPath(home), real)) continue;
        let content = known.get(real);
        if (content === undefined) known.set(real, (content = files.readText(real)));
        return { path: `${OUTSIDE}${slashed(real)}`, content };
      } catch {
        // Not there
      }
    }
    return null;
  };
}
