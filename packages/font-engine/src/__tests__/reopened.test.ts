/** A finished font that is opened and exported again sets every text as before: checked with HarfBuzz on fonts with the rules that real ones have. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileTTF, readFont } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { generateFeatures } from "../index.js";
import { compileStaticFont } from "../node/index.js";
import { makeBaseProject, makeGlyph, needsHarfBuzz, python, randomNumbers, rectCCW } from "./helpers.js";

const LETTERS: [string, number | null, number][] = [
  [".notdef", null, 500], ["A", 0x41, 600], ["V", 0x56, 580], ["o", 0x6f, 500], ["f", 0x66, 300], ["i", 0x69, 240], ["f_i", null, 520],
  ["ka", 0x915, 700], ["ta", 0x924, 640], ["acutecomb", 0x301, 0], ["tildecomb", 0x303, 0], ["dotbelowcomb", 0x323, 0], ["dotcomb", 0x307, 0]
];

const TEXTS = (() => {
  const random = randomNumbers(11);
  const pick = (from: string) => from[Math.floor(random() * from.length)];
  const words = Array.from({ length: 300 }, () => Array.from({ length: 6 }, () => pick("AVofi\u0301\u0303\u0323\u0307")).join(""));
  const rare = ["fi\u0301\u0303", "f\u0301i\u0303\u0301", "o\u0301\u0307\u0303", "V\u0303\u0307\u0307\u0301", "AfiV", "AfiVfiA", "ofio"];
  return [...rare, ...words, ...Array.from({ length: 60 }, () => Array.from({ length: 5 }, () => pick("\u0915\u0924\u0301\u0323")).join(""))];
})();

/** What HarfBuzz makes of the texts, with kerning and without. */
function shaped(...fonts: Uint8Array[]): unknown[] {
  return python(
    `
import base64, json, sys
import uharfbuzz as hb
given = json.load(sys.stdin)
answer = []
for data in given["fonts"]:
    font = hb.Font(hb.Face(base64.b64decode(data)))
    runs = []
    for text in given["texts"]:
        for features in ({}, {"kern": False}):
            buffer = hb.Buffer()
            buffer.add_str(text)
            buffer.guess_segment_properties()
            hb.shape(font, buffer, features)
            runs.append([text, features.get("kern", True), [[info.codepoint, at.x_advance, at.x_offset, at.y_offset] for info, at in zip(buffer.glyph_infos, buffer.glyph_positions)]])
    answer.append(runs)
json.dump(answer, sys.stdout)
`,
    { fonts: fonts.map((bytes) => Buffer.from(bytes).toString("base64")), texts: TEXTS }
  );
}

function fontWith(code: string): Uint8Array {
  const project = makeBaseProject(Object.fromEntries(LETTERS.map(([name, unicode, width]) => [name, makeGlyph(name, unicode, width, [rectCCW(20, 0, width + 50, 500)])])));
  const { bytes, report } = compileTTF(project, { features: `languagesystem DFLT dflt;\nlanguagesystem latn dflt;\nlanguagesystem dev2 dflt;\nfeature liga { sub f i by f_i; } liga;\n${code}`, includeKerning: false, includeMarks: false });
  assert.deepEqual([report.unsupportedFeatures, report.warnings, report.validation?.ok], [[], [], true]);
  return bytes;
}

const opened = (bytes: Uint8Array): FontProject => readFont(bytes).project;

/** The font exported from the kerning and the anchors, and from the feature code that other programs get. */
function assertSame(code: string): void {
  const font = fontWith(code);
  const project = opened(font);
  const fromCode = compileTTF(project, { features: generateFeatures(project), includeKerning: false, includeMarks: false }).bytes;
  const [before, after, asCode] = shaped(font, compileStaticFont(project, "ttf").bytes, fromCode) as [unknown[], unknown[], unknown[]];
  assert.deepEqual(after, before);
  assert.deepEqual(asCode.filter((run) => (run as unknown[])[1]), before.filter((run) => (run as unknown[])[1]));
}

const MARKS = `
markClass [acutecomb tildecomb] <anchor 0 500> @over;
markClass dotbelowcomb <anchor 0 0> @under;
markClass dotcomb <anchor 10 480> @beside;
@accents = [acutecomb tildecomb];
feature mark { pos base [A V o ka ta] <anchor 250 520> mark @over <anchor 240 0> mark @under <anchor 400 510> mark @beside; pos ligature f_i <anchor 90 700> mark @over ligComponent <anchor 400 600> mark @over; } mark;
feature mkmk { lookupflag UseMarkFilteringSet @accents; pos mark [acutecomb tildecomb] <anchor 0 700> mark @over; } mkmk;`;

describe("a finished font exported again", needsHarfBuzz, () => {
  it("puts marks where they were: with others between them, and on ligatures", () => {
    assertSame(MARKS);
  });

  it("kerns letters with a mark between them, and marks as well", () => {
    assertSame(`${MARKS}
feature kern {
  lookup letters { lookupflag IgnoreMarks; pos A V -80; pos V o -40; } letters;
  lookup marks { pos [A o] acutecomb -30; pos dotbelowcomb o 25; } marks;
} kern;`);
  });

  it("does not start to kern marks that the lookup never saw", () => {
    assertSame(`${MARKS}\nfeature kern { lookupflag IgnoreMarks; pos [A V] [acutecomb o] -70; pos acutecomb A 90; } kern;`);
    // Nor where no table says which glyphs are marks, and programs go by the character
    assertSame("feature kern { lookupflag IgnoreMarks; pos [A V] [acutecomb o] -70; } kern;");
  });

  it("kerns across the glyphs that a lookup skips", () => {
    assertSame(`${MARKS}\nfeature kern { lookupflag IgnoreMarks IgnoreLigatures; pos A V -80; pos o o 30; } kern;`);
  });

  it("keeps the kerning of Indic letters where kerning is off", () => {
    assertSame("feature dist { script dev2; lookupflag IgnoreMarks; pos ka ta -60; pos ta ta 20; } dist;");
  });
});
