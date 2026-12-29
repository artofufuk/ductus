/** Exports to the disk, and as downloads where there is none. */
import { serializeGlyphs, serializeUfoSources, uniqueStyleFonts } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { reasonOf } from "../../lib/alert";
import type { NodeSystem } from "../../lib/system";
import { isSource, isVariable, type ExportFormat } from "./formats";
import { fontFilesOf, type FontFile, type FontOptions } from "./make-fonts";
import { companionsOf } from "./release-folder";

export interface Export {
  /** One, or every style. */
  fonts: readonly FontProject[];
  /** The name of the files of a single font; several have their own. */
  name: string;
  format: ExportFormat;
  options: FontOptions;
}

const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function safeFileBase(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "") || "font";
  return RESERVED_NAME.test(cleaned) ? `_${cleaned}` : cleaned;
}

function filesOf({ fonts, name, format, options }: Export, zlib: NodeSystem["zlib"] = null): { files: FontFile[]; notes: string[] } {
  const compress = zlib && ((data: Uint8Array) => new Uint8Array(zlib.brotliCompressSync(data)));
  const named = fonts.length > 1 ? uniqueStyleFonts(fonts) : fonts;
  const made = named.map((font) => fontFilesOf(font, named.length > 1 ? safeFileBase(font.postscriptName) : name, format, options, compress));
  return { files: made.flatMap(({ files }) => files), notes: made.flatMap(({ notes }) => notes) };
}

/** Writes a single file, and returns what was left out. */
export function saveFile({ fs, zlib }: NodeSystem, target: string, wanted: Export): string[] {
  if (wanted.format === "glyphs") {
    fs.writeFileSync(target, serializeGlyphs(wanted.fonts[0]));
    return [];
  }
  const { files, notes } = filesOf(wanted, zlib);
  fs.writeFileSync(target, files[0].bytes);
  return notes;
}

/** Writes a folder: sources, or a release with its fonts and what belongs to them. Returns what was left out. */
export function saveFolder({ fs, path, zlib }: NodeSystem, target: string, wanted: Export): string[] {
  const write = (name: string, content: string | Uint8Array) => {
    const file = path.join(target, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const [first] = wanted.fonts;
  if (isSource(wanted.format)) {
    for (const [name, content] of serializeUfoSources(first)) write(name, content);
    return [];
  }
  const { files, notes } = filesOf(wanted, zlib);
  for (const { name, bytes } of files) write(path.join("fonts", name), bytes);
  for (const [name, content] of companionsOf(first, files.map(({ name }) => name), isVariable(wanted.format))) write(name, content);
  return notes;
}

/** In a browser there is no save dialog: the files are downloaded. */
export function download(wanted: Export): void {
  if (isSource(wanted.format)) throw new Error("Sources can be exported in Illustrator only");
  for (const { name, bytes, mime } of filesOf(wanted).files) {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Errors of the system and of the compiler in words that say what to do. */
export function exportProblem(error: unknown): string {
  const { code } = error as { code?: string };
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "You do not have permission to save there. Choose another folder.";
  if (code === "ENOSPC") return "The disk is full. Free some space or choose another disk.";
  if (code === "ENOENT") return "The folder is gone. Choose another one.";
  const reason = reasonOf(error);
  if (reason.startsWith("Masters are not compatible")) return `The masters do not fit together, so no variable font can be made from them. Letters need the same contours and points in every master.\n\n${reason.split("\n").slice(1, 5).join("\n")}`;
  return reason;
}
