/** File > Open for fonts: into a new document, with its letters on artboards. */
import type { FontProject } from "@ductus/shared";
import { reasonOf, showAlert } from "../lib/alert";
import { drawableLetters, lettersToBeginWith, MOST_ARTBOARDS } from "../lib/letters";
import { pickFont } from "../lib/open-font";
import type { ArtboardSession } from "./artboard-session";

/** Draws a font that was read into a new document, and tells what is not on artboards or missing. */
export async function showOpened(session: ArtboardSession, font: FontProject, { fileName, warnings }: { fileName: string; warnings: readonly string[] }): Promise<void> {
  const drawable = drawableLetters(font);
  const isTooMany = drawable.length > MOST_ARTBOARDS;
  const names = isTooMany ? lettersToBeginWith(drawable) : drawable.map(({ name }) => name);
  await session.draw(font, names, true);
  session.report(`Opened '${font.familyName}'`);
  if (isTooMany) {
    await showAlert(
      `${names.length} of ${drawable.length} Glyphs Are on Artboards`,
      `Illustrator allows ${MOST_ARTBOARDS} artboards in a document. The other glyphs of "${font.familyName}" are in the font as well, and get an artboard when you double-click them.`,
      false
    );
  }
  if (warnings.length > 0) {
    await showAlert(`Parts of "${fileName}" Were Not Read`, `The font is open. These parts are missing from it:\n\n${warnings.map((line) => `• ${line}`).join("\n")}`, false);
  }
}

export async function openFontFile(session: ArtboardSession): Promise<void> {
  if (session.isOpening) return;
  session.isOpening = true;
  let fileName = "";
  try {
    const picked = await pickFont((name, done) => session.report(done > 0 ? `Opening '${name}': ${Math.round(done * 100)}%` : `Opening '${name}'`));
    if (!picked) return;
    ({ fileName } = picked);
    await showOpened(session, picked.project, picked);
  } catch (error) {
    await showAlert(fileName ? `"${fileName}" Could Not Be Drawn` : "The Font Could Not Be Opened", reasonOf(error));
  } finally {
    session.isOpening = false;
  }
}
