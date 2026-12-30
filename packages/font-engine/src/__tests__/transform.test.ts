/** Changing many letters at once. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject } from "@ductus/shared";
import { addMaster, contoursBounds, decomposeGlyph, masterLayer, scaleKerning, setUnitsPerEm, transformGlyphs } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

/** a and an accent, á made of both, and b. */
function letters(): FontProject {
  const a = { ...makeGlyph("a", 0x61, 500, [rectCCW(50, 0, 450, 500)]), anchors: [{ name: "top", x: 250, y: 520 }] };
  const acute = { ...makeGlyph("acute", 0xb4, 300, [rectCCW(100, 600, 200, 700)]) };
  const aacute = { ...makeGlyph("aacute", 0xe1, 500, []), components: [{ baseGlyph: "a", xOffset: 0, yOffset: 0 }, { baseGlyph: "acute", xOffset: 100, yOffset: -40 }] };
  const b = { ...makeGlyph("b", 0x62, 520, [rectCCW(60, 0, 460, 700)]), verticalOrigin: 880 };
  return { ...makeBaseProject({ a, acute, aacute, b }), kerning: [{ left: "a", right: "b", value: -30 }] };
}

const boxOf = (project: FontProject, name: string) => Object.values(contoursBounds(decomposeGlyph(project, name))!);
const ALL = ["a", "acute", "aacute", "b"];

describe("changing many letters at once", () => {
  it("makes letters larger with their widths, anchors and accents", () => {
    const project = letters();
    const next = transformGlyphs(project, ALL, { matrix: [1.5, 0, 0, 1.5, 0, 0] });
    for (const name of ALL) assert.deepEqual(boxOf(next, name), boxOf(project, name).map((value) => value * 1.5), name);
    assert.deepEqual(ALL.map((name) => next.glyphs[name].advanceWidth), [750, 450, 750, 780]);
    assert.deepEqual(next.glyphs.a.anchors, [{ name: "top", x: 375, y: 780 }]);
    assert.equal(next.glyphs.b.verticalOrigin, 1320);
    assert.deepEqual(next.glyphs.aacute.components, [{ baseGlyph: "a", xOffset: 0, yOffset: 0 }, { baseGlyph: "acute", xOffset: 150, yOffset: -60 }]);
    assert.deepEqual(scaleKerning(next, 1.5).kerning, [{ left: "a", right: "b", value: -45 }]);
  });

  it("does the same to an accented letter whose parts stay, and leaves other letters alone", () => {
    const project = letters();
    const next = transformGlyphs(project, ["aacute"], { matrix: [2, 0, 0, 1, 0, 0] });
    assert.deepEqual(boxOf(next, "aacute"), [100, 0, 900, 660]);
    assert.equal(next.glyphs.aacute.advanceWidth, 1000);
    assert.equal(next.glyphs.a, project.glyphs.a);
  });

  it("slants and turns accented letters as a whole, and keeps their widths", () => {
    for (const matrix of [[1, 0, 0.2, 1, 0, 0], [0.8, 0.6, -0.6, 0.8, 0, 0], [1, 0, 0, 1, 25, -10]] as [number, number, number, number, number, number][]) {
      const next = transformGlyphs(letters(), ALL, { matrix });
      const drawn = transformGlyphs({ ...letters(), glyphs: { aacute: { ...letters().glyphs.aacute, components: [], contours: decomposeGlyph(letters(), "aacute") } } }, ["aacute"], { matrix });
      boxOf(next, "aacute").forEach((value, i) => assert.ok(Math.abs(value - boxOf(drawn, "aacute")[i]) <= 1, `${matrix}`));
      assert.equal(next.glyphs.aacute.advanceWidth, 500);
    }
  });

  it("puts each letter by its own box and width", () => {
    const next = transformGlyphs(letters(), ALL, { matrix: ({ xMin, xMax }, width) => [1, 0, 0, 1, width / 2 - (xMin + xMax) / 2, 0] });
    for (const name of ALL) assert.equal(boxOf(next, name)[0] + boxOf(next, name)[2], next.glyphs[name].advanceWidth, name);
  });

  it("begins at the letters as they were, and keeps what else was done since", () => {
    const from = letters();
    const once = transformGlyphs(from, ["a"], { matrix: [1.1, 0, 0, 1.1, 0, 0] });
    const next = transformGlyphs({ ...once, glyphs: { ...once.glyphs, b: { ...once.glyphs.b, note: "new" } } }, ["a"], { matrix: [1.2, 0, 0, 1.2, 0, 0] }, { from });
    assert.deepEqual([boxOf(next, "a"), next.glyphs.b.note], [[60, 0, 540, 600], "new"]);
  });

  it("changes one master and leaves the others", () => {
    const { project, masterId } = addMaster(letters(), { location: { wght: 700 }, isCopy: true });
    const next = transformGlyphs(project, ALL, { matrix: [2, 0, 0, 2, 0, 0] }, { masterId });
    assert.equal(masterLayer(next, "a", masterId)!.advanceWidth, 1000);
    assert.equal(next.glyphs.a.advanceWidth, 500);
  });

  it("keeps the look of a font when it gets another em", () => {
    const { project } = addMaster(letters(), { location: { wght: 700 }, isCopy: true });
    project.metrics = { ...project.metrics, lines: { hhea: { ascender: 900, descender: -250, lineGap: 50 }, win: { ascent: 950, descent: 300 }, useTypo: false } };
    const next = setUnitsPerEm(project, project.metrics.unitsPerEm * 2);
    for (const name of ALL) assert.deepEqual(boxOf(next, name), boxOf(project, name).map((value) => value * 2), name);
    assert.deepEqual([next.glyphs.a.advanceWidth, next.glyphs.a.layers!.wght700?.advanceWidth ?? Object.values(next.glyphs.a.layers!)[0].advanceWidth, next.kerning[0].value], [1000, 1000, -60]);
    const vertical = [{ left: "a", right: "b", value: -30 }];
    const tall = setUnitsPerEm({ ...project, verticalKerning: vertical, masters: project.masters.map((master) => ({ ...master, verticalKerning: vertical })) }, project.metrics.unitsPerEm * 2);
    for (const { verticalKerning } of [tall, ...tall.masters]) assert.equal(verticalKerning![0].value, -60);
    assert.deepEqual(next.metrics.lines, { hhea: { ascender: 1800, descender: -500, lineGap: 100 }, win: { ascent: 1900, descent: 600 }, useTypo: false });
    for (const { metrics } of [next, ...next.masters]) assert.deepEqual([metrics.unitsPerEm, metrics.xHeight, metrics.italicAngle], [project.metrics.unitsPerEm * 2, project.metrics.xHeight * 2, project.metrics.italicAngle]);
    assert.equal(setUnitsPerEm(project, project.metrics.unitsPerEm), project);
  });

  it("takes everything else along that is measured in units when the em changes", () => {
    const project = letters();
    const { a, b } = project.glyphs;
    const [master] = project.masters;
    const code = [
      "# up by 10",
      "lookup low_10 { pos a.10 b' <0 -12 30 0> \\7; } low_10;",
      "enum pos [a b] 100;",
      "markClass [acute] <anchor 250 -40 contourpoint 5> @TOP_2;",
      "sub a by b.20; parameters 10 0; lookupflag 8;",
      'pos a <0 0 5 0 <device NULL> <device 11 -1, 12 -2> <device NULL> <device NULL>>;',
    ].join("\n");
    const next = setUnitsPerEm(
      {
        ...project,
        glyphs: { ...project.glyphs, a: { ...a!, leftMetricsKey: "=b+10", rightMetricsKey: "=|b*0.95", widthMetricsKey: "=500" }, b: { ...b!, leftMetricsKey: "=|a - 4" } },
        masters: [{ ...master!, hinting: { blueScale: 0.04, blueShift: 7, blueFuzz: 1, largestSize: 60 } }],
        features: [{ tag: "test", title: "Test", enabled: true, autoGenerate: false, code }],
        rawFeaHeader: "valueRecordDef -15 far;",
      },
      project.metrics.unitsPerEm * 2
    );
    assert.deepEqual([next.glyphs.a!.leftMetricsKey, next.glyphs.a!.rightMetricsKey, next.glyphs.a!.widthMetricsKey, next.glyphs.b!.leftMetricsKey], ["=b+20", "=|b*0.95", "=1000", "=|a-8"]);
    assert.deepEqual(next.masters[0]!.hinting, { blueScale: 0.02, blueShift: 14, blueFuzz: 2, largestSize: 60 });
    assert.equal(next.rawFeaHeader, "valueRecordDef -30 far;");
    assert.deepEqual(next.features[0]!.code.split("\n"), [
      "# up by 10",
      "lookup low_10 { pos a.10 b' <0 -24 60 0> \\7; } low_10;",
      "enum pos [a b] 200;",
      "markClass [acute] <anchor 500 -80 contourpoint 5> @TOP_2;",
      "sub a by b.20; parameters 10 0; lookupflag 8;",
      "pos a <0 0 10 0 <device NULL> <device 11 -1, 12 -2> <device NULL> <device NULL>>;",
    ]);
  });
});
