/** Accented glyphs from anchors. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildAllComposites, buildComposite, contoursBounds, decomposeGlyph, deleteLetters, DIACRITIC_RECIPES } from "../index.js";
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

  it("draws out components across masters when deleting a base glyph", () => {
    const project = makeBaseProject({
      A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)], {
        anchors: [{ name: "top", x: 300, y: 700 }],
        layers: {
          bold: {
            advanceWidth: 660,
            contours: [rectCCW(30, 0, 630, 700)],
            anchors: [{ name: "top", x: 330, y: 700 }],
            components: [],
          },
        },
      }),
      acutecomb: makeGlyph("acutecomb", 0x0301, 0, [rectCCW(0, 750, 120, 850)], {
        anchors: [{ name: "_top", x: 60, y: 740 }],
        layers: {
          bold: {
            advanceWidth: 0,
            contours: [rectCCW(0, 750, 140, 850)],
            anchors: [{ name: "_top", x: 70, y: 740 }],
            components: [],
          },
        },
      }),
      Aacute: makeGlyph("Aacute", 0x00c1, 600, [], {
        components: [
          { baseGlyph: "A", xOffset: 0, yOffset: 0 },
          { baseGlyph: "acutecomb", xOffset: 240, yOffset: -40 },
        ],
        layers: {
          bold: {
            advanceWidth: 660,
            contours: [],
            anchors: [],
            components: [
              { baseGlyph: "A", xOffset: 0, yOffset: 0 },
              { baseGlyph: "acutecomb", xOffset: 260, yOffset: -40 },
            ],
          },
        },
      }),
    });
    project.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    project.masters = [
      { id: "regular", name: "Regular", location: { wght: 400 }, metrics: project.metrics },
      { id: "bold", name: "Bold", location: { wght: 700 }, metrics: project.metrics },
    ];
    project.kerning = [{ left: "A", right: "Aacute", value: -20 }];

    const regBefore = contoursBounds(decomposeGlyph(project, "Aacute", "regular"));
    const boldBefore = contoursBounds(decomposeGlyph(project, "Aacute", "bold"));

    const after = deleteLetters(project, ["A"]);
    assert.equal(after.glyphs.A, undefined);
    assert.deepEqual(after.kerning, []);
    assert.deepEqual(after.glyphs.Aacute.components, []);
    assert.deepEqual(after.glyphs.Aacute.layers?.bold.components, []);
    assert.deepEqual(contoursBounds(decomposeGlyph(after, "Aacute", "regular")), regBefore);
    assert.deepEqual(contoursBounds(decomposeGlyph(after, "Aacute", "bold")), boldBefore);

    // Nor is anything left that names it: a letter that is drawn under this name later would have it again
    const named = deleteLetters({ ...project, verticalKerning: [{ left: "A", right: "A", value: -20 }], variationSequences: [{ base: 0x41, selector: 0xfe00, glyph: "A" }, { base: 0x41, selector: 0xfe01 }] }, ["A"]);
    assert.deepEqual([named.verticalKerning, named.variationSequences], [[], [{ base: 0x41, selector: 0xfe01 }]]);
    const both = deleteLetters(project, ["A", "Aacute"]);
    assert.equal(both.glyphs.A, undefined);
    assert.equal(both.glyphs.Aacute, undefined);
  });
});
