/** Windows LCID <-> BCP-47 language tag mapping and Mac name-record encoding decoders. */

/** Windows LCID to canonical BCP-47 tag (common OpenType font locales). */
export const LCID_TO_TAG: Record<number, string> = {
  0x0401: "ar",
  0x0402: "bg",
  0x0403: "ca",
  0x0404: "zh-Hant",
  0x0405: "cs",
  0x0406: "da",
  0x0407: "de",
  0x0408: "el",
  0x0409: "en",
  0x040b: "fi",
  0x040c: "fr",
  0x040d: "he",
  0x040e: "hu",
  0x040f: "is",
  0x0410: "it",
  0x0411: "ja",
  0x0412: "ko",
  0x0413: "nl",
  0x0414: "nb",
  0x0415: "pl",
  0x0416: "pt-BR",
  0x0418: "ro",
  0x0419: "ru",
  0x041a: "hr",
  0x041b: "sk",
  0x041c: "sq",
  0x041d: "sv",
  0x041e: "th",
  0x041f: "tr",
  0x0420: "ur",
  0x0421: "id",
  0x0422: "uk",
  0x0423: "be",
  0x0424: "sl",
  0x0425: "et",
  0x0426: "lv",
  0x0427: "lt",
  0x0429: "fa",
  0x042a: "vi",
  0x042b: "hy",
  0x042c: "az",
  0x042d: "eu",
  0x042f: "mk",
  0x0437: "ka",
  0x0439: "hi",
  0x043e: "ms",
  0x043f: "kk",
  0x0440: "ky",
  0x0443: "uz",
  0x0444: "tt",
  0x0445: "bn",
  0x0449: "ta",
  0x044a: "te",
  0x044b: "kn",
  0x044c: "ml",
  0x044e: "mr",
  0x0451: "bo",
  0x0453: "km",
  0x0454: "lo",
  0x0455: "my",
  0x0456: "gl",
  0x0461: "ne",
  0x0804: "zh-Hans",
  0x0809: "en-GB",
  0x080a: "es-MX",
  0x080c: "fr-BE",
  0x0810: "it-CH",
  0x0813: "nl-BE",
  0x0814: "nn",
  0x0816: "pt",
  0x081a: "sr-Latn",
  0x0c04: "zh-HK",
  0x0c07: "de-AT",
  0x0c0a: "es",
  0x0c0c: "fr-CA",
  0x0c1a: "sr",
  0x1004: "zh-SG",
  0x1007: "de-LU",
  0x100c: "fr-CH",
  0x1404: "zh-MO",
};

const TAG_TO_LCID = new Map<string, number>();
for (const [id, tag] of Object.entries(LCID_TO_TAG)) {
  TAG_TO_LCID.set(tag.toLowerCase(), Number(id));
}
// Common aliases
TAG_TO_LCID.set("en-us", 0x0409);
TAG_TO_LCID.set("zh-tw", 0x0404);
TAG_TO_LCID.set("zh-cn", 0x0804);
TAG_TO_LCID.set("no", 0x0414);
TAG_TO_LCID.set("dflt", 0x0409);
TAG_TO_LCID.set("eng", 0x0409);
TAG_TO_LCID.set("trk", 0x041f);
TAG_TO_LCID.set("jpn", 0x0411);
TAG_TO_LCID.set("zhs", 0x0804);
TAG_TO_LCID.set("zht", 0x0404);
TAG_TO_LCID.set("kor", 0x0412);
TAG_TO_LCID.set("deu", 0x0407);
TAG_TO_LCID.set("fra", 0x040c);
TAG_TO_LCID.set("esp", 0x0c0a);
TAG_TO_LCID.set("rus", 0x0419);
TAG_TO_LCID.set("ara", 0x0401);
TAG_TO_LCID.set("heb", 0x040d);
TAG_TO_LCID.set("ell", 0x0408);
TAG_TO_LCID.set("ita", 0x0410);
TAG_TO_LCID.set("nld", 0x0413);
TAG_TO_LCID.set("pol", 0x0415);
TAG_TO_LCID.set("por", 0x0816);
TAG_TO_LCID.set("vie", 0x042a);
TAG_TO_LCID.set("tha", 0x041e);
TAG_TO_LCID.set("swe", 0x041d);
TAG_TO_LCID.set("dan", 0x0406);
TAG_TO_LCID.set("fin", 0x040b);
TAG_TO_LCID.set("ces", 0x0405);
TAG_TO_LCID.set("hun", 0x040e);
TAG_TO_LCID.set("ron", 0x0418);
TAG_TO_LCID.set("ukr", 0x0422);

/** Mac language ID to BCP-47 tag (common entries). */
export const MAC_LANG_TO_TAG: Record<number, string> = {
  0: "en",
  1: "fr",
  2: "de",
  3: "it",
  4: "nl",
  5: "sv",
  6: "es",
  7: "da",
  8: "pt",
  9: "nb",
  10: "he",
  11: "ja",
  12: "ar",
  13: "fi",
  14: "el",
  15: "is",
  17: "tr",
  18: "hr",
  19: "zh-Hant",
  20: "ur",
  21: "hi",
  22: "th",
  23: "ko",
  24: "lt",
  25: "pl",
  26: "hu",
  27: "et",
  28: "lv",
  32: "ru",
  33: "zh-Hans",
  36: "sk",
  37: "ro",
  38: "cs",
  39: "sl",
  40: "ca",
  42: "sr",
  44: "bg",
  45: "uk",
  47: "be",
  80: "vi",
};

/** Maps a Windows LCID to a BCP-47 tag, falling back to hex `x-win-XXXX`. */
export function tagForWindowsLanguage(lcid: number): string {
  return LCID_TO_TAG[lcid] ?? `x-win-${lcid.toString(16).padStart(4, "0")}`;
}

/** Maps a BCP-47 tag (or common 3-letter alias) to a Windows LCID, or null if none exists. */
export function windowsLanguageForTag(tag: string): number | null {
  const key = tag.trim().toLowerCase();
  const known = TAG_TO_LCID.get(key);
  if (known !== undefined) return known;
  const hex = /^x-win-([0-9a-f]{1,4})$/.exec(key);
  if (hex) return parseInt(hex[1], 16);
  const primary = key.split("-")[0];
  return TAG_TO_LCID.get(primary) ?? null;
}

const MAC_ENCODING_NAMES: Record<number, string> = {
  0: "macintosh",
  1: "shift_jis",
  2: "big5",
  3: "euc-kr",
  7: "x-mac-cyrillic",
  25: "gb18030",
};

/** Decodes a Mac platform (platformID = 1) name record, or returns null when no decoder is available. */
export function decodeMacName(bytes: Uint8Array, encoding: number): string | null {
  const charset = MAC_ENCODING_NAMES[encoding];
  if (!charset) return null;
  try {
    return new TextDecoder(charset).decode(bytes).replace(/\0/g, "").trim();
  } catch {
    return null;
  }
}
