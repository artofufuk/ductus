/** Exports to the disk, and as downloads where there is none. */
import { sanitizePostScriptName } from "@ductus/compiler";
import { serializeGlyphsWithNotes, serializeUfoSourcesWithNotes, uniqueStyleFonts } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { reasonOf } from "../../lib/alert";
import { diskProblem, writeFileAtomically } from "../../lib/atomic-write";
import { safeFileBase } from "../../lib/file-names";
import { pause } from "../../lib/slices";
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

export interface ExportControl {
  signal?: AbortSignal;
  onProgress?: (fraction: number, label: string) => void;
}

/** Thrown when an in-progress export is cancelled by the user or by closing the panel. */
export class ExportCancelledError extends Error {
  constructor() {
    super("Export cancelled");
    this.name = "ExportCancelledError";
  }
}

const throwIfCancelled = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new ExportCancelledError();
};

/** File names and the names inside the fonts lose different characters. Keep both sets unique. */
function namedFonts(fonts: readonly FontProject[], name: string) {
  if (fonts.length <= 1) return fonts.map((font) => ({ font, fileName: safeFileBase(name) }));
  const named = uniqueStyleFonts(fonts);
  const originals = named.map((font) => font.postscriptName);
  const compiled = named.map((font) => {
    const postscriptName = sanitizePostScriptName(font.postscriptName);
    return postscriptName === font.postscriptName ? font : { ...font, postscriptName };
  });
  // Keep an already usable name even when another style would turn into it.
  const unchanged = compiled.map((font, i) => font.postscriptName === originals[i] ? originals[i] : undefined);
  const styles = unchanged.every(Boolean) ? named : uniqueStyleFonts(compiled, unchanged);
  const used = new Set(originals.map((original) => original.toLowerCase()));
  return styles.map((font, i) => {
    const base = safeFileBase(originals[i]);
    let fileName = base;
    if (base !== originals[i]) {
      for (let n = 2; used.has(fileName.toLowerCase()); n++) fileName = `${base}-${n}`;
      used.add(fileName.toLowerCase());
    }
    return { font, fileName };
  });
}

function filesOf({ fonts, name, format, options }: Export, zlib: NodeSystem["zlib"] = null): { files: FontFile[]; notes: string[] } {
  const compress = zlib && ((data: Uint8Array) => new Uint8Array(zlib.brotliCompressSync(data)));
  const made = namedFonts(fonts, name).map(({ font, fileName }) => fontFilesOf(font, fileName, format, options, compress));
  return { files: made.flatMap(({ files }) => files), notes: made.flatMap(({ notes }) => notes) };
}

type LazyExport = Export | (() => Export);

const resolveExport = (wanted: LazyExport): Export => (typeof wanted === "function" ? wanted() : wanted);

async function filesOfInSlices({ fonts, name, format, options }: Export, zlib: NodeSystem["zlib"] = null, control: ExportControl = {}, skipFirstPause = false): Promise<{ files: FontFile[]; notes: string[] }> {
  const { signal, onProgress } = control;
  throwIfCancelled(signal);
  const compress = zlib && ((data: Uint8Array) => new Uint8Array(zlib.brotliCompressSync(data)));
  const named = namedFonts(fonts, name);
  const files: FontFile[] = [];
  const notes: string[] = [];
  for (let i = 0; i < named.length; i++) {
    throwIfCancelled(signal);
    const { font, fileName } = named[i];
    onProgress?.(i / named.length, named.length > 1 ? `Exporting ${i + 1}/${named.length}: ${fileName}` : `Exporting ${fileName}…`);
    if (!(skipFirstPause && i === 0)) await pause(0);
    throwIfCancelled(signal);
    const made = fontFilesOf(font, fileName, format, options, compress);
    files.push(...made.files);
    notes.push(...made.notes);
  }
  return { files, notes };
}

/** Writes a single file, and returns what was left out. */
export function saveFile(system: NodeSystem, target: string, wanted: Export): string[] {
  if (wanted.format === "glyphs") {
    const { text, notes } = serializeGlyphsWithNotes(wanted.fonts[0]);
    writeFileAtomically(system, target, text);
    return notes;
  }
  const { files, notes } = filesOf(wanted, system.zlib);
  writeFileAtomically(system, target, files[0].bytes);
  return notes;
}

/** Writes a single file in slices so the UI stays responsive and can cancel. */
export async function saveFileInSlices(system: NodeSystem, target: string, wantedInput: LazyExport, control: ExportControl = {}): Promise<string[]> {
  const { signal, onProgress } = control;
  throwIfCancelled(signal);
  onProgress?.(0, "Preparing…");
  await pause(0);
  throwIfCancelled(signal);
  const wanted = resolveExport(wantedInput);
  if (wanted.format === "glyphs") {
    onProgress?.(0, `Exporting ${wanted.name}…`);
    const { text, notes } = serializeGlyphsWithNotes(wanted.fonts[0]);
    throwIfCancelled(signal);
    onProgress?.(0.9, `Writing ${wanted.name}…`);
    writeFileAtomically(system, target, text);
    onProgress?.(1, `Exported ${wanted.name}`);
    return notes;
  }
  const { files, notes } = await filesOfInSlices(wanted, system.zlib, control, true);
  throwIfCancelled(signal);
  onProgress?.(0.95, `Writing ${wanted.name}…`);
  writeFileAtomically(system, target, files[0].bytes);
  onProgress?.(1, `Exported ${wanted.name}`);
  return notes;
}

/** Whether a UFO says that Ductus made it. One that says nothing may have been made by anybody. */
const isDuctusUfo = (fs: NodeSystem["fs"], metainfoPath: string): boolean => {
  try {
    return /<key>\s*creator\s*<\/key>\s*<string>\s*com\.artofufuk\.ductus\s*<\/string>/.test(fs.readFileSync(metainfoPath, "utf8"));
  } catch {
    return false;
  }
};

/** What the Finder and the Explorer leave in every folder that they show. */
const isOfSystem = (name: string) => name.startsWith(".") || /^(thumbs\.db|desktop\.ini|icon\r)$/i.test(name);

/** Writes a folder: sources, or a release with its fonts and what belongs to them. Returns what was left out. */
export function saveFolder(system: NodeSystem, target: string, wanted: Export): string[] {
  const { fs, path, zlib } = system;
  const write = (name: string, content: string | Uint8Array) => {
    const file = path.join(target, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomically(system, file, content);
  };
  const [first] = wanted.fonts;
  if (isSource(wanted.format)) {
    const { files: ufoFiles, notes: ufoNotes } = serializeUfoSourcesWithNotes(first);
    const ufoDirs = new Set<string>();
    const writtenGlifs = new Map<string, Set<string>>();
    for (const rel of ufoFiles.keys()) {
      const slash = rel.indexOf("/");
      if (slash <= 0) continue;
      const dir = rel.slice(0, slash);
      ufoDirs.add(dir);
      if (rel.startsWith(`${dir}/glyphs/`) && rel.endsWith(".glif")) {
        const set = writtenGlifs.get(dir) ?? new Set<string>();
        // Many disks keep the capitals of a name that was there before
        set.add(rel.slice(`${dir}/glyphs/`.length).toLowerCase());
        writtenGlifs.set(dir, set);
      }
    }
    const ownDirs = [...ufoDirs].filter((dir) => isDuctusUfo(fs, path.join(target, dir, "metainfo.plist")));
    for (const [name, content] of ufoFiles) write(name, content);
    for (const dir of ownDirs) {
      const glyphsDir = path.join(target, dir, "glyphs");
      const keep = writtenGlifs.get(dir) ?? new Set<string>();
      try {
        for (const entry of fs.readdirSync(glyphsDir)) {
          if (entry.endsWith(".glif") && !keep.has(entry.toLowerCase())) {
            try {
              fs.unlinkSync(path.join(glyphsDir, entry));
            } catch {
              // Ignore stale file removal failure.
            }
          }
        }
      } catch {
        // No existing glyphs directory.
      }
    }
    return ufoNotes;
  }
  const { files, notes } = filesOf(wanted, zlib);
  for (const { name, bytes } of files) write(path.join("fonts", name), bytes);
  for (const [name, content] of companionsOf(first, files.map(({ name }) => name), isVariable(wanted.format))) write(name, content);
  try {
    const writtenNames = new Set(files.map(({ name }) => name));
    const leftover = fs.readdirSync(path.join(target, "fonts")).filter((name) => !writtenNames.has(name) && !isOfSystem(name)).sort();
    if (leftover.length > 0) notes.push(`Other files already in fonts/: ${leftover.join(", ")}`);
  } catch {
    // Nothing extra to report.
  }
  return notes;
}

/**
 * Writes a folder in slices so the UI stays responsive. It can be cancelled
 * until the first file is written: from there on it is finished, because a
 * folder with files of two exports in it is worse than either.
 */
export async function saveFolderInSlices(system: NodeSystem, target: string, wantedInput: LazyExport, control: ExportControl = {}): Promise<string[]> {
  const { signal, onProgress } = control;
  throwIfCancelled(signal);
  const { fs, path, zlib } = system;
  const write = (name: string, content: string | Uint8Array) => {
    const file = path.join(target, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomically(system, file, content);
  };
  onProgress?.(0, "Preparing…");
  await pause(0);
  throwIfCancelled(signal);
  const wanted = resolveExport(wantedInput);
  const [first] = wanted.fonts;
  if (isSource(wanted.format)) {
    onProgress?.(0, `Preparing ${wanted.name}…`);
    const { files: ufoFiles, notes: ufoNotes } = serializeUfoSourcesWithNotes(first);
    const ufoDirs = new Set<string>();
    const writtenGlifs = new Map<string, Set<string>>();
    for (const rel of ufoFiles.keys()) {
      const slash = rel.indexOf("/");
      if (slash <= 0) continue;
      const dir = rel.slice(0, slash);
      ufoDirs.add(dir);
      if (rel.startsWith(`${dir}/glyphs/`) && rel.endsWith(".glif")) {
        const set = writtenGlifs.get(dir) ?? new Set<string>();
        set.add(rel.slice(`${dir}/glyphs/`.length).toLowerCase());
        writtenGlifs.set(dir, set);
      }
    }
    const ownDirs = [...ufoDirs].filter((dir) => isDuctusUfo(fs, path.join(target, dir, "metainfo.plist")));
    const entries = [...ufoFiles.entries()];
    for (let i = 0; i < entries.length; i++) {
      if (i > 0 && i % 64 === 0) {
        onProgress?.(i / entries.length, `Writing ${i}/${entries.length} files…`);
        await pause(0);
      }
      const [name, content] = entries[i];
      write(name, content);
    }
    for (const dir of ownDirs) {
      const glyphsDir = path.join(target, dir, "glyphs");
      const keep = writtenGlifs.get(dir) ?? new Set<string>();
      try {
        for (const entry of fs.readdirSync(glyphsDir)) {
          if (entry.endsWith(".glif") && !keep.has(entry.toLowerCase())) {
            try {
              fs.unlinkSync(path.join(glyphsDir, entry));
            } catch {
              // Ignore stale file removal failure.
            }
          }
        }
      } catch {
        // No existing glyphs directory.
      }
    }
    onProgress?.(1, `Exported ${wanted.name}`);
    return ufoNotes;
  }
  const { files, notes } = await filesOfInSlices(wanted, zlib, {
    signal,
    onProgress: (fraction, label) => onProgress?.(fraction * 0.85, label),
  }, true);
  throwIfCancelled(signal);
  for (let i = 0; i < files.length; i++) {
    const { name, bytes } = files[i];
    onProgress?.(0.85 + (0.1 * (i + 1)) / Math.max(1, files.length), `Writing ${name}…`);
    write(path.join("fonts", name), bytes);
  }
  const companions = [...companionsOf(first, files.map(({ name }) => name), isVariable(wanted.format))];
  for (const [name, content] of companions) write(name, content);
  try {
    const writtenNames = new Set(files.map(({ name }) => name));
    const leftover = fs.readdirSync(path.join(target, "fonts")).filter((name) => !writtenNames.has(name) && !isOfSystem(name)).sort();
    if (leftover.length > 0) notes.push(`Other files already in fonts/: ${leftover.join(", ")}`);
  } catch {
    // Nothing extra to report.
  }
  onProgress?.(1, `Exported ${wanted.name}`);
  return notes;
}

/** In a browser there is no save dialog: the files are downloaded. */
export async function download(wantedInput: LazyExport, control: ExportControl = {}): Promise<void> {
  const { signal } = control;
  throwIfCancelled(signal);
  control.onProgress?.(0, "Preparing…");
  await pause(0);
  throwIfCancelled(signal);
  const wanted = resolveExport(wantedInput);
  if (isSource(wanted.format)) throw new Error("Sources can be exported in Illustrator only");
  const { files } = await filesOfInSlices(wanted, null, control, true);
  for (const { name, bytes, mime } of files) {
    throwIfCancelled(control.signal);
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Errors of the system and of the compiler in words that say what to do. */
export function exportProblem(error: unknown): string {
  const ofDisk = diskProblem(error);
  if (ofDisk) return ofDisk;
  const reason = reasonOf(error);
  if (reason.startsWith("Masters are not compatible")) return `The masters do not fit together, so no variable font can be made from them. Letters need the same contours and points in every master.\n\n${reason.split("\n").slice(1, 5).join("\n")}`;
  return reason;
}
