/**
 * Project files on the disk. A file takes the place of the last one only when
 * it is whole, and the last one is kept among the versions of the project.
 */
import { drained, isProjectFile, PROJECT_EXTENSION, projectFileLines, readProjectFile, type OpenedFont } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { appDataBase } from "./backup";
import type { AtomicWriteError } from "./atomic-write";
import { decodeFontData } from "./font-data";
import { pause } from "./slices";
import type { NodeSystem } from "./system";
import { VERSION } from "./version";

/** So many earlier files of a project are kept. */
const VERSIONS_KEPT = 10;
/** The panel stands still for so long while it writes or reads. */
const SLICE_MS = 40;

/** Tells a file from what it was. */
export interface FileStamp {
  mtimeMs: number;
  size: number;
}

/** Lets the panel answer, now and then. */
export type Rest = (done: number) => Promise<void>;

export function stampOf({ fs }: Pick<NodeSystem, "fs">, file: string): FileStamp | null {
  try {
    const { mtimeMs, size } = fs.statSync(file);
    return { mtimeMs, size };
  } catch {
    return null;
  }
}

/** The name of a file without its folder and extension. */
export const projectNameOf = ({ path }: Pick<NodeSystem, "path">, file: string): string => path.basename(file).replace(new RegExp(`\\.${PROJECT_EXTENSION}$`, "i"), "");

/** The file itself, where `file` is a link to it. */
function realFile({ fs, path }: Pick<NodeSystem, "fs" | "path">, file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    // Normalize separators (e.g. CEP C:/... vs Node C:\...) when the file does not exist yet
    return path.resolve(file);
  }
}

/** Where the earlier files of a project are. Two projects of the same name in different folders have a folder each. */
export function versionsFolder(system: Pick<NodeSystem, "fs" | "path" | "os">, wanted: string): string {
  const { path, os } = system;
  const file = realFile(system, wanted);
  let hash = 5381;
  for (let i = 0; i < file.length; i++) hash = ((hash * 33) ^ file.charCodeAt(i)) >>> 0;
  const name = projectNameOf(system, file).replace(/[^\p{L}\p{N}.-]+/gu, "_").slice(0, 60);
  return path.join(appDataBase(path, os), "Ductus", "Versions", `${name}-${hash.toString(36)}`);
}

/** Copies the file that is about to be replaced. Its name begins with when it was saved, so that names sort by age. */
function keepVersion(system: NodeSystem, file: string): void {
  const { fs, path } = system;
  const stamp = stampOf(system, file);
  if (!stamp) return;
  const folder = versionsFolder(system, file);
  try {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const saved = new Date(stamp.mtimeMs);
    const two = (value: number) => String(value).padStart(2, "0");
    const day = [saved.getFullYear(), two(saved.getMonth() + 1), two(saved.getDate())].join("-");
    const time = [saved.getHours(), saved.getMinutes(), saved.getSeconds()].map(two).join(".");
    const base = `${day} ${time} ${projectNameOf(system, file)}`.slice(0, 120);
    fs.copyFileSync(file, path.join(folder, `${base}.${PROJECT_EXTENSION}`));
    const kept = fs.readdirSync(folder).filter((name) => name.endsWith(`.${PROJECT_EXTENSION}`)).sort();
    for (const name of kept.slice(0, Math.max(0, kept.length - VERSIONS_KEPT))) fs.unlinkSync(path.join(folder, name));
  } catch {
    // An old version is no reason not to save the new one
  }
}

/** Runs `step` until it is done, with rests between. */
async function inTurns<Result>(steps: Iterator<number, Result>, rest: Rest): Promise<Result> {
  for (let pause = Date.now() + SLICE_MS; ; ) {
    const { done, value } = steps.next();
    if (done) return value;
    if (Date.now() < pause) continue;
    await rest(value);
    pause = Date.now() + SLICE_MS;
  }
}

function* written({ fs }: NodeSystem, out: number, project: FontProject): Generator<number, void> {
  const count = Math.max(1, Object.keys(project.glyphs).length);
  let done = 0;
  for (const line of projectFileLines(project, VERSION)) {
    fs.writeSync(out, line);
    done += 256;
    // The other half is reading it back
    yield Math.min(0.5, done / count / 2);
  }
}

function* readBack(bytes: Uint8Array): Generator<number, OpenedFont> {
  const steps = readProjectFile(bytes);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    yield 0.5 + value / 2;
  }
}

/** Saves the project, and says how the file is known from now on. After an error the last file is as it was. */
export async function saveProjectFile(system: NodeSystem, wanted: string, project: FontProject, rest: Rest): Promise<FileStamp> {
  const { fs, path } = system;
  // A link stays one, and what it leads to is replaced
  const file = realFile(system, wanted);
  // In the same folder, so that taking the place of the last file is one step. Short, for folders with a long path
  const draft = path.join(path.dirname(file), `.ductus-${Math.random().toString(36).slice(2)}.new`);
  let wrote = false;
  try {
    const out = fs.openSync(draft, "wx", 0o666);
    try {
      await inTurns(written(system, out, project), rest);
      fs.fsyncSync(out);
    } finally {
      fs.closeSync(out);
    }
    // A disk or a server may take a file and keep something else
    const { project: found } = await inTurns(readBack(fs.readFileSync(draft)), rest);
    if (Object.keys(found.glyphs).length !== Object.keys(project.glyphs).length) throw new Error("The file was not written as it should be");
    keepVersion(system, file);
    wrote = true;
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(draft, file);
        break;
      } catch (renameError) {
        const { code } = (renameError ?? {}) as AtomicWriteError;
        if (attempt < 2 && (code === "EPERM" || code === "EBUSY")) {
          await pause(50 * (attempt + 1));
          continue;
        }
        throw renameError;
      }
    }
  } catch (error) {
    try {
      fs.unlinkSync(draft);
    } catch {
      // It was never made
    }
    const { code } = (error ?? {}) as AtomicWriteError;
    if (wrote && (code === "EPERM" || code === "EBUSY" || code === "EACCES")) (error as AtomicWriteError).isOldFileKept = true;
    throw error;
  }
  return stampOf(system, file) ?? { mtimeMs: 0, size: 0 };
}

export interface ReadProject extends OpenedFont {
  /** A copy that Ductus made for recovery, and not what somebody has saved. */
  isCopy: boolean;
}

/** Opens a project file, or a copy for recovery, which has the same extension. */
export async function openProjectFile({ fs }: NodeSystem, file: string, rest: Rest): Promise<ReadProject> {
  const bytes = fs.readFileSync(file);
  if (isProjectFile(bytes)) return { ...(await inTurns(readProjectFile(bytes), rest)), isCopy: false };
  const copy = decodeFontData(new TextDecoder("utf-8").decode(bytes));
  // Says that it is no project
  if (!copy) return { ...drained(readProjectFile(bytes)), isCopy: false };
  return { project: copy, warnings: [], isCopy: true };
}
