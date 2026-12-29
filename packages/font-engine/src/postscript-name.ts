/** ASCII PostScript names and collision-free style name sets. */
import type { FontProject } from "@ductus/shared";

const NON_DECOMPOSING: Readonly<Record<string, string>> = {
  ı: "i", İ: "I", ø: "o", Ø: "O", ł: "l", Ł: "L", ß: "ss", ẞ: "SS",
  æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", đ: "d", Đ: "D", ð: "d", Ð: "D",
  þ: "th", Þ: "TH", ħ: "h", Ħ: "H", ŧ: "t", Ŧ: "T", ŋ: "n", Ŋ: "N",
};

const MAX_POSTSCRIPT_LENGTH = 63;

/** Letters and digits in ASCII, transliterating common Latin characters that do not decompose. */
export function asciiName(text: string): string {
  const replaced = text.replace(/[ıİøØłŁßẞæÆœŒđĐðÐþÞħĦŧŦŋŊ]/g, (ch) => NON_DECOMPOSING[ch] ?? ch);
  return replaced.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]/g, "");
}

/** A PostScript name from family and style, falling back to weight when the style has no ASCII characters. */
export function postscriptNameOf(family: string, style: string, weight?: number): string {
  const fam = asciiName(family) || "Untitled";
  const sty = asciiName(style) || (weight !== undefined && Number.isFinite(weight) ? `W${Math.round(weight)}` : "Regular");
  return `${fam}-${sty}`;
}

/**
 * Ensures every font in a style set has a unique PostScript name (case-insensitively).
 * Explicit instance names stay untouched; if two explicit names collide, throws an error.
 */
export function uniqueStyleFonts(
  fonts: readonly FontProject[],
  explicitPostscriptNames?: readonly (string | undefined)[]
): FontProject[] {
  const reserved = new Set<string>();
  const explicitByIndex = fonts.map((_, i) => explicitPostscriptNames?.[i]?.trim() || undefined);
  for (const name of explicitByIndex) {
    if (!name) continue;
    const key = name.toLowerCase();
    if (reserved.has(key)) throw new Error(`Two styles share the PostScript name '${name}'`);
    reserved.add(key);
  }

  const used = new Set<string>(reserved);
  return fonts.map((font, i) => {
    const explicit = explicitByIndex[i];
    if (explicit) return font.postscriptName === explicit ? font : { ...font, postscriptName: explicit };
    const base = (font.postscriptName || "Untitled-Regular").slice(0, MAX_POSTSCRIPT_LENGTH);
    let candidate = base;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) {
      const suffix = String(n);
      candidate = `${base.slice(0, MAX_POSTSCRIPT_LENGTH - suffix.length)}${suffix}`;
    }
    used.add(candidate.toLowerCase());
    return candidate === font.postscriptName ? font : { ...font, postscriptName: candidate };
  });
}
