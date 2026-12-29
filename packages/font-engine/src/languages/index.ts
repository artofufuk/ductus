/** Which languages a font can set, by the letters that the Unicode CLDR gives for each. */
import { hasOutline } from "../packed-glyph.js";
import type { FontProject } from "@ductus/shared";
import { COUNTRY_NAMES, LANGUAGE_ROWS } from "./languages.generated.js";
import { SAMPLE_TEXTS } from "./samples.js";

export interface Language {
  /** BCP 47: tr, sr-Latn */
  tag: string;
  /** English display name from Unicode CLDR. */
  name: string;
  /** ISO 15924: Latn, Cyrl */
  script: string;
  /** How many people use it, roughly. */
  users: number;
  /** ISO 3166: where it is an official language. */
  countries: readonly string[];
  letters: readonly number[];
}

/** English display name for an ISO 3166 country code from Unicode CLDR. */
export const countryName = (code: string): string => COUNTRY_NAMES[code] ?? code;

export interface LanguageCoverage {
  language: Language;
  /** Letters that the font has not, not even in parts. */
  missing: number[];
  /** From 0 to 1. */
  share: number;
  /** Features without which its letters do not join. */
  missingFeatures: string[];
}

function unpack(runs: string): number[] {
  const codePoints: number[] = [];
  let end = 0;
  for (const run of runs.split(" ")) {
    const [gap, more = "0"] = run.split("+");
    end += parseInt(gap, 36);
    codePoints.push(end);
    for (let i = parseInt(more, 36); i > 0; i--) codePoints.push(++end);
  }
  return codePoints;
}

let languages: Language[] | null = null;

/** All of them, the ones that most people use first. */
export function allLanguages(): readonly Language[] {
  languages ??= LANGUAGE_ROWS.map(([tag, script, thousands, countries, letters, name]) => ({
    tag,
    name,
    script,
    users: thousands * 1000,
    countries: countries === "" ? [] : countries.split(" "),
    letters: unpack(letters)
  }));
  return languages;
}

const RIGHT_TO_LEFT = new Set(["Arab", "Hebr", "Syrc", "Thaa", "Nkoo", "Adlm", "Rohg"]);
export const isRightToLeft = ({ script }: Language): boolean => RIGHT_TO_LEFT.has(script);

/** Scripts whose letters have other shapes at the start, in the middle and at the end of a word. */
const JOINING = new Set(["Arab", "Syrc", "Nkoo", "Adlm", "Rohg", "Mong"]);
const JOINING_FEATURES = ["init", "medi", "fina"];

/** The characters that have a drawing, or stand for one in parts. */
export function drawnCharacters(project: FontProject): Set<number> {
  const characters = new Set<number>();
  for (const glyph of Object.values(project.glyphs)) {
    if (!hasOutline(glyph) && (glyph.components ?? []).length === 0) continue;
    for (const cp of [glyph.unicode, ...(glyph.unicodes ?? [])]) if (typeof cp === "number") characters.add(cp);
  }
  return characters;
}

export function languageCoverage(characters: ReadonlySet<number>, features: ReadonlySet<string>): LanguageCoverage[] {
  // A program puts an accented letter together when the font has its parts
  const known = new Map<number, boolean>();
  const has = (cp: number): boolean => {
    let answer = known.get(cp);
    if (answer === undefined) {
      const parts = [...String.fromCodePoint(cp).normalize("NFD")];
      answer = characters.has(cp) || (parts.length > 1 && parts.every((part) => characters.has(part.codePointAt(0)!)));
      known.set(cp, answer);
    }
    return answer;
  };
  return allLanguages().map((language) => {
    const missing = language.letters.filter((cp) => !has(cp));
    return {
      language,
      missing,
      share: 1 - missing.length / language.letters.length,
      missingFeatures: JOINING.has(language.script) ? JOINING_FEATURES.filter((tag) => !features.has(tag)) : []
    };
  });
}

/** Of a font that is being made. `code` is its feature code, generated parts included. */
export function projectLanguages(project: FontProject, code: string): LanguageCoverage[] {
  const features = new Set([...code.matchAll(/\bfeature\s+(\w{4})\s*\{/g)].map(([, tag]) => tag));
  return languageCoverage(drawnCharacters(project), features);
}

/** Text to try a language with: a sentence where there is one, or its letters. */
export function sampleText(language: Language): string {
  const text = SAMPLE_TEXTS[language.tag];
  if (text) return text;
  const letters = language.letters.filter((cp) => !/\p{M}/u.test(String.fromCodePoint(cp))).slice(0, 120);
  const words: string[] = [];
  for (let i = 0; i < letters.length; i += 6) words.push(String.fromCodePoint(...letters.slice(i, i + 6)));
  return words.join(" ");
}
