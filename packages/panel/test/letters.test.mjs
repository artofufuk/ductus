/** The letters of the sheet: its lists, new ones, and what is wrong with them. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const [{ filtersInUse, nextLetters, SHEET_FILTERS }, { slotOf, withGlyphFor }, { warningsOf, withoutWarnings }] = await loadModules("/src/lib/letters.ts", "/src/lib/new-glyph.ts", "/src/lib/warnings.ts");
const glyph = (name, advanceWidth, contours = []) => ({ name, unicode: null, status: "draft", advanceWidth, contours, anchors: [], components: [] });
const font = (glyphs) => ({ metrics: { unitsPerEm: 1000 }, masters: [{ id: "m", location: {} }], axes: [], activeMasterId: "m", glyphs: Object.fromEntries(glyphs.map((own) => [own.name, own])) });

describe("the lists of the sheet", () => {
  it("are those that some letter is in", () => {
    const labels = SHEET_FILTERS.filter(({ id }) => id.startsWith("label:")).map(({ id }) => Number(id.slice(6)));
    const glyphs = font([glyph("a", 1), { ...glyph("b", 1), label: labels[2] }, { ...glyph("_part.c", 1), label: labels[0] }]).glyphs;
    assert.deepEqual(filtersInUse(glyphs).map(({ id }) => id), [`label:${labels[0]}`, `label:${labels[2]}`, "parts"]);
    assert.deepEqual(filtersInUse({ d: { ...glyph("d", 1), export: false } }).map(({ id }) => id), ["unexported"]);
  });
});

describe("a character that is typed in", () => {
  it("is a letter, a code point or the name of a glyph", () => {
    assert.deepEqual(slotOf("ş"), { name: "scedilla", unicode: 0x15f, char: "ş" });
    assert.deepEqual(slotOf("u+0131"), { name: "dotlessi", unicode: 0x131, char: "ı" });
    assert.deepEqual(slotOf("germandbls"), { name: "germandbls", unicode: 0xdf, char: "ß" });
    assert.deepEqual(slotOf("😀").char, "😀");
    assert.deepEqual(slotOf("a.alt"), { name: "a.alt", unicode: null, char: "a.alt" });
    assert.deepEqual(slotOf("U+110000"), { name: "U+110000", unicode: null, char: "U+110000" });
    const withZhe = font([{ ...glyph("Zhe-cy", 600), unicode: 0x0416, character: "Ж" }]);
    assert.deepEqual(slotOf("Ж", withZhe), { name: "Zhe-cy", unicode: 0x0416, char: "Ж" });
  });

  it("comes into the font without an outline", () => {
    const { glyphs } = withGlyphFor({ ...slotOf("i"), drawn: false }, font([glyph("a", 1)]));
    assert.deepEqual(Object.keys(glyphs), ["a", "i"]);
    assert.deepEqual([glyphs.i.unicode, glyphs.i.contours.length, glyphs.i.advanceWidth < 500], [0x69, 0, true]);
  });
});

describe("the warnings of a font", () => {
  const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
  const clockwise = [{ closed: true, nodes: [at(0, 0), at(0, 100), at(100, 100), at(100, 0)] }];
  const finding = (glyphName, code, severity = "warning", contourIndex) => ({ glyphName, code, severity, contourIndex, message: "" });

  it("count each kind once for a contour, and leave out what only informs", () => {
    const found = [finding("a", "KINK"), finding("a", "KINK"), finding("a", "KINK", "error", 1), finding("b", "KINK"), finding("b", "EMPTY_GLYPH", "info")];
    assert.deepEqual(warningsOf(found), [found[0], found[2], found[3]]);
  });

  it("are corrected where that needs no decision, and other letters stay as they are", () => {
    const before = font([glyph("a", -5, clockwise), glyph("b", 300, clockwise)]);
    const { project, count } = withoutWarnings(before, [finding("a", "WRONG_WINDING"), finding("a", "NEGATIVE_ADVANCE"), finding("b", "KINK")]);
    assert.equal(count, 1);
    assert.equal(project.glyphs.a.advanceWidth, 0);
    assert.notDeepEqual(project.glyphs.a.contours, clockwise);
    assert.equal(project.glyphs.b, before.glyphs.b);
  });

  it("advances nextLetters past the longest active block even if an outlier glyph is open", () => {
    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
    const box = [{ closed: true, nodes: [at(0, 0), at(10, 0), at(10, 10), at(0, 10)] }];
    const items = Array.from({ length: 2500 }, (_, i) => ({
      ...glyph(`g${i}`, 500, box),
      unicode: 0x4e00 + i,
      ...((i < 1000 || i === 2200) && { sourceDrawing: { paths: [] } }),
    }));
    const next = nextLetters(font(items));
    assert.equal(next.length, 1000);
    assert.equal(next[0], "g1000");
    assert.equal(next.at(-1), "g1999");
  });
});
