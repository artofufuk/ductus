/** File > Open for fonts: the dialog of the system, and the font in the file. */
import { FONT_EXTENSIONS, openFont, type OpenedFont } from "@ductus/font-engine";
import { askWhatToOpen, fontFiles, nodeSystem } from "./system";

const LAST_DIRECTORY_KEY = "ductus.open.directory";

/**
 * UFOs and Glyphs packages are folders. Where no program has told the system
 * so, the dialog goes into them, and any file in there stands for the font.
 */
const sourceFolder = (path: string) => /^.*?\.(ufo|glyphspackage)(?=\/|\\|$)/i.exec(path)?.[0] ?? path;

export interface PickedFont extends OpenedFont {
  fileName: string;
}

/**
 * Null when the dialog was cancelled. Throws with a sentence that says why a
 * file cannot be opened. `onPicked` runs before the file is read, which takes
 * seconds for a large one.
 */
export async function pickFont(onPicked: (fileName: string) => Promise<void>): Promise<PickedFont | null> {
  const system = nodeSystem();
  if (!system) throw new Error("Fonts can be opened in Illustrator only");
  const start = window.localStorage.getItem(LAST_DIRECTORY_KEY) || system.path.join(system.os.homedir(), "Desktop");
  const picked = askWhatToOpen("Open Font", start, [...FONT_EXTENSIONS, "plist", "glif", "vfj", "vfc", "sfd"]);
  if (!picked) return null;
  const path = sourceFolder(picked);
  window.localStorage.setItem(LAST_DIRECTORY_KEY, system.path.dirname(path));
  const fileName = system.path.basename(path);
  await onPicked(fileName);
  return { ...openFont(path, fontFiles(system)), fileName };
}
