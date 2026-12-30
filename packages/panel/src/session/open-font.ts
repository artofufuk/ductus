/** File > Open for fonts: into a new document, with its letters on artboards. */
import { hasOutline } from "@ductus/font-engine";
import { reasonOf, showAlert } from "../lib/alert";
import { lettersToBeginWith, MOST_ARTBOARDS } from "../lib/letters";
import { pickFont } from "../lib/open-font";
import { activeDrawing } from "../state/project-store";
import type { ArtboardSession } from "./artboard-session";

export async function openFontFile(session: ArtboardSession): Promise<void> {
  if (session.isOpening) return;
  session.isOpening = true;
  let fileName = "";
  try {
    const picked = await pickFont((name, done) => session.report(done > 0 ? `Opening '${name}': ${Math.round(done * 100)}%` : `Opening '${name}'`));
    if (!picked) return;
    ({ fileName } = picked);
    const { project: font, warnings } = picked;
    const drawable = Object.values(font.glyphs).filter((glyph) => hasOutline(activeDrawing(font, glyph)));
    const isTooMany = drawable.length > MOST_ARTBOARDS;
    const names = isTooMany ? lettersToBeginWith(drawable) : undefined;
    await session.draw(font, names, true);
    session.report(`Opened '${font.familyName}'`);
    if (isTooMany && names) {
      await showAlert(
        `${names.length} of ${drawable.length} Glyphs Are on Artboards`,
        `Illustrator allows ${MOST_ARTBOARDS} artboards in a document. The other glyphs of "${font.familyName}" are in the font as well, and get an artboard when you double-click them.`,
        false
      );
    }
    if (warnings.length > 0) {
      await showAlert(`Parts of "${fileName}" Were Not Read`, `The font is open. These parts are missing from it:\n\n${warnings.map((line) => `• ${line}`).join("\n")}`, false);
    }
  } catch (error) {
    await showAlert(fileName ? `"${fileName}" Could Not Be Drawn` : "The Font Could Not Be Opened", reasonOf(error));
  } finally {
    session.isOpening = false;
  }
}
