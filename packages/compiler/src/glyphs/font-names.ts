/** Glyph names as a font can store them, in post and CFF. */
import type { GlyphData } from "@ductus/shared";
import { addTechnicalWarning } from "../options.js";

/** Printable ASCII without what PostScript gives a meaning, up to 63 characters. */
const STORABLE = /^[!#$&'*-.0-;=?-Z\\^-z|~]{1,63}$/;
const NOT_STORABLE = /[^!#$&'*-.0-;=?-Z\\^-z|~]/g;

/** `uni011F` or `u1F600`, which readers understand as the character. */
function unicodeName(codepoint: number): string {
  const hex = codepoint.toString(16).toUpperCase();
  return codepoint > 0xffff ? `u${hex}` : `uni${hex.padStart(4, "0")}`;
}

/** The name of each glyph in the font; names that it cannot store are replaced and reported. */
export function fontGlyphNames(glyphs: readonly GlyphData[], warnings: string[]): string[] {
  const used = new Set(glyphs.map(({ name }) => name).filter((name) => STORABLE.test(name)));
  return glyphs.map(({ name, unicode }, gid) => {
    if (STORABLE.test(name)) return name;
    // Without a character, what is left of the name: g.alt for ğ.alt.
    const plain = name.normalize("NFD").replace(NOT_STORABLE, "").slice(0, 56);
    const base = unicode !== null && unicode !== undefined ? unicodeName(unicode) : plain || `glyph${gid}`;
    let stored = base;
    for (let n = 1; used.has(stored); n++) stored = `${base}.${n}`;
    used.add(stored);
    addTechnicalWarning(warnings, `Glyph name '${name}' cannot be stored in a font; it is written as '${stored}'`);
    return stored;
  });
}
