/** Substitution features that follow from glyph names, such as `a.smcp` or `f_i`. */
import type { FontProject } from "@ductus/shared";

type Glyphs = ReadonlySet<string>;

/** Rules of one feature, given the names of the exported glyphs. */
type Rules = (glyphs: Glyphs, project?: FontProject) => string[];

const JOINING_SCRIPT_RE = /\p{Script=Arabic}|\p{Script=Syriac}|\p{Script=Nko}|\p{Script=Adlam}|\p{Script=Hanifi_Rohingya}|\p{Script=Mongolian}/u;
const SYRIAC_SCRIPT_RE = /\p{Script=Syriac}/u;

function baseGlyphName(name: string): string {
  const dot = name.indexOf(".");
  return dot >= 0 ? name.slice(0, dot) : name;
}

function isSyriacBase(base: string, project?: FontProject): boolean {
  if (/-(?:syr|syrc)$/i.test(base) || /^uni07[0-4][0-9A-Fa-f]$/i.test(base)) return true;
  const cp = project?.glyphs[base]?.unicode;
  return typeof cp === "number" && SYRIAC_SCRIPT_RE.test(String.fromCodePoint(cp));
}

function isJoiningBase(base: string, project?: FontProject): boolean {
  if (isSyriacBase(base, project)) return true;
  if (/-(?:ar|nko|adlm|rohg|mong)$/i.test(base)) return true;
  if (/^uni(?:06[0-9A-Fa-f]{2}|07[5-7][0-9A-Fa-f]|07[C-F][0-9A-Fa-f]|08[A-Fa-f][0-9A-Fa-f]|18[0-9A-Fa-f]{2})$/i.test(base)) return true;
  if (/^u1E9[0-5][0-9A-Fa-f]$/i.test(base)) return true;
  const cp = project?.glyphs[base]?.unicode;
  return typeof cp === "number" && JOINING_SCRIPT_RE.test(String.fromCodePoint(cp));
}

/** Joining forms only for glyphs belonging to joining scripts (Arabic, Syriac, N'Ko, Adlam, Rohingya, Mongolian). */
function joiningBySuffix(suffix: string, syriacOnly = false): Rules {
  return (glyphs, project) => {
    const out: string[] = [];
    for (const name of glyphs) {
      if (!name.endsWith(suffix)) continue;
      const base = name.slice(0, -suffix.length);
      if (!glyphs.has(base)) continue;
      const ok = syriacOnly ? isSyriacBase(baseGlyphName(base), project) : isJoiningBase(baseGlyphName(base), project);
      if (ok) out.push(`sub ${base} by ${name};`);
    }
    return out;
  };
}

const LAM_ALEF_PAIRS: readonly [lam: string, alef: string, target: string][] = [
  ["lam-ar", "alef-ar", "lam_alef-ar"],
  ["lam-ar", "alefMadda-ar", "lam_alefMadda-ar"],
  ["lam-ar", "alefHamzaabove-ar", "lam_alefHamzaabove-ar"],
  ["lam-ar", "alefHamzabelow-ar", "lam_alefHamzabelow-ar"],
  ["lam-ar", "alefWasla-ar", "lam_alefWasla-ar"],
  ["uni0644", "uni0627", "uni0644_uni0627"],
  ["uni0644", "uni0622", "uni0644_uni0622"],
  ["uni0644", "uni0623", "uni0644_uni0623"],
  ["uni0644", "uni0625", "uni0644_uni0625"],
  ["uni0644", "uni0671", "uni0644_uni0671"],
];

/** Required Arabic Lam-Alef ligatures (isolated and final forms), ignoring vowel marks. */
const requiredLigatures: Rules = (glyphs) => {
  const rules: string[] = [];
  for (const [lam, alef, target] of LAM_ALEF_PAIRS) {
    const lamInit = `${lam}.init`;
    const lamMedi = `${lam}.medi`;
    const alefFina = `${alef}.fina`;
    if (glyphs.has(lamInit) && glyphs.has(alefFina) && glyphs.has(target)) {
      rules.push(`sub ${lamInit} ${alefFina} by ${target};`);
    }
    if (glyphs.has(lamInit) && glyphs.has(alefFina) && glyphs.has(`${target}.isol`) && !glyphs.has(target)) {
      rules.push(`sub ${lamInit} ${alefFina} by ${target}.isol;`);
    }
    if (glyphs.has(lamMedi) && glyphs.has(alefFina) && glyphs.has(`${target}.fina`)) {
      rules.push(`sub ${lamMedi} ${alefFina} by ${target}.fina;`);
    }
  }
  return rules.length > 0 ? ["lookupflag IgnoreMarks;", ...rules] : [];
};

interface Ligature {
  components: string[];
  name: string;
}

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

const ligature = (name: string, components = name.split("_")): Ligature => ({ name, components });

/** For the same letters, the first name that the project has is used. */
const STANDARD_LIGATURES = [
  ...["f_f_i", "f_f_l", "f_f", "f_i"].map((name) => ligature(name)),
  ligature("fi", ["f", "i"]),
  ligature("f_l"),
  ligature("fl", ["f", "l"]),
];
const DISCRETIONARY_LIGATURES = ["c_t", "s_t", "T_h"].map((name) => ligature(name));

/** The glyph that localized forms of `i` keep their dot with, in Turkish and Azeri. */
export function dottedITarget(glyphs: Glyphs): string | undefined {
  return glyphs.has("i") ? ["i.loclTRK", "idotaccent"].find((name) => glyphs.has(name)) : undefined;
}

/** `glyph` by the first of `replacements` that exists. */
function single(glyphs: Glyphs, glyph: string, ...replacements: string[]): string[] {
  const replacement = replacements.find((name) => glyphs.has(name));
  return glyphs.has(glyph) && replacement !== undefined ? [`sub ${glyph} by ${replacement};`] : [];
}

/** Every glyph by the one with the same name and one of `suffixes`. */
function bySuffix(glyphs: Glyphs, ...suffixes: string[]): string[] {
  return [...glyphs].flatMap((name) => {
    const suffix = suffixes.find((end) => name.endsWith(end));
    return suffix === undefined ? [] : single(glyphs, name.slice(0, -suffix.length), name);
  });
}

/** One rule per letter sequence whose glyphs all exist, the first of `candidates` that has it. */
function ligatures(glyphs: Glyphs, candidates: Ligature[]): string[] {
  const names = new Map<string, string>();
  for (const { name, components } of candidates) {
    const sequence = components.join(" ");
    if (!names.has(sequence) && glyphs.has(name) && components.every((glyph) => glyphs.has(glyph))) names.set(sequence, name);
  }
  return [...names].map(([sequence, name]) => `sub ${sequence} by ${name};`);
}

/** Every ligature named after its letters and `suffix`, such as `c_t.dlig`. */
function ligaturesBySuffix(glyphs: Glyphs, suffix: string): Ligature[] {
  const named = [...glyphs].filter((name) => name.endsWith(suffix));
  return named.map((name) => ligature(name, name.slice(0, -suffix.length).split("_"))).filter(({ components }) => components.length >= 2);
}

function fraction(glyphs: Glyphs, numerator: string, denominator: string, name: string): string[] {
  return ligatures(glyphs, [ligature(name, [numerator, "slash", denominator])]);
}

const digitForms =
  (...suffixes: string[]): Rules =>
  (glyphs) =>
    DIGITS.flatMap((digit) => single(glyphs, digit, ...suffixes.map((suffix) => digit + suffix)));

/** Small capitals from capitals: an explicit `X.c2sc` glyph wins over the one of the lowercase letter. */
const capitalsToSmallCapitals: Rules = (glyphs) => {
  const capitals = [...glyphs].filter((name) => /^[A-Z]$/.test(name));
  const fromLowercase = capitals.flatMap((name) => single(glyphs, name, `${name.toLowerCase()}.smcp`, `${name.toLowerCase()}.sc`));
  return [...bySuffix(glyphs, ".c2sc"), ...fromLowercase];
};

const stylisticSets = Array.from({ length: 20 }, (_, i): [string, Rules] => {
  const tag = `ss${String(i + 1).padStart(2, "0")}`;
  return [tag, (glyphs) => bySuffix(glyphs, `.${tag}`)];
});

/**
 * Rules by feature, in the order the features are written. Where two rules
 * replace the same glyph the first one counts.
 */
export const SUBSTITUTIONS: readonly (readonly [tag: string, rules: Rules])[] = [
  [
    "locl",
    (glyphs) => {
      const target = dottedITarget(glyphs);
      const rule = `sub i by ${target};`;
      return target === undefined ? [] : ["script latn;", "language TRK;", rule, "language AZE;", rule];
    },
  ],
  [
    "frac",
    (glyphs) => [
      ...fraction(glyphs, "one", "two", "onehalf"),
      ...fraction(glyphs, "one", "four", "onequarter"),
      ...fraction(glyphs, "three", "four", "threequarters"),
    ],
  ],
  ["sups", (glyphs) => [...bySuffix(glyphs, ".sups"), ...["one", "two", "three"].flatMap((digit) => single(glyphs, digit, `${digit}superior`))]],
  ["subs", (glyphs) => bySuffix(glyphs, ".subs", ".sinf")],
  ["ordn", (glyphs) => [...single(glyphs, "a", "ordfeminine"), ...single(glyphs, "o", "ordmasculine")]],
  ["smcp", (glyphs) => bySuffix(glyphs, ".smcp", ".sc").filter((rule) => /^sub [a-z]/.test(rule))],
  ["c2sc", capitalsToSmallCapitals],
  ["case", (glyphs) => bySuffix(glyphs, ".case")],
  ["vert", (glyphs) => bySuffix(glyphs, ".vert")],
  ["tnum", digitForms(".tnum", ".tf")],
  ["onum", digitForms(".onum", ".osf")],
  ["zero", (glyphs) => single(glyphs, "zero", "zero.zero", "zero.slash")],
  ["isol", joiningBySuffix(".isol")],
  ["fina", joiningBySuffix(".fina")],
  ["fin2", joiningBySuffix(".fin2", true)],
  ["fin3", joiningBySuffix(".fin3", true)],
  ["medi", joiningBySuffix(".medi")],
  ["med2", joiningBySuffix(".med2", true)],
  ["init", joiningBySuffix(".init")],
  ["rlig", requiredLigatures],
  ["liga", (glyphs) => ligatures(glyphs, STANDARD_LIGATURES)],
  ["dlig", (glyphs) => ligatures(glyphs, [...DISCRETIONARY_LIGATURES, ...ligaturesBySuffix(glyphs, ".dlig")])],
  ...stylisticSets,
];
