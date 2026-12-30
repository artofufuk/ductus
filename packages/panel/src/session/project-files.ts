/**
 * Save Project, Open Project and what brings a project back after a crash. The
 * document of Illustrator is where a font is drawn, and the project file is
 * what somebody keeps, sends and opens again.
 */
import { PROJECT_EXTENSION } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { askUser, reasonOf, showAlert } from "../lib/alert";
import { diskProblem } from "../lib/atomic-write";
import { backupName, readBackup, recoveryFolder } from "../lib/backup";
import { decodeFontData, isSameFont } from "../lib/font-data";
import { openProjectFile, projectNameOf, saveProjectFile, stampOf, versionsFolder, type FileStamp } from "../lib/saved-project";
import { pause } from "../lib/slices";
import { askWhatToOpen, askWhereToSave, nodeSystem, type NodeSystem } from "../lib/system";
import type { ArtboardSession } from "./artboard-session";
import { showOpened } from "./open-font";

const FILES_KEY = "ductus.projects.v1";
const DIRECTORY_KEY = "ductus.projects.directory";
const WORK_KEY = "ductus.unsaved.v1";
/** Documents whose project file is remembered. */
const MOST_REMEMBERED = 40;
/** For Illustrator to bring back its own documents after a crash, with which the panel gets its font. */
const OFFER_AFTER_MS = 6000;
const SAVE_WORDS = { title: "Save Project", kind: "Ductus Project", button: "Save" };

/** The project file of a document, and how it was when the panel wrote or read it. */
interface KnownFile extends FileStamp {
  path: string;
}

/** Work that no project file has. */
interface UnsavedWork {
  document: string;
  family: string;
  at: number;
  file?: string | undefined;
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The storage is full: the panel asks for the file again
  }
}

function writeText(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage may be full or blocked
  }
}

const hasLetters = (font: FontProject): boolean => Object.keys(font.glyphs).some((name) => name !== ".notdef" && name !== "space");
const fileName = (name: string): string => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "") || "My Font";

/** Why a project could not be saved, for a person. */
const problemOf = (error: unknown): string => diskProblem(error) ?? reasonOf(error);

const readProblemOf = (error: unknown): string => ((error as { code?: string } | null)?.code === "ENOENT" ? "The file is gone, or its disk is not there." : (error as { code?: string } | null)?.code ? "You do not have permission to read it, or its disk does not answer." : reasonOf(error));

export class ProjectFiles {
  private isSaving = false;
  /** The font as the file of its document has it. */
  private saved: FontProject | null = null;

  constructor(private readonly session: ArtboardSession) {}

  /** The file that belongs to the document in front. */
  private get file(): KnownFile | null {
    return read<[string, KnownFile][]>(FILES_KEY)?.find(([document]) => document === this.session.keeper.document)?.[1] ?? null;
  }

  private remember(document: string, path: string, stamp: FileStamp): void {
    if (!document) return;
    const others = (read<[string, KnownFile][]>(FILES_KEY) ?? []).filter(([own]) => own !== document);
    write(FILES_KEY, [...others, [document, { path, ...stamp }]].slice(-MOST_REMEMBERED));
  }

  /** Saves the font in its file, or asks for one: the first time, and with `isAs`. */
  save = async (isAs = false): Promise<boolean> => {
    const { session } = this;
    if (this.isSaving || session.isOpening) return false;
    const system = nodeSystem();
    if (!system) {
      session.report("Projects are saved in Illustrator");
      return false;
    }
    this.isSaving = true;
    try {
      session.report("Reading the artboards before saving");
      await session.upToDate();
      const { font } = session;
      const { document } = session.keeper;
      const target = await this.targetFor(system, font, isAs);
      if (!target) return false;
      const name = projectNameOf(system, target);
      const stamp = await saveProjectFile(system, target, font, async (done) => {
        session.report(`Saving '${name}': ${Math.round(done * 100)}%`);
        await pause(0);
      });
      this.remember(document, target, stamp);
      this.saved = font;
      // Somebody may have gone on while it was written
      if (session.font === font) write(WORK_KEY, null);
      session.report(`Saved '${name}'`);
      return true;
    } catch (error) {
      await showAlert("The Project Could Not Be Saved", `${problemOf(error)}\n\nThe last saved file is as it was, and the font is still open.`);
      return false;
    } finally {
      this.isSaving = false;
    }
  };

  /** Where to save, or null when somebody would rather not. */
  private async targetFor(system: NodeSystem, font: FontProject, isAs: boolean): Promise<string | null> {
    const { path, os } = system;
    const known = this.file;
    if (known && !isAs) {
      const now = stampOf(system, known.path);
      const isSame = now !== null && now.mtimeMs === known.mtimeMs && now.size === known.size;
      const name = path.basename(known.path);
      // Gone, or on a disk that is not there: it is not made anew without a word
      if (now && (isSame || (await askUser(`"${name}" Was Changed`, "Somebody else, or another program, has saved this file since you opened or saved it here. With Yes your project takes its place, and the other one is kept among the earlier versions. With No nothing is saved; use Save Project As… to keep both.")))) return known.path;
      if (now) return null;
    }
    const start = known ? path.dirname(known.path) : window.localStorage.getItem(DIRECTORY_KEY) || path.join(os.homedir(), "Desktop");
    const suggested = known ? path.basename(known.path) : `${fileName(font.familyName)}.${PROJECT_EXTENSION}`;
    const chosen = askWhereToSave(start, suggested, PROJECT_EXTENSION, SAVE_WORDS);
    if (!chosen) return null;
    const hasExtension = new RegExp(`\\.${PROJECT_EXTENSION}$`, "i").test(chosen);
    const target = hasExtension ? chosen : `${chosen}.${PROJECT_EXTENSION}`;
    // The dialog has asked about the name that was typed, and not about this one
    if (!hasExtension && stampOf(system, target) && !(await askUser(`Replace "${path.basename(target)}"?`, "There is a project of this name already. With Yes the new one takes its place, and the old one is kept among the earlier versions."))) return null;
    writeText(DIRECTORY_KEY, path.dirname(target));
    return target;
  }

  /** Opens a project in a new document. The font that is open stays as it is until the whole file was read. */
  open = async (): Promise<void> => {
    const system = nodeSystem();
    if (!system) return this.session.report("Projects are opened in Illustrator");
    const known = this.file;
    const start = window.localStorage.getItem(DIRECTORY_KEY) || (known ? system.path.dirname(known.path) : system.path.join(system.os.homedir(), "Desktop"));
    await this.openFrom(system, "Open Project", start);
  };

  /** An earlier file of the project in front. It opens beside it, and gets a file of its own when it is saved. */
  openVersion = async (): Promise<void> => {
    const system = nodeSystem();
    const known = this.file;
    if (!system || !known) return this.session.report("Save the project first: earlier versions are those of its file");
    const folder = versionsFolder(system, known.path);
    if (!stampOf(system, folder)) return this.session.report("There is no earlier version yet");
    await this.openFrom(system, "Open Earlier Version", folder, false);
  };

  /** One of the copies that Ductus makes by itself. */
  openRecovered = async (): Promise<void> => {
    const system = nodeSystem();
    if (!system) return this.session.report("Projects are recovered in Illustrator");
    const folder = recoveryFolder(system);
    if (!stampOf(system, folder)) return this.session.report("There is no copy yet");
    await this.openFrom(system, "Recover Project", folder, false);
  };

  private async openFrom(system: NodeSystem, title: string, start: string, isOwnFile = true): Promise<void> {
    const { session } = this;
    if (session.isOpening || this.isSaving) return;
    session.isOpening = true;
    session.beginStoppable();
    let name = "";
    try {
      const picked = askWhatToOpen(title, start, [PROJECT_EXTENSION], "Ductus Project");
      if (!picked) return;
      name = system.path.basename(picked);
      if (isOwnFile) writeText(DIRECTORY_KEY, system.path.dirname(picked));
      session.report(`Opening '${name}'`);
      const stamp = stampOf(system, picked);
      const { project, warnings, isCopy } = await openProjectFile(system, picked, async (done) => {
        session.report(`Opening '${name}': ${Math.round(done * 100)}%`);
        await pause(0);
      });
      await showOpened(session, project, { fileName: name, warnings });
      if (isOwnFile && !isCopy && stamp) {
        this.remember(session.keeper.document, picked, stamp);
        this.saved = session.font;
        write(WORK_KEY, null);
      }
    } catch (error) {
      await showAlert(name ? `"${name}" Could Not Be Opened` : "The Project Could Not Be Opened", `${readProblemOf(error)}\n\nNothing has changed in the font that is open.`);
    } finally {
      session.isOpening = false;
    }
  }

  /** Notes that there is work which only the document and its copy have. For the next start, after a crash. */
  noteWork(font: FontProject): void {
    const { document } = this.session.keeper;
    if (!document || !hasLetters(font) || font === this.saved) return;
    const last = read<UnsavedWork>(WORK_KEY);
    if (last?.document === document && Date.now() - last.at < 1000) return;
    write(WORK_KEY, { document, family: font.familyName, at: Date.now(), file: this.file?.path } satisfies UnsavedWork);
  }

  /** The panel is closed as it should be. What was not saved then was left so by somebody. */
  leave = (): void => write(WORK_KEY, null);

  /** After a start: whether the last one ended in the middle of work that no open document has. Returns what stops it. */
  offerRecovery(): () => void {
    const work = read<UnsavedWork>(WORK_KEY);
    if (!work) return () => {};
    const timer = window.setTimeout(() => void this.recover(work).catch(() => {}), OFFER_AFTER_MS);
    return () => window.clearTimeout(timer);
  }

  private async recover(work: UnsavedWork): Promise<void> {
    const { session } = this;
    const system = nodeSystem();
    if (!system || session.isOpening || this.isSaving) return;
    write(WORK_KEY, null);
    // A document that Illustrator has brought back asks about its copy itself
    const isOpen = [session.keeper.document, ...session.openDocuments].some((document) => backupName(document) === backupName(work.document));
    if (isOpen) return;
    const copy = decodeFontData(readBackup(work.document) ?? "");
    if (!copy || !hasLetters(copy)) return;
    const count = Object.keys(copy.glyphs).length;
    const time = new Date(work.at).toLocaleString();
    if (work.file) {
      const file = await openProjectFile(system, work.file, () => pause(0)).catch(() => null);
      if (session.isOpening || this.isSaving) return;
      if (file && isSameFont({ ...file.project, activeMasterId: "" }, { ...withoutPlaces(copy), activeMasterId: "" })) return;
    }
    const question = `Illustrator or Ductus ended on ${time} before "${copy.familyName}" was saved as a project. There is a copy from then, with ${count} ${count === 1 ? "glyph" : "glyphs"}. Do you want to open it in a new document?\n\n${work.file ? `Your file "${system.path.basename(work.file)}" stays as it is. ` : ""}With No the copy is kept, and Recover Project… in the menu of the panel opens it.`;
    if (!(await askUser("Recover Unsaved Work?", question))) return;
    if (session.isOpening || this.isSaving) return;
    session.isOpening = true;
    session.beginStoppable();
    try {
      await showOpened(session, copy, { fileName: copy.familyName, warnings: [] });
      session.report(`Recovered '${copy.familyName}'. Save it as a project to keep it`);
    } catch (error) {
      await showAlert("The Copy Could Not Be Opened", reasonOf(error));
    } finally {
      session.isOpening = false;
    }
  }
}

/** A copy without what only its document had, to be compared with a file. */
function withoutPlaces({ artboardMasterId: _shown, ...font }: FontProject): FontProject {
  return {
    ...font,
    masters: font.masters.map(({ moreLayers: _layers, ...master }) => master),
    glyphs: Object.fromEntries(
      Object.entries(font.glyphs).map(([name, glyph]) => {
        if (!glyph.sourceDrawing) return [name, glyph];
        const own = Object.create(Object.getPrototypeOf(glyph) as object, Object.getOwnPropertyDescriptors(glyph)) as FontProject["glyphs"][string];
        delete own.sourceDrawing;
        return [name, own];
      })
    )
  };
}
