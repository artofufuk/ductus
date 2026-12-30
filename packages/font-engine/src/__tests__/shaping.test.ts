/** What a shaper makes of the generated features: marks on ligatures, and scripts whose letters join. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject, GlyphAnchor, GlyphData } from "@ductus/shared";
import { generateFeatures, instantiateProject } from "../index.js";
import { compileStaticFont, compileVariableFont } from "../node/index.js";
import { makeBaseProject, makeGlyph, needsHarfBuzz, python, rectCCW } from "./helpers.js";

type Placed = [glyph: string, x: number, y: number];

/** Glyphs from left to right, with the place that each is drawn at. */
function shape(font: Uint8Array, texts: string[], place: Record<string, number> = {}): Placed[][] {
  return python<Placed[][]>(
    `
import sys, json, base64, uharfbuzz as hb
d = json.load(sys.stdin)
font = hb.Font(hb.Face(base64.b64decode(d["font"])))
if d["place"]: font.set_variations(d["place"])
out = []
for text in d["texts"]:
    buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties(); hb.shape(font, buf)
    x = 0; row = []
    for info, at in zip(buf.glyph_infos, buf.glyph_positions):
        row.append([font.glyph_to_string(info.codepoint), x + at.x_offset, at.y_offset]); x += at.x_advance
    out.append(row)
print(json.dumps(out))
`,
    { font: Buffer.from(font).toString("base64"), texts, place }
  );
}

const anchor = (name: string, x: number, y: number): GlyphAnchor => ({ name, x, y });
const letter = (name: string, unicode: number | null, width: number, anchors: GlyphAnchor[] = [], extra: Partial<GlyphData> = {}) => makeGlyph(name, unicode, width, [rectCCW(20, 0, Math.max(width, 60) - 20, 500)], { anchors, ...extra });
const fontOf = (letters: GlyphData[]): FontProject => makeBaseProject(Object.fromEntries(letters.map((own) => [own.name, own])));

describe("shaping with the generated features", () => {
  const latin = () =>
    fontOf([
      letter("f", 0x66, 300, [anchor("top", 150, 700)]),
      letter("i", 0x69, 250, [anchor("top", 125, 700)]),
      letter("l", 0x6c, 250, [anchor("top", 125, 760)]),
      letter("f_i", null, 560, [anchor("top_1", 150, 710), anchor("top_2", 430, 705)]),
      letter("fl", 0xfb02, 540, [anchor("top_1", 150, 710)]),
      letter("acutecomb", 0x301, 0, [anchor("_top", 0, 550), anchor("top", 0, 650)]),
      letter("gravecomb", 0x300, 0, [anchor("_top", 0, 550), anchor("top", 0, 650)]),
    ]);

  it("puts marks on the letter of a ligature that they follow, and on no other", needsHarfBuzz, () => {
    const { bytes } = compileStaticFont(latin(), "ttf");
    const [once, twice, onNone] = shape(bytes, ["fi\u0301", "fi\u0301\u0300", "fl\u0301"]);
    assert.deepEqual(once, [["f_i", 0, 0], ["acutecomb", 430, 155]]);
    assert.deepEqual(twice, [["f_i", 0, 0], ["acutecomb", 430, 155], ["gravecomb", 430, 255]]);
    // The l of fl has no anchor: its accent stays where it is, and does not go on the f
    assert.deepEqual(onNone, [["fl", 0, 0], ["acutecomb", 540, 0]]);
    assert.match(generateFeatures(latin()), /pos ligature fl <anchor 150 710> mark @MC_top ligComponent <anchor NULL>;/);
  });

  it("joins letters and sets each on the line of the next, in both directions and in every weight", needsHarfBuzz, () => {
    const joined = (name: string, unicode: number | null, width: number, entry: number, exit: number, step: number) => {
      const anchors = (height: number) => [anchor("entry", entry, entry > exit ? height : 0), anchor("exit", exit, entry > exit ? 0 : height)];
      const own = letter(name, unicode, width, anchors(step));
      return { ...own, layers: { bold: { advanceWidth: width, contours: own.contours, anchors: anchors(step * 2) } } };
    };
    const beh = ["beh-ar", "beh-ar.init", "beh-ar.medi", "beh-ar.fina"].map((name, i) => joined(name, i === 0 ? 0x628 : null, 300, 300, 0, 50));
    const font = fontOf([...beh, joined("a", 0x61, 300, 0, 300, 50)]);
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [["regular", 400], ["bold", 700]].map(([id, wght]) => ({ id: id as string, name: id as string, location: { wght: wght as number }, metrics: font.metrics }));
    const { bytes } = compileVariableFont(font);
    for (const wght of [400, 550, 700]) {
      const step = 50 * (1 + (wght - 400) / 300);
      const expected = [["fina", "medi", "medi", "init"].map((form, i) => [`beh-ar.${form}`, i * 300, i * step]), [0, 1, 2].map((i) => ["a", i * 300, i * step])];
      assert.deepEqual(shape(bytes, ["بببب", "aaa"], { wght }), expected);
      assert.deepEqual(shape(compileStaticFont(instantiateProject(font, { wght }), "otf").bytes, ["بببب", "aaa"]), expected);
    }
    // Switched off, it is off in the font as well
    font.features = [{ tag: "curs", title: "", enabled: false, autoGenerate: true, code: "" }];
    assert.deepEqual(shape(compileVariableFont(font).bytes, ["aaa"]), [[0, 1, 2].map((i) => ["a", i * 300, 0])]);
  });
});
