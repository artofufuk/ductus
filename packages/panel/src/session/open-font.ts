/** File > Open for fonts: into a new document, with its letters on artboards. */
import type { FontProject } from "@ductus/shared";
import { reasonOf, showAlert } from "../lib/alert";
import { drawableLetters, lettersToBeginWith, MOST_ARTBOARDS } from "../lib/letters";
import { pickFont, type ChooseCollectionFont } from "../lib/open-font";
import type { ArtboardSession } from "./artboard-session";

/** Draws a font that was read into a new document, and tells what is not on artboards or missing. */
export async function showOpened(session: ArtboardSession, font: FontProject, { fileName, warnings }: { fileName: string; warnings: readonly string[] }): Promise<void> {
  const drawable = drawableLetters(font);
  const isTooMany = drawable.length > MOST_ARTBOARDS;
  const names = isTooMany ? lettersToBeginWith(drawable) : drawable.map(({ name }) => name);
  const { isStopped } = await session.draw(font, names, true);
  if (!isStopped) session.report(`Opened '${font.familyName}'`);
  if (isTooMany && !isStopped) {
    await showAlert(
      `${names.length} of ${drawable.length} Glyphs Are on Artboards`,
      `Illustrator allows ${MOST_ARTBOARDS} artboards in a document. The other ${drawable.length - names.length} glyphs of "${font.familyName}" are in the font as well. Click one in the panel to give it an artboard: a glyph that you have not worked on makes room for it. "Next Glyphs on Artboards" in the menu of the panel shows the next ones all at once.`,
      false
    );
  }
  if (warnings.length > 0) {
    await showAlert(`Parts of "${fileName}" Were Not Read`, `The font is open. These parts are missing from it:\n\n${warnings.map((line) => `• ${line}`).join("\n")}`, false);
  }
}

export async function openFontFile(session: ArtboardSession, chooseFont?: ChooseCollectionFont): Promise<void> {
  if (session.isOpening) return;
  session.isOpening = true;
  session.beginStoppable();
  let fileName = "";
  try {
    const picked = await pickFont((name, done) => {
      session.report(done > 0 ? `Opening '${name}': ${Math.round(done * 100)}%` : `Opening '${name}'`, true);
      return !session.hasStopped;
    }, chooseFont);
    if (!picked) return session.hasStopped ? session.report("The font was not opened") : undefined;
    ({ fileName } = picked);
    await showOpened(session, picked.project, picked);
  } catch (error) {
    session.report(fileName ? `"${fileName}" could not be drawn` : "The font could not be opened");
    await showAlert(fileName ? `"${fileName}" Could Not Be Drawn` : "The Font Could Not Be Opened", reasonOf(error));
  } finally {
    session.isOpening = false;
  }
}
