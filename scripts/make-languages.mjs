#!/usr/bin/env node
// Makes packages/font-engine/src/languages/languages.generated.ts: the letters of
// every language that the Unicode CLDR describes, how many people use it, and in
// which countries it is official.
//
//   npm pack cldr-core cldr-misc-full cldr-localenames-full   (unpack all, then)
//   node scripts/make-languages.mjs <cldr-core> <cldr-misc-full> <cldr-localenames-full>
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [core, misc, namesDir] = process.argv.slice(2);
if (!core || !misc || !namesDir) throw new Error("Give the folders of cldr-core, cldr-misc-full and cldr-localenames-full");
const json = (...path) => JSON.parse(readFileSync(join(...path), "utf8"));

/** The code points of a UnicodeSet such as [a-z é {ch} \u200c]; those of sequences one by one. */
function parseSet(text) {
  const characters = [];
  const all = [...text.replace(/^\[|\]$/g, "")];
  let from = null;
  for (let i = 0; i < all.length; i++) {
    let char = all[i];
    if (/[\s{}]/.test(char)) {
      from = null;
      continue;
    }
    if (char === "-" && from !== null && all[i + 1] !== undefined && !/[\s\]]/.test(all[i + 1])) {
      let last = all[++i];
      if (last === "\\") last = escaped();
      for (let cp = from + 1; cp <= last.codePointAt(0); cp++) characters.push(cp);
      from = null;
      continue;
    }
    if (char === "\\") char = escaped();
    from = char.codePointAt(0);
    characters.push(from);
    function escaped() {
      const next = all[++i];
      if (next !== "u") return next;
      const digits = all[i + 1] === "{" ? all.slice(i + 2, all.indexOf("}", i)).join("") : all.slice(i + 1, i + 5).join("");
      i += all[i + 1] === "{" ? digits.length + 2 : 4;
      return String.fromCodePoint(parseInt(digits, 16));
    }
  }
  return characters;
}

/** Runs of code points, each as the gap before it and how many follow its first, in base 36. */
function pack(codePoints) {
  const sorted = [...new Set(codePoints)].sort((a, b) => a - b);
  const runs = [];
  let end = 0;
  for (let i = 0; i < sorted.length; ) {
    let last = i;
    while (sorted[last + 1] === sorted[last] + 1) last++;
    const more = last - i;
    runs.push((sorted[i] - end).toString(36) + (more > 0 ? `+${more.toString(36)}` : ""));
    end = sorted[last];
    i = last + 1;
  }
  return runs.join(" ");
}

const { territoryInfo } = json(core, "supplemental/territoryInfo.json").supplemental;
const { likelySubtags } = json(core, "supplemental/likelySubtags.json").supplemental;
const { languages: englishLanguages } = json(namesDir, "main/en/languages.json").main.en.localeDisplayNames;
const { territories: englishTerritories } = json(namesDir, "main/en/territories.json").main.en.localeDisplayNames;
const { scripts: englishScripts } = json(namesDir, "main/en/scripts.json").main.en.localeDisplayNames;
const nameOfLanguage = (tag) => {
  const [lang, script] = tag.split("-");
  const exact = englishLanguages[tag];
  const base = englishLanguages[lang];
  const scriptName = script ? englishScripts[script] : undefined;
  if (script && scriptName) {
    if (exact && exact.includes(scriptName)) return exact;
    return `${base ?? exact ?? lang} (${scriptName})`;
  }
  return exact ?? base ?? tag;
};
const scriptOf = (tag) => /-([A-Z][a-z]{3})\b/.exec(tag)?.[1] ?? /-([A-Z][a-z]{3})-/.exec(likelySubtags[tag] ?? "")?.[1] ?? "";
const users = new Map();
for (const [country, { _population, languagePopulation = {} }] of Object.entries(territoryInfo)) {
  for (const [language, { _populationPercent, _officialStatus }] of Object.entries(languagePopulation)) {
    const tag = language.replace("_", "-");
    const entry = users.get(tag) ?? { people: 0, countries: [] };
    entry.people += (Number(_population) * Number(_populationPercent)) / 100;
    if (_officialStatus) entry.countries.push(country);
    users.set(tag, entry);
  }
}

const rows = [];
for (const tag of readdirSync(join(misc, "main")).sort()) {
  // Languages, and languages in another script; not what differs from country to country
  if (!/^[a-z]{2,3}(-[A-Z][a-z]{3})?$/.test(tag) || tag === "und") continue;
  const path = join(misc, "main", tag, "characters.json");
  if (!existsSync(path)) continue;
  const letters = parseSet(json(path).main[tag].characters.exemplarCharacters ?? "[]");
  if (letters.length === 0) continue;
  const language = tag.split("-")[0];
  for (const cp of [...letters]) {
    const upper = [...String.fromCodePoint(cp).toLocaleUpperCase(language)];
    if (upper.length === 1) letters.push(upper[0].codePointAt(0));
  }
  const { people = 0, countries = [] } = users.get(tag) ?? users.get(`${language}-${scriptOf(tag)}`) ?? {};
  // Clusters are written with joiners that are no letters
  rows.push([tag, scriptOf(tag), Math.round(people / 1000), countries.sort().join(" "), pack(letters.filter((cp) => cp !== 0x200c && cp !== 0x200d && cp > 0x20)), nameOfLanguage(tag)]);
}
// Dhivehi, which the CLDR counts but does not describe
if (!rows.some(([tag]) => tag === "dv")) rows.push(["dv", "Thaa", 340, "MV", pack(Array.from({ length: 0x7b1 - 0x780 }, (_, i) => 0x780 + i)), nameOfLanguage("dv")]);
rows.sort((a, b) => b[2] - a[2] || (a[0] < b[0] ? -1 : 1));
const countryCodes = [...new Set(rows.flatMap((row) => (row[3] ? row[3].split(" ") : [])))].sort();
const countryNames = Object.fromEntries(countryCodes.map((code) => [code, englishTerritories[code] ?? code]));

const { version } = json(core, "package.json");
const target = join(dirname(fileURLToPath(import.meta.url)), "../packages/font-engine/src/languages/languages.generated.ts");
writeFileSync(
  target,
  `// Made by scripts/make-languages.mjs from the Unicode CLDR ${version}. Do not edit.
// Copyright © 1991-present Unicode, Inc., under the Unicode License v3 (https://www.unicode.org/license.txt).

/** Tag, script, thousands of users, countries where it is official, letters as runs of code points, and English name. */
export const LANGUAGE_ROWS: readonly (readonly [string, string, number, string, string, string])[] = [
${rows.map((row) => `  ${JSON.stringify(row)},`).join("\n")}
];

/** English names of ISO 3166 countries referenced by LANGUAGE_ROWS. */
export const COUNTRY_NAMES: Readonly<Record<string, string>> = {
${countryCodes.map((code) => `  ${JSON.stringify(code)}: ${JSON.stringify(countryNames[code])},`).join("\n")}
};
`
);
console.log(`${rows.length} languages in ${new Set(rows.map((row) => row[1])).size} scripts, official in ${countryCodes.length} countries`);
