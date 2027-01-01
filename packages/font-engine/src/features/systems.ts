/**
 * The scripts and languages that a font declares. A program looks for the
 * features of the script it sets, and takes those of the default only where a
 * table has nothing for that script. So kerning and marks have to be registered
 * for every script that the font has letters of, or rules for.
 */
import type { FontProject } from "@ductus/shared";

const SCRIPTS =
  "Adlm Aghb Ahom Arab Armi Armn Avst Bali Bamu Bass Batk Beng Bhks Bopo Brah Brai Bugi Buhd Cakm Cans Cari Cham Cher Chrs Copt Cpmn Cprt Cyrl Deva Diak Dogr Dsrt Dupl Egyp Elba Elym Ethi Gara Geor Glag Gong Gonm Goth Gran Grek Gujr Gukh Guru Hang Hani Hano Hatr Hebr Hira Hluw Hmng Hmnp Hung Ital Java Kali Kana Kawi Khar Khmr Khoj Kits Knda Krai Kthi Lana Laoo Lepc Limb Lina Linb Lisu Lyci Lydi Mahj Maka Mand Mani Marc Medf Mend Merc Mero Mlym Modi Mong Mroo Mtei Mult Mymr Nagm Nand Narb Nbat Newa Nkoo Nshu Ogam Olck Onao Orkh Orya Osge Osma Ougr Palm Pauc Perm Phag Phli Phlp Phnx Plrd Prti Rjng Rohg Runr Samr Sarb Saur Sgnw Shaw Shrd Sidd Sind Sinh Sogd Sogo Sora Soyo Sund Sunu Sylo Syrc Tagb Takr Tale Talu Taml Tang Tavt Telu Tfng Tglg Thaa Thai Tibt Tirh Tnsa Todr Toto Tutg Ugar Vaii Vith Wara Wcho Xpeo Xsux Yezi Yiii Zanb".split(" ");

/** OpenType tags that are not the ISO code in small letters; where there are two, the older one is first. */
const TAGS: Readonly<Record<string, readonly string[]>> = {
  Beng: ["beng", "bng2"], Deva: ["deva", "dev2"], Gujr: ["gujr", "gjr2"], Guru: ["guru", "gur2"], Knda: ["knda", "knd2"],
  Mlym: ["mlym", "mlm2"], Mymr: ["mymr", "mym2"], Orya: ["orya", "ory2"], Taml: ["taml", "tml2"], Telu: ["telu", "tel2"],
  Hira: ["kana"], Laoo: ["lao"], Nkoo: ["nko"], Vaii: ["vai"], Yiii: ["yi"]
};

/** One expression for each script that this version of JavaScript knows. */
let tests: [script: string, test: RegExp][] | null = null;
function scriptTests() {
  tests ??= SCRIPTS.flatMap((script): [string, RegExp][] => {
    try {
      return [[script, new RegExp(`\\p{Script=${script}}`, "u")]];
    } catch {
      return [];
    }
  });
  return tests;
}

/** Scripts and languages that feature code names itself. */
function systemsIn(code: string): Set<string> {
  const systems = new Set<string>();
  let script = "DFLT";
  for (const [, keyword, tag, language] of code.matchAll(/\b(script|language|languagesystem|feature)\s+(\w{1,4})(?:\s+(\w{1,4}))?\s*(?:exclude_dflt|include_dflt|required|useExtension)?\s*[;{]/g)) {
    if (keyword === "feature") script = "DFLT";
    else if (keyword === "script") systems.add(`${(script = tag)} dflt`);
    else if (keyword === "language") systems.add(`${script} ${tag}`);
    else systems.add(`${tag} ${language ?? "dflt"}`);
  }
  return systems;
}

/** `languagesystem` lines for a font with this feature code. */
export function languageSystems(project: FontProject, code: string, more: readonly string[] = []): string[] {
  const named = systemsIn(code);
  const characters = Object.values(project.glyphs).flatMap(({ unicode, unicodes }) => [unicode, ...(unicodes ?? [])].filter((cp): cp is number => typeof cp === "number"));
  let text = "";
  for (const cp of characters) if (cp > 0x2af) text += String.fromCodePoint(cp);
  const systems = new Set(["DFLT dflt", "latn dflt", ...more]);
  for (const name of Object.keys(project.glyphs)) {
    const base = name.split(".")[0] ?? name;
    if (/-ar$/i.test(base) || /^uni(?:06[0-9A-Fa-f]{2}|07[5-7][0-9A-Fa-f]|08[A-Fa-f][0-9A-Fa-f])$/i.test(base)) systems.add("arab dflt");
    if (/-(?:syr|syrc)$/i.test(base) || /^uni07[0-4][0-9A-Fa-f]$/i.test(base)) systems.add("syrc dflt");
    if (/-nko$/i.test(base) || /^uni07[C-F][0-9A-Fa-f]$/i.test(base)) systems.add("nko dflt");
    if (/-adlm$/i.test(base) || /^u1E9[0-5][0-9A-Fa-f]$/i.test(base)) systems.add("adlm dflt");
    if (/-rohg$/i.test(base)) systems.add("rohg dflt");
    if (/-mong$/i.test(base) || /^uni18[0-9A-Fa-f]{2}$/i.test(base)) systems.add("mong dflt");
  }
  for (const [script, test] of scriptTests()) {
    if (!test.test(text)) continue;
    const tags = TAGS[script] ?? [script.toLowerCase()];
    // Where there are rules already, those of the font keep belonging together
    const own = tags.filter((tag) => named.has(`${tag} dflt`));
    for (const tag of own.length > 0 ? own : tags.slice(-1)) systems.add(`${tag} dflt`);
  }
  for (const system of named) {
    systems.add(`${system.split(" ")[0]} dflt`);
    systems.add(system);
  }
  const written = new Set([...code.matchAll(/\blanguagesystem\s+(\w+)\s+(\w+)\s*;/g)].map(([, script, language]) => `${script} ${language}`));
  const rest = [...systems].filter((system) => !written.has(system) && system !== "DFLT dflt");
  return ["DFLT dflt", ...rest.sort()].map((system) => `languagesystem ${system};`);
}
