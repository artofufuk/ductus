/** Opens any font or font source by its path, whatever program it comes from. */
import type { FontDecoders } from "@ductus/compiler";
import { parseGlyphs, parseGlyphsPackage } from "../glyphs-app/read.js";
import { designspaceSources, isNearDesignspace, mayReadSource, parseDesignspace } from "../ufo/designspace.js";
import { parseUfo } from "../ufo/font.js";
import { openBinaryFontInSteps } from "./binary.js";
import { withReach } from "./reach.js";
import { drained, withCompactOutlines, type OpenedFont } from "./opened.js";
import { leftOutWarning } from "./source-files.js";

/** What reading needs of the system; the panel and Node bring their own. */
export interface FontFiles extends FontDecoders {
  readText(path: string): string;
  readBytes(path: string): Uint8Array;
  /** Paths of the files under a directory, relative to it and with forward slashes. `leaveOut` hears of links that were not followed. */
  list(directory: string, leaveOut?: (path: string) => void): string[];
  /** The path without links. Without this function links to folders are taken as they are. */
  realPath?(path: string): string;
}

/** Extensions that openFont() reads. */
export const FONT_EXTENSIONS = ["otf", "ttf", "ttc", "woff", "woff2", "glyphs", "glyphspackage", "ufo", "designspace"] as const;

/** Sources of programs that keep their format to themselves, with a way that works. */
const CLOSED_FORMATS: Record<string, string> = {
  vfc: "FontLab",
  vfj: "FontLab",
  vfb: "FontLab Studio 5",
  sfd: "FontForge",
  sfdir: "FontForge",
  robofontproj: "RoboFont",
  fcp: "FontCreator",
  birdfont: "BirdFont",
};

const SOURCE_FILE = /\.(plist|glif|fea|glyph)$/;

/** The text files that make up a source which is a directory. */
function directoryFiles(files: FontFiles, directory: string, warnings: string[]): Map<string, string> {
  const leftOut: string[] = [];
  const own = files.list(directory, (path) => leftOut.push(path)).filter((path) => SOURCE_FILE.test(path));
  warnings.push(...leftOutWarning(directory.split(/[\\/]/).pop() ?? directory, leftOut));
  if (own.length === 0) throw new Error("The folder has no font in it");
  return new Map(own.map((path) => [path, files.readText(`${directory}/${path}`)]));
}

export function openFont(path: string, files: FontFiles): OpenedFont {
  return drained(openFontInSteps(path, files));
}

/** Like openFont(), with pauses while a large font is read; each gives how much is done, from 0 to 1. */
export function* openFontInSteps(path: string, files: FontFiles): Generator<number, OpenedFont> {
  const { project, warnings } = yield* readFontFile(path, files);
  // A font with one master says it itself
  const isMeasured = project.masters.length < 2 && /\.(otf|ttf|ttc|otc|woff2?)$/i.test(path);
  return withCompactOutlines({ project: isMeasured ? project : yield* withReach(project), warnings });
}

function* readFontFile(path: string, files: FontFiles): Generator<number, OpenedFont> {
  const clean = path.replace(/[\\/]+$/, "");
  const extension = /\.([^./\\]+)$/.exec(clean)?.[1].toLowerCase() ?? "";
  switch (extension) {
    case "otf":
    case "ttf":
    case "ttc":
    case "otc":
    case "woff":
    case "woff2":
      return yield* openBinaryFontInSteps(files.readBytes(clean), files);
    case "glyphs":
      return parseGlyphs(files.readText(clean));
    case "glyphspackage": {
      const warnings: string[] = [];
      const opened = parseGlyphsPackage(directoryFiles(files, clean, warnings));
      return { ...opened, warnings: [...warnings, ...opened.warnings] };
    }
    case "ufo": {
      const warnings: string[] = [];
      return { project: parseUfo(directoryFiles(files, clean, warnings), { warnings }), warnings };
    }
    case "designspace": {
      const xml = files.readText(clean);
      const folder = clean.replace(/[^\\/]*$/, "");
      const sources = designspaceSources(xml);
      const missing: string[] = [];
      const far: string[] = [];
      const warnings: string[] = [];
      const ufos = new Map(
        sources.flatMap((name) => {
          if (!mayReadSource(name)) {
            far.push(name);
            return [];
          }
          try {
            if (files.realPath && !isNearDesignspace(files.realPath(folder || "."), files.realPath(`${folder}${name}`))) {
              far.push(name);
              return [];
            }
            return [[name, directoryFiles(files, `${folder}${name}`, warnings)] as const];
          } catch {
            missing.push(name);
            return [];
          }
        })
      );
      if (ufos.size === 0 && far.length > 0) throw new Error(`The designspace names UFO files that are too far away from it: ${far.join(", ")}. Put them beside it`);
      if (ufos.size === 0) throw new Error("The UFO files that the designspace names are not beside it");
      const normalizePath = (value: string): string | null => {
        const parts = value.replace(/\\/g, "/").split("/");
        const out: string[] = [];
        for (const part of parts) {
          if (!part || part === ".") continue;
          if (part === "..") {
            if (out.length === 0) return null;
            out.pop();
          } else {
            out.push(part);
          }
        }
        return out.join("/");
      };
      const basePrefix = folder.replace(/\\/g, "/");
      const resolveInclude = (ufoFilename: string, fromPath: string, target: string): { path: string; content: string } | null => {
        const cleaned = target.trim().replace(/\\/g, "/");
        if (!cleaned || cleaned.startsWith("/") || /^[A-Za-z]:/.test(cleaned) || !/\.fea$/i.test(cleaned)) return null;
        const fromRel = fromPath.startsWith("@root:") ? fromPath.slice(6) : `${ufoFilename.replace(/\\/g, "/")}/${fromPath.replace(/\\/g, "/")}`;
        const fromDir = fromRel.includes("/") ? fromRel.slice(0, fromRel.lastIndexOf("/")) : "";
        const rel = normalizePath(fromDir ? `${fromDir}/${cleaned}` : cleaned);
        if (!rel) return null;
        const full = `${basePrefix}${rel}`;
        try {
          if (files.realPath) {
            const rootReal = files.realPath(basePrefix || ".").replace(/\\/g, "/").replace(/\/+$/, "");
            const targetReal = files.realPath(full).replace(/\\/g, "/");
            if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}/`)) return null;
          }
          const content = files.readText(full);
          return { path: `@root:${rel}`, content };
        } catch {
          return null;
        }
      };
      const opened = parseDesignspace(xml, ufos, { resolveInclude });
      return { project: opened.project, warnings: [...far.map((name) => `Too far away from the designspace and not read: ${name}. Put it beside the designspace`), ...missing.map((name) => `Missing beside the designspace: ${name}`), ...warnings, ...opened.warnings.filter((warning) => ![...far, ...missing].some((name) => warning === `Designspace source '${name}' was not found`))] };
    }
    default: {
      const program = CLOSED_FORMATS[extension];
      if (program) throw new Error(`Only ${program} can read .${extension} files. Export the font from ${program} as UFO, Glyphs or OpenType and open that`);
      throw new Error("This kind of file is not a font");
    }
  }
}
