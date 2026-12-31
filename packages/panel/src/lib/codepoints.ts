import { isValidCodepoint } from "@ductus/font-engine";
import type { FontProject, GlyphData } from "@ductus/shared";
import type { StudioAction } from "../state/project-store";

/** "U+0041", with four digits at least. */
export const hexOf = (codepoint: number): string => `U+${codepoint.toString(16).toUpperCase().padStart(4, "0")}`;

/** For a letter without a character, dashes. */
export const codepointText = (unicode: number | null) => (unicode === null ? "----" : hexOf(unicode));

/** Changing the primary code point keeps the other mappings. Clearing removes them all. */
export function commitUnicode(project: FontProject, name: string, raw: string, dispatch: (action: StudioAction) => void) {
  const glyph = project.glyphs[name];
  if (!glyph) return;
  const text = raw.trim();
  let next: GlyphData;
  if (!text || text === "----") {
    if (glyph.unicode === null && glyph.character === undefined && glyph.unicodes === undefined) return;
    next = { ...glyph, unicode: null, character: undefined, unicodes: undefined };
  } else {
    const hex = text.replace(/^(?:U\+|0x)/i, "");
    const cp = /^[0-9a-f]{1,6}$/i.test(hex) ? parseInt(hex, 16) : NaN;
    if (!isValidCodepoint(cp)) {
      dispatch({ type: "SET_STATUS", message: "Invalid Unicode code point" });
      return;
    }
    if (cp === glyph.unicode) return;
    // One of the other mappings may become the primary one, and is no other then
    const others = glyph.unicodes?.filter((other) => other !== cp);
    next = { ...glyph, unicode: cp, character: String.fromCodePoint(cp), ...(others && { unicodes: others.length > 0 ? others : undefined }) };
  }
  dispatch({
    type: "COMMIT_PROJECT",
    project: { ...project, glyphs: { ...project.glyphs, [name]: next } },
    message: `${name} → ${codepointText(next.unicode)}`
  });
}
