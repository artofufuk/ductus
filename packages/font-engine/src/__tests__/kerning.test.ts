/** Kerning classes and which pair wins. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classOfGlyph, flattenKerning, getKerningValue, isLeftClass, isRightClass, setGlyphClass, setKerningPair } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

describe("kerning priority and flattening", () => {
  it("resolves glyph-glyph > glyph-class > class-glyph > class-class", () => {
    let project = makeBaseProject({
      A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)]),
      Aacute: makeGlyph("Aacute", 0xc1, 600, [rectCCW(50, 0, 550, 700)]),
      V: makeGlyph("V", 0x56, 600, [rectCCW(50, 0, 550, 700)]),
      W: makeGlyph("W", 0x57, 700, [rectCCW(50, 0, 650, 700)])
    });

    assert.equal(isLeftClass("@MMK_L_A"), true);
    assert.equal(isLeftClass("public.kern1.A"), true);
    assert.equal(isRightClass("@MMK_R_V"), true);
    assert.equal(isRightClass("public.kern2.V"), true);

    project = setGlyphClass(project, "left", "@MMK_L_A", ["A", "Aacute"]);
    project = setGlyphClass(project, "right", "@MMK_R_V", ["V", "W"]);
    assert.equal(classOfGlyph(project, "left", "A"), "@MMK_L_A");

    project = setKerningPair(project, "@MMK_L_A", "@MMK_R_V", -50);
    project = setKerningPair(project, "@MMK_L_A", "W", -40);
    project = setKerningPair(project, "Aacute", "@MMK_R_V", -30);
    project = setKerningPair(project, "A", "V", -80);

    assert.deepEqual(getKerningValue(project, "A", "V"), { value: -80, source: "glyph-glyph" });
    assert.deepEqual(getKerningValue(project, "Aacute", "V"), { value: -30, source: "glyph-class" });
    assert.deepEqual(getKerningValue(project, "Aacute", "W"), { value: -30, source: "glyph-class" });
    assert.deepEqual(getKerningValue(project, "A", "W"), { value: -40, source: "class-glyph" });

    // Remove A+V exception -> falls back to class-class (-50)
    const removed = setKerningPair(project, "A", "V", 0);
    assert.deepEqual(getKerningValue(removed, "A", "V"), { value: -50, source: "class-class" });

    const flat = flattenKerning(project);
    const av = flat.find((p) => p.left === "A" && p.right === "V");
    const aw = flat.find((p) => p.left === "A" && p.right === "W");
    assert.equal(av?.value, -80);
    assert.equal(aw?.value, -40);
  });
});
