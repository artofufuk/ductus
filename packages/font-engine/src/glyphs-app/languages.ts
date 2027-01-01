/** What Glyphs calls the languages of names, which it knows by their OpenType tags. */
import { tagForWindowsLanguage, windowsLanguageForTag } from "@ductus/compiler";

/** The numbers that Windows has for them, as glyphsLib lists them. */
const LANGUAGES: Readonly<Record<string, number>> = {
  AFK: 0x0436, ARA: 0x0c01, ASM: 0x044d, AZE: 0x042c, BEL: 0x0423, BEN: 0x0845, BGR: 0x0402, BRE: 0x047e,
  CAT: 0x0403, CSY: 0x0405, DAN: 0x0406, DEU: 0x0407, ELL: 0x0408, ENG: 0x0409, ESP: 0x0c0a, ETI: 0x0425,
  EUQ: 0x042d, FIN: 0x040b, FLE: 0x0813, FOS: 0x0438, FRA: 0x040c, FRI: 0x0462, GRN: 0x046f, GUJ: 0x0447,
  HAU: 0x0468, HIN: 0x0439, HRV: 0x041a, HUN: 0x040e, HVE: 0x042b, IRI: 0x083c, ISL: 0x040f, ITA: 0x0410,
  IWR: 0x040d, JPN: 0x0411, KAN: 0x044b, KAT: 0x0437, KAZ: 0x043f, KHM: 0x0453, KOK: 0x0457, KOR: 0x0412,
  LAO: 0x0454, LSB: 0x082e, LTH: 0x0427, LVI: 0x0426, MAR: 0x044e, MKD: 0x042f, MLR: 0x044c, MLY: 0x043e,
  MOL: 0x0818, MNG: 0x0352, MTS: 0x043a, NEP: 0x0461, NLD: 0x0413, NOB: 0x0414, ORI: 0x0448, PAN: 0x0446,
  PAS: 0x0463, PLK: 0x0415, PTG: 0x0816, "PTG-BR": 0x0416, RMS: 0x0417, ROM: 0x0418, RUS: 0x0419, SAN: 0x044f,
  SKY: 0x041b, SLV: 0x0424, SQI: 0x041c, SRB: 0x081a, SVE: 0x041d, TAM: 0x0449, TAT: 0x0444, TEL: 0x044a,
  THA: 0x041e, TIB: 0x0451, TRK: 0x041f, UKR: 0x0422, URD: 0x0420, USB: 0x042e, UYG: 0x0480, UZB: 0x0443,
  VIT: 0x042a, WEL: 0x0452, ZHH: 0x0c04, ZHS: 0x0804, ZHT: 0x0404,
};
const TAG_OF = new Map(Object.entries(LANGUAGES).map(([tag, number]) => [number, tag]));

/** `JPN` for `ja`; undefined for a language that Glyphs has no tag for. */
export function glyphsLanguage(language: string): string | undefined {
  const number = windowsLanguageForTag(language);
  const tag = number === null ? undefined : TAG_OF.get(number);
  // Only where the way back leads to the same language
  return tag !== undefined && languageOfGlyphs(tag) === language ? tag : undefined;
}

/** `ja` for `JPN`; what it is not known for stays as it is. */
export function languageOfGlyphs(tag: string): string {
  const number = LANGUAGES[tag];
  return number === undefined ? tag : tagForWindowsLanguage(number);
}
