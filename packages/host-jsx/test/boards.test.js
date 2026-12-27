/** The letter that is worked on, and artboards that are made and deleted one by one. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bundle } from "../scripts/build.mjs";
import { illustrator } from "./stand-in.mjs";

const metrics = { unitsPerEm: 1000, ascender: 800, capHeight: 720, xHeight: 520, baseline: 0, descender: -200 };
const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y });
const stroke = (from, to) => [{ closed: true, nodes: [at(from, 0), at(to, 0), at(to, 700), at(from, 700)] }];

function withLetters() {
  const ai = illustrator(bundle());
  ai.call("prepareDocument", { layerName: "Master_Regular" });
  for (const [glyphName, from, to] of [["H", 60, 540], ["I", 80, 220], ["O", 40, 610]]) {
    ai.call("openOrCreateGlyphArtboard", { glyphName, metrics, advanceWidth: to + 60, contours: stroke(from, to), layerName: "Master_Regular" });
  }
  const board = (name) => ai.document.artboards.find((own) => own.name === name);
  const letter = (name) => ai.layer("Master_Regular").list.find((item) => item.name === `Glyph_${name}`);
  return { ai, board, letter, active: () => ai.call("getActiveGlyph", { unitsPerEm: 1000 }) };
}

describe("the artboard of one letter", () => {
  it("is made with its outline, and found again", () => {
    const { ai, board, letter } = withLetters();
    assert.deepEqual(ai.document.artboards.map(({ name }) => name).filter((name) => !/^Artboard/.test(name)), ["H", "I", "O"]);
    assert.equal(ai.document.activeLayer.name, "Master_Regular");
    const [left, , right] = letter("H").geometricBounds;
    assert.ok(left > board("H").artboardRect[0] && right < board("H").artboardRect[2]);
    const count = ai.document.artboards.length;
    assert.deepEqual(ai.call("openOrCreateGlyphArtboard", { glyphName: "I", metrics }), { action: "focused", glyphName: "I", index: ai.document.artboards.indexOf(board("I")) });
    assert.equal(ai.document.artboards.length, count);
  });

  it("goes with all that is on it, and nothing of its neighbours", () => {
    const { ai, board, letter } = withLetters();
    ai.layer("Ductus_Metrics").locked = true;
    assert.deepEqual(ai.call("deleteGlyphArtboard", { glyphName: "I" }), { deleted: true, glyphName: "I" });
    assert.deepEqual([board("I"), letter("I")], [undefined, undefined]);
    assert.ok(letter("H") && letter("O"));
    assert.equal(ai.layer("Ductus_Metrics").locked, true);
    assert.deepEqual(ai.call("deleteGlyphArtboard", { glyphName: "I" }), { deleted: false });
  });
});

describe("the letter that is worked on", () => {
  it("is the one of the selection, with its sidebearings", () => {
    const { ai, letter, active } = withLetters();
    ai.document.selection = [letter("H")];
    assert.deepEqual(active(), { glyphName: "H", advanceWidth: 600, lsb: 60, rsb: 60, hasArtwork: true, autoFit: true });
    ai.document.selection = [letter("O")];
    assert.deepEqual([active().glyphName, active().lsb, active().rsb], ["O", 40, 60]);
  });

  it("is the nearest one to a selection beside the artboards, and none far away from them", () => {
    const { ai, board, active } = withLetters();
    const [left, top] = board("H").artboardRect;
    const beside = (x) => ({ geometricBounds: [x, top - 20, x + 10, top - 30] });
    ai.document.selection = [beside(left - 60)];
    assert.equal(active().glyphName, "H");
    ai.document.artboards.getActiveArtboardIndex = () => ai.document.artboards.indexOf(board("O"));
    ai.document.selection = [beside(left - 5000)];
    assert.equal(active().glyphName, "O");
  });

  it("is that of the active artboard, or the one in the middle of the window when that is out of sight", () => {
    const { ai, board, active } = withLetters();
    const { artboards } = ai.document;
    artboards.getActiveArtboardIndex = () => artboards.indexOf(board("H"));
    assert.equal(active().glyphName, "H");
    const [left, top, right, bottom] = board("O").artboardRect;
    ai.document.views = [{ bounds: [left - 2, top, right, bottom], centerPoint: [(left + right) / 2, (top + bottom) / 2] }];
    assert.equal(active().glyphName, "O");
    artboards.getActiveArtboardIndex = () => artboards.length;
    ai.document.views = [];
    assert.deepEqual(active(), { glyphName: null });
  });

  it("is none on artboards that are not of the font", () => {
    const { ai, board, active } = withLetters();
    const own = board("H");
    ai.document.artboards.getActiveArtboardIndex = () => ai.document.artboards.indexOf(own);
    for (const name of ["Artboard 4", "_Kerning", ""]) {
      own.name = name;
      assert.deepEqual(active(), { glyphName: null });
    }
    ai.document.name = "Ductus_Kerning-1";
    assert.deepEqual(active(), { glyphName: null });
  });
});
