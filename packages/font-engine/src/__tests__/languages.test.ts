import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject, GlyphData } from "@ductus/shared";
import { allLanguages, countryName, languageCoverage, projectLanguages, sampleText } from "../languages/index.js";
import { buildWebTest } from "../web-test/index.js";

const codePoints = (text: string) => new Set([...text].map((char) => char.codePointAt(0)!));
const LATIN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const of = (tag: string, characters: Set<number>, features: string[] = []) => languageCoverage(characters, new Set(features)).find(({ language }) => language.tag === tag)!;

function fontWith(text: string): FontProject {
  const square = [{ closed: true, nodes: [[0, 0], [500, 0], [500, 500]].map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y, smooth: false })) }];
  const glyphs = Object.fromEntries(
    [...text].map((char): [string, GlyphData] => [`g${char.codePointAt(0)}`, { name: `g${char.codePointAt(0)}`, unicode: char.codePointAt(0)!, character: char, status: "draft", advanceWidth: 600, contours: square, anchors: [] } as unknown as GlyphData])
  );
  return { schemaVersion: "1.0", familyName: "Test", styleName: "Regular", postscriptName: "Test-Regular", glyphs, kerning: [], axes: [], masters: [], features: [], metrics: { unitsPerEm: 1000 } } as unknown as FontProject;
}

describe("languages", () => {
  it("knows the letters of a language, capitals as that language has them", () => {
    const turkish = allLanguages().find(({ tag }) => tag === "tr")!;
    const letters = String.fromCodePoint(...turkish.letters);
    for (const letter of "çğıöşüÇĞİÖŞÜ") assert.ok(letters.includes(letter), letter);
    assert.ok(!letters.includes("q"));
    assert.ok(turkish.countries.includes("TR") && turkish.users > 5e7);
  });

  it("has a language for every country with people, and sorted letters without spaces", () => {
    const countries = new Set(allLanguages().flatMap((language) => language.countries));
    for (const country of "TR DE FR JP CN IN SA IL ET GE AM KH LA MM TH VN MV LK NP BT MN KZ BR NG ZA".split(" ")) assert.ok(countries.has(country), country);
    for (const { tag, letters } of allLanguages()) {
      assert.ok(letters.length > 0, tag);
      assert.ok(letters.every((cp, i) => cp > 0x20 && (i === 0 || cp > letters[i - 1])), tag);
    }
  });

  it("says what is missing", () => {
    const coverage = of("tr", codePoints(`${LATIN}çöüÇÖÜ`));
    assert.equal(String.fromCodePoint(...coverage.missing), "ĞğİıŞş");
    assert.ok(coverage.share > 0.8 && coverage.share < 1);
    assert.equal(of("en", codePoints(LATIN)).missing.length, 0);
  });

  it("takes an accented letter for there when its parts are", () => {
    const parts = codePoints(`${LATIN}ı\u0306\u0307\u0308\u0327`);
    assert.deepEqual(of("tr", parts).missing, []);
  });

  it("asks for the features that join Arabic letters", () => {
    const arabic = allLanguages().find(({ tag }) => tag === "ar")!;
    const letters = new Set(arabic.letters);
    assert.deepEqual(of("ar", letters, ["init"]).missingFeatures, ["medi", "fina"]);
    assert.deepEqual(of("ar", letters, ["init", "medi", "fina"]).missingFeatures, []);
  });

  it("has a text for each, of letters that the language has", () => {
    for (const language of allLanguages()) assert.ok(sampleText(language).length > 5, language.tag);
    const { language } = projectLanguages(fontWith(LATIN), "").find(({ language: { tag } }) => tag === "en")!;
    assert.match(sampleText(language), /^All human beings/);
  });

  it("includes English names for every language and country without Intl.DisplayNames", () => {
    for (const language of allLanguages()) {
      assert.ok(language.name && language.name !== language.tag, `missing name for ${language.tag}`);
      for (const code of language.countries) {
        const name = countryName(code);
        assert.ok(name && name !== code, `missing country name for ${code}`);
      }
    }
    const paArab = allLanguages().find(({ tag }) => tag === "pa-Arab");
    assert.ok(paArab && /Punjabi/.test(paArab.name) && /Arabic/.test(paArab.name), `unexpected pa-Arab name: ${paArab?.name}`);
  });
});

describe("web test", () => {
  it("is a page of its own that names cannot break", () => {
    const project = { ...fontWith(LATIN), familyName: `</script><b>"x"`, sampleText: "</script><i>" };
    const page = buildWebTest(project, { source: "data:font/woff2;base64,AAAA", format: "woff2", features: "feature ss01 { sub a by b; } ss01;\nfeature init { } init;", isVariable: false });
    assert.equal(page.match(/<\/script>/g)!.length, 1);
    assert.ok(!page.includes("<b>") && !page.includes("<i>"));
    assert.ok(page.includes('url("data:font/woff2;base64,AAAA") format("woff2")'));
    const data = JSON.parse(/^const font = (.*);$/m.exec(page)![1]) as { features: { tag: string }[]; languages: { name: string }[]; characters: unknown[] };
    assert.deepEqual(data.features.map(({ tag }) => tag), ["ss01"]);
    assert.ok(data.languages.some(({ name }) => name === "English"));
    assert.equal(data.characters.length, 52);
    assert.ok(!/https?:\/\//.test(page));
  });
});
