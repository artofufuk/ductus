/** File > Open for fonts: the dialog of the system, and the font in the file. */
import { FONT_EXTENSIONS, openFontInSteps, type OpenedFont } from "@ductus/font-engine";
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
 * file cannot be opened. `tell` runs before the file is read and now and then
 * meanwhile, with how much is done, from 0 to 1: a large one takes seconds. When
 * it says false, the file is left as it is and the answer is null.
 */
export async function pickFont(tell: (fileName: string, done: number) => boolean): Promise<PickedFont | null> {
  const system = nodeSystem();
  if (!system) throw new Error("Fonts can be opened in Illustrator only");
  const start = window.localStorage.getItem(LAST_DIRECTORY_KEY) || system.path.join(system.os.homedir(), "Desktop");
  const picked = askWhatToOpen("Open Font", start, [...FONT_EXTENSIONS, "plist", "glif", "vfj", "vfc", "sfd"]);
  if (!picked) return null;
  const path = sourceFolder(picked);
  window.localStorage.setItem(LAST_DIRECTORY_KEY, system.path.dirname(path));
  const fileName = system.path.basename(path);
  tell(fileName, 0);
  await untilPainted();
  const steps = openFontInSteps(path, fontFiles(system));
  for (let pause = Date.now() + SLICE_MS; ; ) {
    const { done, value } = steps.next();
    if (done) return { ...value, fileName };
    if (Date.now() < pause) continue;
    if (!tell(fileName, value)) return null;
    await untilPainted();
    pause = Date.now() + SLICE_MS;
  }
}

/** The panel stands still for so long while it reads, and then shows how far it is. */
const SLICE_MS = 40;

/** After what has changed is on the screen. A panel that nobody sees paints nothing, and does not wait for long. */
function untilPainted(): Promise<void> {
  return new Promise((resolve) => {
    const late = window.setTimeout(resolve, 100);
    window.requestAnimationFrame(() => {
      window.clearTimeout(late);
      window.setTimeout(resolve, 0);
    });
  });
}
