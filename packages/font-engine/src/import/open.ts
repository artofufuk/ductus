/** Opens any font or font source by its path, whatever program it comes from. */
import type { FontDecoders } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { parseGlyphs, parseGlyphsPackage } from "../glyphs-app/read.js";
import { designspaceSources, parseDesignspace } from "../ufo/designspace.js";
import { parseUfo } from "../ufo/font.js";
import { openBinaryFontInSteps } from "./binary.js";
import { drained, withCompactOutlines, type OpenedFont } from "./opened.js";

/** What reading needs of the system; the panel and Node bring their own. */
export interface FontFiles extends FontDecoders {
  readText(path: string): string;
  readBytes(path: string): Uint8Array;
  /** Paths of the files under a directory, relative to it and with forward slashes. */
  list(directory: string): string[];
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
function directoryFiles(files: FontFiles, directory: string): Map<string, string> {
  const own = files.list(directory).filter((path) => SOURCE_FILE.test(path));
  if (own.length === 0) throw new Error("The folder has no font in it");
  return new Map(own.map((path) => [path, files.readText(`${directory}/${path}`)]));
}

export function openFont(path: string, files: FontFiles): OpenedFont {
  return drained(openFontInSteps(path, files));
}

/** Like openFont(), with pauses while a large font is read; each gives how much is done, from 0 to 1. */
export function* openFontInSteps(path: string, files: FontFiles): Generator<number, OpenedFont> {
  return withCompactOutlines(yield* readFontFile(path, files));
}

function* readFontFile(path: string, files: FontFiles): Generator<number, OpenedFont> {
  const clean = path.replace(/[\\/]+$/, "");
  const extension = /\.([^./\\]+)$/.exec(clean)?.[1].toLowerCase() ?? "";
  const plain = (project: FontProject): OpenedFont => ({ project, warnings: [] });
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
    case "glyphspackage":
      return parseGlyphsPackage(directoryFiles(files, clean));
    case "ufo":
      return plain(parseUfo(directoryFiles(files, clean)));
    case "designspace": {
      const xml = files.readText(clean);
      const folder = clean.replace(/[^\\/]*$/, "");
      const sources = designspaceSources(xml);
      const missing: string[] = [];
      const ufos = new Map(
        sources.flatMap((name) => {
          const isOutside = /^(?:[\\/]|[A-Za-z]:)/.test(name) || name.split(/[\\/]/).includes("..");
          if (isOutside) {
            missing.push(name);
            return [];
          }
          try {
            return [[name, directoryFiles(files, `${folder}${name}`)] as const];
          } catch {
            missing.push(name);
            return [];
          }
        })
      );
      if (ufos.size === 0) throw new Error("The UFO files that the designspace names are not beside it");
      return { project: parseDesignspace(xml, ufos), warnings: missing.map((name) => `Missing beside the designspace: ${name}`) };
    }
    default: {
      const program = CLOSED_FORMATS[extension];
      if (program) throw new Error(`Only ${program} can read .${extension} files. Export the font from ${program} as UFO, Glyphs or OpenType and open that`);
      throw new Error("This kind of file is not a font");
    }
  }
}
