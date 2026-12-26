/** Substitution features that follow from glyph names, such as `a.smcp` or `f_i`. */

type Glyphs = ReadonlySet<string>;

/** Rules of one feature, given the names of the exported glyphs. */
type Rules = (glyphs: Glyphs) => string[];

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
  ["liga", (glyphs) => ligatures(glyphs, STANDARD_LIGATURES)],
  ["dlig", (glyphs) => ligatures(glyphs, [...DISCRETIONARY_LIGATURES, ...ligaturesBySuffix(glyphs, ".dlig")])],
  ...stylisticSets,
];
