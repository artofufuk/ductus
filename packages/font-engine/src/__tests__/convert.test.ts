/** Illustrator drawings and glyph names. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  codepointForGlyphName,
  contourArea,
  contoursBounds,
  contoursToIllustratorDrawing,
  glyphNameForCodepoint,
  illustratorDrawingToContours,
} from "../index.js";
import { rectCCW } from "./helpers.js";

describe("convert and glyph names", () => {
  it("round-trips IllustratorDrawing <-> GlyphContour in PostScript direction", () => {
    const r = rectCCW(50, 0, 450, 700);
    const drawing = contoursToIllustratorDrawing([r], { origin: [100, 200], unitsPerPoint: 10 });
    const back = illustratorDrawingToContours(drawing, true);
    assert.equal(back.length, 1);
    assert.ok(contourArea(back[0]) > 0);
    const b = contoursBounds(back);
    assert.deepEqual(b, { xMin: 50, yMin: 0, xMax: 450, yMax: 700 });
  });

  it("maps AGL, Turkish, BMP uniXXXX, and astral uXXXXX glyph names", () => {
    assert.equal(glyphNameForCodepoint(0x0041), "A");
    assert.equal(glyphNameForCodepoint(0x011e), "Gbreve");
    assert.equal(glyphNameForCodepoint(0x0130), "Idotaccent");
    assert.equal(glyphNameForCodepoint(0x0131), "dotlessi");
    assert.equal(glyphNameForCodepoint(0x015e), "Scedilla");
    assert.equal(glyphNameForCodepoint(0x1f600), "u1F600");
    assert.equal(codepointForGlyphName("Gbreve"), 0x011e);
    assert.equal(codepointForGlyphName("uni0259"), 0x0259);
    assert.equal(codepointForGlyphName("u1F600"), 0x1f600);
    assert.equal(codepointForGlyphName("中"), 0x4e2d);
    assert.equal(codepointForGlyphName("，"), 0xff0c);
    assert.equal(codepointForGlyphName("😀"), 0x1f600);
    assert.equal(codepointForGlyphName("foo"), null);
  });
});
