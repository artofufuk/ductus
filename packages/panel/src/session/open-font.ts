/** File > Open for fonts: into a new document, with its letters on artboards. */
import { hasOutline } from "@ductus/font-engine";
import { askUser, reasonOf, showAlert } from "../lib/alert";
import { lettersToBeginWith, MOST_ARTBOARDS } from "../lib/letters";
import { pickFont } from "../lib/open-font";
import { activeDrawing } from "../state/project-store";
import type { ArtboardSession } from "./artboard-session";

/** From here on it is asked whether to draw every glyph of a font that is opened. */
const MANY_GLYPHS = 300;
/** Measured in Illustrator 2027 on an M2. */
const GLYPHS_PER_MINUTE = 1100;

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
    const isWhole = drawable.length <= MANY_GLYPHS || (!isTooMany && (await askWhetherToDrawAll(font.familyName, drawable.length)));
    const names = isWhole ? undefined : lettersToBeginWith(drawable);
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

function askWhetherToDrawAll(familyName: string, count: number): Promise<boolean> {
  const minutes = Math.max(1, Math.round(count / GLYPHS_PER_MINUTE));
  return askUser(
    `"${familyName}" Has ${count} Glyphs`,
    `Drawing all of them takes about ${minutes} ${minutes === 1 ? "minute" : "minutes"}. Choose No to draw letters, figures and punctuation only. The other glyphs stay in the font, and get an artboard when you double-click them.`
  );
}
