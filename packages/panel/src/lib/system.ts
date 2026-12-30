/** Files, folders and compression, from the Node that runs in Illustrator's panels. */
import { filesOfSource, type FontFiles } from "@ductus/font-engine";
import { nodeModule } from "./node";

export interface NodeFs {
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, encoding: "utf8"): string;
  writeFileSync(path: string, data: Uint8Array | string, options?: { mode?: number }): void;
  /** Missing where a test stands in for Node. */
  writeFile?(path: string, data: string, options: { mode?: number }, done: (error: unknown) => void): void;
  openSync(path: string, flags: string, mode?: number): number;
  writeSync(file: number, data: string): number;
  closeSync(file: number): void;
  /** Waits until what was written is on the disk itself. */
  fsyncSync(file: number): void;
  copyFileSync(from: string, to: string): void;
  chmodSync(path: string, mode: number): void;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): void;
  readdirSync(path: string): string[];
  statSync(path: string): { isDirectory(): boolean; isFile(): boolean; mtimeMs: number; size: number };
  /** Of the entry itself, and not of what a link leads to. `uid` is 0 on Windows. */
  lstatSync(path: string): { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean; mode: number; uid: number; mtimeMs: number };
  realpathSync(path: string): string;
  renameSync(from: string, to: string): void;
  unlinkSync(path: string): void;
}

export interface NodeSystem {
  fs: NodeFs;
  path: {
    join(...parts: string[]): string;
    dirname(path: string): string;
    basename(path: string, extension?: string): string;
    extname(path: string): string;
    resolve(...parts: string[]): string;
  };
  os: { homedir(): string; platform(): string };
  zlib: {
    brotliCompressSync(data: Uint8Array, options?: { params: Record<number, number> }): Uint8Array;
    brotliDecompressSync(data: Uint8Array, options?: { maxOutputLength?: number }): Uint8Array;
    inflateSync(data: Uint8Array, options?: { maxOutputLength?: number }): Uint8Array;
  } | null;
}

/** Null in a browser. */
export function nodeSystem(): NodeSystem | null {
  const [fs, path, os] = [nodeModule<NodeFs>("fs"), nodeModule<NodeSystem["path"]>("path"), nodeModule<NodeSystem["os"]>("os")];
  return fs && path && os ? { fs, path, os, zlib: nodeModule<NonNullable<NodeSystem["zlib"]>>("zlib") } : null;
}

export function fontFiles({ fs, zlib }: NodeSystem): FontFiles {
  return {
    readText: (path) => fs.readFileSync(path, "utf8"),
    readBytes: (path) => new Uint8Array(fs.readFileSync(path)),
    list: (directory, leaveOut) => filesOfSource(directory, fs, leaveOut),
    realPath: (path) => fs.realpathSync(path),
    ...(zlib && {
      inflate: (data: Uint8Array, maxOutputLength?: number) =>
        new Uint8Array(zlib.inflateSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
      brotliDecompress: (data: Uint8Array, maxOutputLength?: number) =>
        new Uint8Array(zlib.brotliDecompressSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
    }),
  };
}

interface DialogResult {
  err: number;
  data: unknown;
}

interface CepFiles {
  showOpenDialogEx?: (multiple: boolean, directory: boolean, title: string, start: string, types: string[], prefix: string, prompt: string) => DialogResult;
  showSaveDialogEx?: (title: string, start: string, types: string[], name: string, prefix: string, prompt: string, label: string) => DialogResult;
}

const dialogs = (): CepFiles => (window as unknown as { cep?: { fs?: CepFiles } }).cep?.fs ?? {};
/** The path that a dialog has answered with, which may be a URI: `file:///Users/…`, `file://C:/…` or, on a server, `file://server/share/…`. */
const pathOf = (data: unknown): string | null => {
  const own = Array.isArray(data) ? data[0] : data;
  if (typeof own !== "string" || own === "") return null;
  if (!own.startsWith("file://")) return own;
  let path = own.slice("file://".length);
  try {
    path = decodeURIComponent(path);
  } catch {
    // A percent sign of the name itself
  }
  path = path.replace(/^localhost(?=\/)/i, "").replace(/^\/(?=[A-Za-z]:)/, "");
  return /^(\/|[A-Za-z]:)/.test(path) ? path : `//${path}`;
};

/** Asks with the open dialog of the system; null when it was cancelled. */
export function askWhatToOpen(title: string, directory: string, types: readonly string[], kind = "Font"): string | null {
  const { showOpenDialogEx } = dialogs();
  if (!showOpenDialogEx) throw new Error("The open dialog needs Illustrator");
  return pathOf(showOpenDialogEx(false, false, title, directory, [...types], kind, "Open").data);
}

/** What the save dialog says. */
interface SaveWords {
  title: string;
  /** What the files are called in its list of kinds. */
  kind: string;
  button: string;
}
const EXPORT_WORDS: SaveWords = { title: "Export Font", kind: "Font", button: "Export" };

/** Asks with the save dialog of the system; null when it was cancelled. */
export function askWhereToSave(directory: string, name: string, extension: string | null, { title, kind, button } = EXPORT_WORDS): string | null {
  const { showSaveDialogEx } = dialogs();
  if (!showSaveDialogEx) throw new Error("The save dialog needs Illustrator");
  return pathOf(showSaveDialogEx(title, directory, extension ? [extension] : [], name, kind, button, "Save As:").data);
}
