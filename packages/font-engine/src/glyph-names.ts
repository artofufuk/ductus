import type { FontProject, GlyphData } from "@ductus/shared";

// Adobe Glyph List (AGL) mapping for common Latin, punctuation, symbols, and Turkish.
const CP_TO_NAME: Record<number, string> = {
  // ASCII
  0x0020: "space",
  0x0021: "exclam",
  0x0022: "quotedbl",
  0x0023: "numbersign",
  0x0024: "dollar",
  0x0025: "percent",
  0x0026: "ampersand",
  0x0027: "quotesingle",
  0x0028: "parenleft",
  0x0029: "parenright",
  0x002a: "asterisk",
  0x002b: "plus",
  0x002c: "comma",
  0x002d: "hyphen",
  0x002e: "period",
  0x002f: "slash",
  0x0030: "zero",
  0x0031: "one",
  0x0032: "two",
  0x0033: "three",
  0x0034: "four",
  0x0035: "five",
  0x0036: "six",
  0x0037: "seven",
  0x0038: "eight",
  0x0039: "nine",
  0x003a: "colon",
  0x003b: "semicolon",
  0x003c: "less",
  0x003d: "equal",
  0x003e: "greater",
  0x003f: "question",
  0x0040: "at",
  0x005b: "bracketleft",
  0x005c: "backslash",
  0x005d: "bracketright",
  0x005e: "asciicircum",
  0x005f: "underscore",
  0x0060: "grave",
  0x007b: "braceleft",
  0x007c: "bar",
  0x007d: "braceright",
  0x007e: "asciitilde",

  // Latin-1 Supplement
  0x00a0: "nbspace",
  0x00a1: "exclamdown",
  0x00a2: "cent",
  0x00a3: "sterling",
  0x00a4: "currency",
  0x00a5: "yen",
  0x00a6: "brokenbar",
  0x00a7: "section",
  0x00a8: "dieresis",
  0x00a9: "copyright",
  0x00aa: "ordfeminine",
  0x00ab: "guillemotleft",
  0x00ac: "logicalnot",
  0x00ad: "uni00AD",
  0x00ae: "registered",
  0x00af: "macron",
  0x00b0: "degree",
  0x00b1: "plusminus",
  0x00b2: "twosuperior",
  0x00b3: "threesuperior",
  0x00b4: "acute",
  0x00b5: "mu",
  0x00b6: "paragraph",
  0x00b7: "periodcentered",
  0x00b8: "cedilla",
  0x00b9: "onesuperior",
  0x00ba: "ordmasculine",
  0x00bb: "guillemotright",
  0x00bc: "onequarter",
  0x00bd: "onehalf",
  0x00be: "threequarters",
  0x00bf: "questiondown",
  0x00c0: "Agrave",
  0x00c1: "Aacute",
  0x00c2: "Acircumflex",
  0x00c3: "Atilde",
  0x00c4: "Adieresis",
  0x00c5: "Aring",
  0x00c6: "AE",
  0x00c7: "Ccedilla",
  0x00c8: "Egrave",
  0x00c9: "Eacute",
  0x00ca: "Ecircumflex",
  0x00cb: "Edieresis",
  0x00cc: "Igrave",
  0x00cd: "Iacute",
  0x00ce: "Icircumflex",
  0x00cf: "Idieresis",
  0x00d0: "Eth",
  0x00d1: "Ntilde",
  0x00d2: "Ograve",
  0x00d3: "Oacute",
  0x00d4: "Ocircumflex",
  0x00d5: "Otilde",
  0x00d6: "Odieresis",
  0x00d7: "multiply",
  0x00d8: "Oslash",
  0x00d9: "Ugrave",
  0x00da: "Uacute",
  0x00db: "Ucircumflex",
  0x00dc: "Udieresis",
  0x00dd: "Yacute",
  0x00de: "Thorn",
  0x00df: "germandbls",
  0x00e0: "agrave",
  0x00e1: "aacute",
  0x00e2: "acircumflex",
  0x00e3: "atilde",
  0x00e4: "adieresis",
  0x00e5: "aring",
  0x00e6: "ae",
  0x00e7: "ccedilla",
  0x00e8: "egrave",
  0x00e9: "eacute",
  0x00ea: "ecircumflex",
  0x00eb: "edieresis",
  0x00ec: "igrave",
  0x00ed: "iacute",
  0x00ee: "icircumflex",
  0x00ef: "idieresis",
  0x00f0: "eth",
  0x00f1: "ntilde",
  0x00f2: "ograve",
  0x00f3: "oacute",
  0x00f4: "ocircumflex",
  0x00f5: "otilde",
  0x00f6: "odieresis",
  0x00f7: "divide",
  0x00f8: "oslash",
  0x00f9: "ugrave",
  0x00fa: "uacute",
  0x00fb: "ucircumflex",
  0x00fc: "udieresis",
  0x00fd: "yacute",
  0x00fe: "thorn",
  0x00ff: "ydieresis",

  // Latin Extended-A
  0x0100: "Amacron",
  0x0101: "amacron",
  0x0102: "Abreve",
  0x0103: "abreve",
  0x0104: "Aogonek",
  0x0105: "aogonek",
  0x0106: "Cacute",
  0x0107: "cacute",
  0x0108: "Ccircumflex",
  0x0109: "ccircumflex",
  0x010a: "Cdotaccent",
  0x010b: "cdotaccent",
  0x010c: "Ccaron",
  0x010d: "ccaron",
  0x010e: "Dcaron",
  0x010f: "dcaron",
  0x0110: "Dcroat",
  0x0111: "dcroat",
  0x0112: "Emacron",
  0x0113: "emacron",
  0x0114: "Ebreve",
  0x0115: "ebreve",
  0x0116: "Edotaccent",
  0x0117: "edotaccent",
  0x0118: "Eogonek",
  0x0119: "eogonek",
  0x011a: "Ecaron",
  0x011b: "ecaron",
  0x011c: "Gcircumflex",
  0x011d: "gcircumflex",
  0x011e: "Gbreve",
  0x011f: "gbreve",
  0x0120: "Gdotaccent",
  0x0121: "gdotaccent",
  0x0122: "Gcommaaccent",
  0x0123: "gcommaaccent",
  0x0124: "Hcircumflex",
  0x0125: "hcircumflex",
  0x0126: "Hbar",
  0x0127: "hbar",
  0x0128: "Itilde",
  0x0129: "itilde",
  0x012a: "Imacron",
  0x012b: "imacron",
  0x012c: "Ibreve",
  0x012d: "ibreve",
  0x012e: "Iogonek",
  0x012f: "iogonek",
  0x0130: "Idotaccent",
  0x0131: "dotlessi",
  0x0132: "IJ",
  0x0133: "ij",
  0x0134: "Jcircumflex",
  0x0135: "jcircumflex",
  0x0136: "Kcommaaccent",
  0x0137: "kcommaaccent",
  0x0138: "kgreenlandic",
  0x0139: "Lacute",
  0x013a: "lacute",
  0x013b: "Lcommaaccent",
  0x013c: "lcommaaccent",
  0x013d: "Lcaron",
  0x013e: "lcaron",
  0x013f: "Ldot",
  0x0140: "ldot",
  0x0141: "Lslash",
  0x0142: "lslash",
  0x0143: "Nacute",
  0x0144: "nacute",
  0x0145: "Ncommaaccent",
  0x0146: "ncommaaccent",
  0x0147: "Ncaron",
  0x0148: "ncaron",
  0x0149: "napostrophe",
  0x014a: "Eng",
  0x014b: "eng",
  0x014c: "Omacron",
  0x014d: "omacron",
  0x014e: "Obreve",
  0x014f: "obreve",
  0x0150: "Ohungarumlaut",
  0x0151: "ohungarumlaut",
  0x0152: "OE",
  0x0153: "oe",
  0x0154: "Racute",
  0x0155: "racute",
  0x0156: "Rcommaaccent",
  0x0157: "rcommaaccent",
  0x0158: "Rcaron",
  0x0159: "rcaron",
  0x015a: "Sacute",
  0x015b: "sacute",
  0x015c: "Scircumflex",
  0x015d: "scircumflex",
  0x015e: "Scedilla",
  0x015f: "scedilla",
  0x0160: "Scaron",
  0x0161: "scaron",
  0x0162: "Tcommaaccent",
  0x0163: "tcommaaccent",
  0x0164: "Tcaron",
  0x0165: "tcaron",
  0x0166: "Tbar",
  0x0167: "tbar",
  0x0168: "Utilde",
  0x0169: "utilde",
  0x016a: "Umacron",
  0x016b: "umacron",
  0x016c: "Ubreve",
  0x016d: "ubreve",
  0x016e: "Uring",
  0x016f: "uring",
  0x0170: "Uhungarumlaut",
  0x0171: "uhungarumlaut",
  0x0172: "Uogonek",
  0x0173: "uogonek",
  0x0174: "Wcircumflex",
  0x0175: "wcircumflex",
  0x0176: "Ycircumflex",
  0x0177: "ycircumflex",
  0x0178: "Ydieresis",
  0x0179: "Zacute",
  0x017a: "zacute",
  0x017b: "Zdotaccent",
  0x017c: "zdotaccent",
  0x017d: "Zcaron",
  0x017e: "zcaron",
  0x017f: "longs",

  // Spacing modifier diacritics & combining marks
  0x02c6: "circumflex",
  0x02c7: "caron",
  0x02d8: "breve",
  0x02d9: "dotaccent",
  0x02da: "ring",
  0x02db: "ogonek",
  0x02dc: "tilde",
  0x02dd: "hungarumlaut",
  0x0300: "gravecomb",
  0x0301: "acutecomb",
  0x0302: "circumflexcomb",
  0x0303: "tildecomb",
  0x0304: "macroncomb",
  0x0306: "brevecomb",
  0x0307: "dotaccentcomb",
  0x0308: "dieresiscomb",
  0x030a: "ringcomb",
  0x030b: "hungarumlautcomb",
  0x030c: "caroncomb",
  0x0326: "commaaccentcomb",
  0x0327: "cedillacomb",
  0x0328: "ogonekcomb",

  // Common punctuation, typography & currency
  0x2013: "endash",
  0x2014: "emdash",
  0x2018: "quoteleft",
  0x2019: "quoteright",
  0x201a: "quotesinglbase",
  0x201c: "quotedblleft",
  0x201d: "quotedblright",
  0x201e: "quotedblbase",
  0x2020: "dagger",
  0x2021: "daggerdbl",
  0x2022: "bullet",
  0x2026: "ellipsis",
  0x2030: "perthousand",
  0x2039: "guilsinglleft",
  0x203a: "guilsinglright",
  0x2044: "fraction",
  0x20ac: "Euro",
  0x20ba: "liraTurkish",
  0x2122: "trademark",
  0x2212: "minus",
  0xfb01: "fi",
  0xfb02: "fl"
};

// Add A-Z and a-z
for (let cp = 0x41; cp <= 0x5a; cp++) {
  CP_TO_NAME[cp] = String.fromCharCode(cp);
}
for (let cp = 0x61; cp <= 0x7a; cp++) {
  CP_TO_NAME[cp] = String.fromCharCode(cp);
}

const NAME_TO_CP: Record<string, number> = {};
for (const [cpStr, name] of Object.entries(CP_TO_NAME)) {
  NAME_TO_CP[name] = Number(cpStr);
}
// Extra common aliases
NAME_TO_CP["nonbreakingspace"] = 0x00a0;
NAME_TO_CP["middot"] = 0x00b7;
NAME_TO_CP["idotless"] = 0x0131;

/** Returns the AGL glyph name for a Unicode codepoint, or uniXXXX / uXXXXX fallback. */
export function glyphNameForCodepoint(cp: number): string {
  const known = CP_TO_NAME[cp];
  if (known) return known;
  if (cp <= 0xffff) {
    return "uni" + cp.toString(16).toUpperCase().padStart(4, "0");
  }
  return "u" + cp.toString(16).toUpperCase().padStart(5, "0");
}

/** The one character that a text is, whether its accent is a character of its own or not. */
function onlyCharacter(text: string): number | null {
  // A character for compatibility, as U+F900, would become another one
  const [first, ...more] = [...text].length > 1 ? text.normalize("NFC") : text;
  if (first === undefined || more.length > 0) return null;
  const cp = first.codePointAt(0)!;
  return cp > 0x20 && (cp < 0x7f || cp > 0xa0) && (cp < 0xd800 || cp > 0xdfff) ? cp : null;
}

/** Returns the Unicode codepoint for a glyph name, or null if not mapped. Artboards are also named by the character itself, or as U+6C38. */
export function codepointForGlyphName(name: string): number | null {
  if (Object.prototype.hasOwnProperty.call(NAME_TO_CP, name)) {
    return NAME_TO_CP[name];
  }
  const character = onlyCharacter(name);
  if (character !== null) return character;
  const uniMatch = /^uni([0-9A-Fa-f]{4})$/.exec(name);
  if (uniMatch) {
    return parseInt(uniMatch[1], 16);
  }
  const uMatch = /^(?:u|U\+)([0-9A-Fa-f]{4,6})$/.exec(name);
  if (uMatch) {
    const cp = parseInt(uMatch[1], 16);
    if (cp <= 0x10ffff) return cp;
  }
  return null;
}

const byCodepointCache = new WeakMap<
  Record<string, GlyphData>,
  { order: readonly string[] | undefined; map: Map<number, string> }
>();

const isValidCodepoint = (cp: unknown): cp is number =>
  typeof cp === "number" && Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff);

function addGlyphCodepoints(map: Map<number, string>, name: string, glyph: GlyphData): void {
  const candidates = [glyph.unicode, ...(glyph.unicodes ?? [])];
  for (const cp of candidates) {
    if (isValidCodepoint(cp) && !map.has(cp)) map.set(cp, name);
  }
}

/**
 * Returns a cached map from Unicode codepoint to the winning glyph name in the project.
 * Matches compiler cmap order: `.notdef`, `space`, `glyphOrder`, then remaining exported glyphs,
 * followed by unexported glyphs as a fallback.
 */
export function glyphMapByCodepoint(project: Pick<FontProject, "glyphs" | "glyphOrder">): ReadonlyMap<number, string> {
  const cached = byCodepointCache.get(project.glyphs);
  if (cached && cached.order === project.glyphOrder) return cached.map;

  const map = new Map<number, string>();
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const name of [".notdef", "space", ...(project.glyphOrder ?? []), ...Object.keys(project.glyphs)]) {
    if (!seen.has(name) && Object.prototype.hasOwnProperty.call(project.glyphs, name)) {
      seen.add(name);
      ordered.push(name);
    }
  }
  for (const name of ordered) {
    const glyph = project.glyphs[name];
    if (glyph.export !== false) addGlyphCodepoints(map, name, glyph);
  }
  for (const name of ordered) {
    const glyph = project.glyphs[name];
    if (glyph.export === false) addGlyphCodepoints(map, name, glyph);
  }
  byCodepointCache.set(project.glyphs, { order: project.glyphOrder, map });
  return map;
}

/** Finds the glyph name in `project` mapped to the given Unicode code point, if any. */
export function glyphNameForCharacter(project: FontProject, codepoint: number): string | undefined {
  return glyphMapByCodepoint(project).get(codepoint);
}

/** Finds the glyph name in `project` mapped to a single Unicode character, if any. */
export function glyphNameForChar(project: FontProject, char: string): string | undefined {
  if ([...char].length !== 1) return undefined;
  const cp = char.codePointAt(0);
  if (cp === undefined) return undefined;
  return glyphMapByCodepoint(project).get(cp);
}
