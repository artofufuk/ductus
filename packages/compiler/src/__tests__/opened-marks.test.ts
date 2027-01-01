// What an opened font places its marks with: anchors wherever they say the
// same, and feature code only for the rest.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileFeaLayout, compileTTF, readFont } from "../index.js";
import { glyph, project, rect } from "./helpers.js";

const font = (...names: [name: string, unicode: number | null][]) => project(names.map(([name, unicode]) => glyph(name, unicode, [rect(50, 0, 400, 600)])));
const LETTERS = font(["A", 0x41], ["Alpha", 0x391], ["acutecomb", 0x301], ["gravecomb", 0x300]);
const CLASSES = "markClass [acutecomb gravecomb] <anchor 0 600> @TOP;";
const opened = (code: string, source = LETTERS) => readFont(compileTTF(source, { features: code, includeMarks: false }).bytes).project;
const anchorsOf = ({ glyphs }: ReturnType<typeof opened>, name: string) => glyphs[name].anchors.map((anchor) => `${anchor.name} ${anchor.x} ${anchor.y}`);

describe("marks of an opened font", () => {
  it("are anchors where only some languages have the rules, and whatever the direction says", () => {
    const own = opened(`
      languagesystem DFLT dflt; languagesystem latn dflt; languagesystem latn TRK; languagesystem cyrl dflt; languagesystem grek dflt;
      ${CLASSES}
      feature mark { script latn; lookup LATIN { lookupflag RightToLeft; pos base A <anchor 200 700> mark @TOP; } LATIN; language TRK; script grek; lookup GREEK { pos base Alpha <anchor 210 690> mark @TOP; } GREEK; } mark;`);
    assert.deepEqual([anchorsOf(own, "A"), anchorsOf(own, "Alpha"), anchorsOf(own, "acutecomb")], [["top 200 700"], ["top 210 690"], ["_top 0 600"]]);
    assert.doesNotMatch(own.rawFeaHeader ?? "", /pos base/);
  });

  it("stay feature code where a language has another place for them", () => {
    const own = opened(`
      languagesystem DFLT dflt; languagesystem latn dflt; languagesystem latn TRK;
      ${CLASSES}
      feature mark { script latn; lookup PLAIN { pos base A <anchor 200 700> mark @TOP; } PLAIN; language TRK exclude_dflt; lookup TURKISH { pos base A <anchor 200 999> mark @TOP; } TURKISH; } mark;`);
    assert.deepEqual(anchorsOf(own, "A"), []);
    assert.match(own.rawFeaHeader ?? "", /pos base A <anchor 200 999>/);
  });

  it("follow the last lookup that has both the letter and the mark", () => {
    const own = opened(`
      ${CLASSES}
      markClass acutecomb <anchor 0 500> @HIGH;
      feature mark { lookup FIRST { pos base A <anchor 200 700> mark @TOP; } FIRST; lookup LAST { pos base A <anchor 200 900> mark @HIGH; } LAST; } mark;`);
    const code = own.rawFeaHeader ?? "";
    const places = [...code.matchAll(/pos base A <anchor (\d+) (\d+)>/g)].map(([, x, y]) => `${x} ${y}`);
    // Anchors and code together say all of it
    assert.ok([...anchorsOf(own, "A").map((anchor) => anchor.replace(/^\S+ /, "")), ...places].includes("200 900"), `${anchorsOf(own, "A")} ${places}`);
  });

  it("leaves a mark that the font calls no mark a letter", () => {
    const own = opened("table GDEF { GlyphClassDef [A Alpha], , [acutecomb], ; } GDEF;");
    assert.deepEqual([own.glyphs.acutecomb.category, own.glyphs.gravecomb.category], ["mark", "base"]);
  });
});

describe("tables and values in feature code", () => {
  it("writes the names of a font as the code has them, those for Windows before those for the Mac", () => {
    const own = compileTTF(LETTERS, { features: 'table name { nameid 5 "My Version"; nameid 9 "Windows"; nameid 9 1 "Mac"; nameid 1 1 0 11 "Kana"; } name;' });
    const text = Buffer.from(own.bytes).toString("latin1").replace(/\0/g, "");
    assert.match(text, /My Version/);
    const { project: back } = readFont(own.bytes);
    assert.equal(back.designer, "Windows");
    assert.deepEqual(back.localizedNames, [{ nameID: 1, language: "ja", value: "Kana" }]);
  });

  it("takes a named value with and without brackets", () => {
    const ids = new Map([["a", 1], ["b", 2]]);
    const code = (value: string) => compileFeaLayout(`valueRecordDef <1 2 3 4> OWN;\nfeature cpsp { pos a ${value}; } cpsp;`, ids);
    for (const value of ["OWN", "<OWN>"]) {
      const { unsupported, warnings, gpos } = code(value);
      assert.deepEqual([unsupported, warnings, gpos.count], [[], [], 1]);
      assert.deepEqual(gpos.encode((i) => i), code("<1 2 3 4>").gpos.encode((i) => i));
    }
  });

  it("looks for a pair in the first part that begins with its letter only", () => {
    const ids = new Map([["a", 1], ["b", 2], ["c", 3], ["d", 4]]);
    const subtables = (code: string) => compileFeaLayout(`feature cpsp { ${code} } cpsp;`, ids).gpos.encode((i) => i)[0].subtables.length;
    assert.deepEqual([subtables("pos [a b] [c] -10; pos [a b] [d] -20;"), subtables("pos [a b] [c] -10; subtable; pos [a b] [d] -20;")], [1, 2]);
    const cursive = "pos cursive a <anchor 0 0> <anchor 9 0>; %s pos cursive b <anchor 0 5> <anchor 9 5>;";
    assert.deepEqual([subtables(cursive.replace("%s", "")), subtables(cursive.replace("%s", "subtable;"))], [1, 2]);
  });
});
