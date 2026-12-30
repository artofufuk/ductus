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

  it("takes the character itself as a name, as on artboards that were named by hand", () => {
    const names = { "\u6c38": 0x6c38, "\u{20bb7}": 0x20bb7, "\u3002": 0x3002, "\uf900": 0xf900, "g\u0306": 0x11f, "7": 0x37, "!": 0x21, "U+6C38": 0x6c38 };
    for (const [name, codepoint] of Object.entries(names)) assert.equal(codepointForGlyphName(name), codepoint, name);
    for (const name of ["", " ", "\u6c38\u5b57", "\u6c38.alt", "12", "f_i", ".notdef", "\ud800", "\u0000"]) assert.equal(codepointForGlyphName(name), null, JSON.stringify(name));
  });

  it("never assigns surrogate code points from glyph names", () => {
    for (const name of ["uniD800", "udfff", "U+DC00", "u00D800"]) assert.equal(codepointForGlyphName(name), null, name);
    assert.equal(codepointForGlyphName("uniD7FF"), 0xd7ff);
    assert.equal(codepointForGlyphName("uE000"), 0xe000);
  });
});
