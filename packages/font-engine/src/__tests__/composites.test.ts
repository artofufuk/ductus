/** Accented glyphs from anchors. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildAllComposites, buildComposite, decomposeGlyph, DIACRITIC_RECIPES } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

describe("composites and Turkish diacritics", () => {
  it("builds composites via anchors and geometric fallback, including Turkish glyphs", () => {
    const project = makeBaseProject({
      G: makeGlyph("G", 0x47, 650, [rectCCW(50, 0, 600, 700)], {
        anchors: [{ name: "top", x: 325, y: 720 }]
      }),
      I: makeGlyph("I", 0x49, 280, [rectCCW(60, 0, 220, 700)]), // no anchor -> geometric fallback
      S: makeGlyph("S", 0x53, 550, [rectCCW(50, 0, 500, 700)], {
        anchors: [{ name: "bottom", x: 275, y: 0 }]
      }),
      brevecomb: makeGlyph("brevecomb", 0x0306, 0, [rectCCW(0, 750, 200, 820)], {
        anchors: [{ name: "_top", x: 100, y: 740 }]
      }),
      dotaccentcomb: makeGlyph("dotaccentcomb", 0x0307, 0, [rectCCW(0, 750, 80, 830)]),
      cedillacomb: makeGlyph("cedillacomb", 0x0327, 0, [rectCCW(0, -150, 120, 0)], {
        anchors: [{ name: "_bottom", x: 60, y: 0 }]
      })
    });

    const gbreveRecipe = DIACRITIC_RECIPES.find((r) => r.name === "Gbreve");
    assert.ok(gbreveRecipe, "DIACRITIC_RECIPES must include Gbreve");
    assert.ok(DIACRITIC_RECIPES.some((r) => r.name === "Idotaccent"));
    assert.ok(DIACRITIC_RECIPES.some((r) => r.name === "Scedilla"));

    const gbreve = buildComposite(project, gbreveRecipe);
    assert.ok(gbreve !== null);
    assert.equal(gbreve.components.length, 2);
    // anchor: base(325, 720) - mark(100, 740) = (225, -20)
    assert.deepEqual(gbreve.components[1], {
      baseGlyph: "brevecomb",
      xOffset: 225,
      yOffset: -20
    });

    const { project: withComps, built } = buildAllComposites(project);
    assert.ok(built.includes("Gbreve"));
    assert.ok(built.includes("Idotaccent"));
    assert.ok(built.includes("Scedilla"));

    const decomposed = decomposeGlyph(withComps, "Gbreve");
    assert.equal(decomposed.length, 2);
  });
});
