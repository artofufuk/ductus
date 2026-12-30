import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject, GlyphContour, GlyphData } from "@ductus/shared";
import { autoKernPair, autoKernProject, autoSpaceProject, getKerningValue, getSidebearings, setGlyphClass, setKerningPair } from "../index.js";

function poly(pts: [number, number][]): GlyphContour {
  return {
    closed: true,
    nodes: pts.map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 as const }))
  };
}

function makeGlyph(name: string, unicode: number, advanceWidth: number, contours: GlyphContour[]): GlyphData {
  return {
    name,
    unicode,
    character: String.fromCodePoint(unicode),
    status: "draft",
    advanceWidth,
    contours,
    anchors: [],
    components: []
  };
}

function baseProject(glyphs: Record<string, GlyphData>): FontProject {
  return {
    schemaVersion: "1.0",
    id: "optical-test",
    familyName: "OpticalTest",
    styleName: "Regular",
    postscriptName: "OpticalTest-Regular",
    versionMajor: 1,
    versionMinor: 0,
    metrics: { unitsPerEm: 1000, ascender: 800, capHeight: 700, xHeight: 500, baseline: 0, descender: -200, italicAngle: 0, lineGap: 0 },
    axes: [],
    masters: [{ id: "regular", name: "Regular", location: {}, metrics: { unitsPerEm: 1000, ascender: 800, capHeight: 700, xHeight: 500, baseline: 0, descender: -200, italicAngle: 0, lineGap: 0 } }],
    activeMasterId: "regular",
    glyphs,
    kerning: [],
    kerningClasses: { left: {}, right: {} },
    features: []
  };
}

describe("optical spacing and auto-kerning", () => {
  it("gives diagonal shapes tighter sidebearings than flat vertical stems", () => {
    const H = makeGlyph("H", 0x48, 700, [poly([[0, 0], [500, 0], [500, 700], [0, 700]])]);
    const V = makeGlyph("V", 0x56, 700, [poly([[250, 0], [500, 700], [0, 700]])]);
    const p = baseProject({ H, V });

    const { project: spaced, spaced: names } = autoSpaceProject(p);
    assert.deepEqual(names.sort(), ["H", "V"]);

    const hSb = getSidebearings(spaced, "H");
    const vSb = getSidebearings(spaced, "V");
    assert.ok(hSb.lsb > vSb.lsb, `expected H lsb (${hSb.lsb}) > V lsb (${vSb.lsb})`);
    assert.ok(hSb.rsb > vSb.rsb, `expected H rsb (${hSb.rsb}) > V rsb (${vSb.rsb})`);
  });

  it("kerns opposing diagonals (A+V) negatively while leaving flat H+H unkerned", () => {
    const H = makeGlyph("H", 0x48, 620, [poly([[60, 0], [560, 0], [560, 700], [60, 700]])]);
    const A = makeGlyph("A", 0x41, 620, [poly([[60, 0], [560, 0], [310, 700]])]);
    const V = makeGlyph("V", 0x56, 620, [poly([[310, 0], [560, 700], [60, 700]])]);
    const p = baseProject({ H, A, V });

    const { project: kerned, pairsAdded } = autoKernProject(p, { targetGap: 120, minClearance: 30 });
    assert.ok(pairsAdded > 0, "expected at least one optical kerning pair");
    assert.equal(getKerningValue(kerned, "H", "H").value, 0, "H+H should not be kerned");
    const av = getKerningValue(kerned, "A", "V").value;
    assert.ok(av < -20, `expected A+V negative kern, got ${av}`);
  });

  it("handles empty and degenerate glyphs without NaN or errors", () => {
    const empty = makeGlyph("B", 0x42, 600, []);
    const p = baseProject({ B: empty });
    const s = autoSpaceProject(p);
    const k = autoKernProject(s.project);
    assert.equal(s.spaced.length, 0);
    assert.equal(k.pairsAdded, 0);
  });

  it("leaves hand-kerned classes and explicit zero exceptions untouched", () => {
    const A = makeGlyph("A", 0x41, 620, [poly([[60, 0], [560, 0], [310, 700]])]);
    const Aacute = makeGlyph("Aacute", 0xc1, 620, [poly([[60, 0], [560, 0], [310, 700]])]);
    const V = makeGlyph("V", 0x56, 620, [poly([[310, 0], [560, 700], [60, 700]])]);
    let p = baseProject({ A, Aacute, V });
    p = setGlyphClass(p, "left", "@MMK_L_A", ["A", "Aacute"]);
    p = setGlyphClass(p, "right", "@MMK_R_V", ["V"]);
    p = setKerningPair(p, "@MMK_L_A", "@MMK_R_V", -20);
    p = setKerningPair(p, "Aacute", "V", 0, undefined, true);

    const { project: kerned } = autoKernProject(p);
    assert.deepEqual(getKerningValue(kerned, "A", "V"), { value: -20, source: "class-class" });
    assert.deepEqual(getKerningValue(kerned, "Aacute", "V"), { value: 0, source: "glyph-glyph" });

    // autoKernPair still computes a single pair even when it already has kerning.
    const suggested = autoKernPair(p, "A", "V");
    assert.ok(suggested !== null && suggested < -20);
  });

  it("prioritizes letter pairs over punctuation and emits class pairs", () => {
    const glyphs: Record<string, GlyphData> = {
      A: makeGlyph("A", 0x41, 620, [poly([[60, 0], [560, 0], [310, 700]])]),
      Aacute: makeGlyph("Aacute", 0xc1, 620, [poly([[60, 0], [560, 0], [310, 700]])]),
      V: makeGlyph("V", 0x56, 620, [poly([[310, 0], [560, 700], [60, 700]])]),
      exclam: makeGlyph("exclam", 0x21, 200, [poly([[80, 0], [120, 0], [120, 700], [80, 700]])]),
      period: makeGlyph("period", 0x2e, 200, [poly([[80, 0], [120, 0], [120, 100], [80, 100]])]),
      box: makeGlyph("box", 0x2500, 600, [poly([[0, 300], [600, 300], [600, 350], [0, 350]])]),
    };
    let p = baseProject(glyphs);
    p = setGlyphClass(p, "left", "@MMK_L_A", ["A", "Aacute"]);
    p = setGlyphClass(p, "right", "@MMK_R_V", ["V"]);

    const { project: kerned } = autoKernProject(p, { maxPairs: 2 });
    assert.ok(getKerningValue(kerned, "V", "A").value < -20);
    assert.equal(getKerningValue(kerned, "A", "V").source, "class-class");
    assert.ok(kerned.kerning.every((pair) => pair.left !== "box" && pair.right !== "box"));
  });

  const triangle = (name: string, code: number) => makeGlyph(name, code, 620, [poly([[60, 0], [560, 0], [310, 700]])]);
  const wedge = (name: string, code: number) => makeGlyph(name, code, 620, [poly([[310, 0], [560, 700], [60, 700]])]);

  it("kerns the letters of the alphabet before their accented forms, and keeps places for punctuation", () => {
    const accentedA = [..."ÀÁÂÃÄÅĀĂĄǍ"].map((letter, i) => triangle(`a${i}`, letter.codePointAt(0)!));
    const accentedY = [..."ÝŶŸȲẎỲỴỶỸ"].map((letter, i) => wedge(`y${i}`, letter.codePointAt(0)!));
    const period = makeGlyph("period", 0x2e, 200, [poly([[80, 0], [120, 0], [120, 100], [80, 100]])]);
    // In the order of a font that somebody opens, where the plain letters may come last
    const list = [...accentedA, ...accentedY, period, triangle("A", 0x41), wedge("V", 0x56), wedge("Y", 0x59)];
    const { project, pairsAdded } = autoKernProject(baseProject(Object.fromEntries(list.map((glyph) => [glyph.name, glyph]))), { maxPairs: 10 });
    assert.equal(pairsAdded, 10);
    for (const [left, right] of [["A", "V"], ["V", "A"], ["A", "Y"], ["Y", "A"], ["V", "period"]]) assert.ok(getKerningValue(project, left, right).value < -20, `${left} ${right} has no kerning`);
  });

  it("uses only the heights shared by each pair, even after a taller pair", () => {
    const letter = (name: string, top: number, left: number, right: number) =>
      makeGlyph(name, name.charCodeAt(0), 600, [poly([[70, 0], [530, 0], [right, top], [left, top]])]);
    const p = baseProject({
      A: letter("A", 700, 280, 400), B: letter("B", 200, 245, 350),
      C: letter("C", 40, 210, 300), D: letter("D", 400, 175, 250),
    });
    p.metrics.ascender = 910;
    // The sample heights are -30, 10, 50, ... so C has only one and cannot form a pair.
    const { project } = autoKernProject(p, { threshold: 0 });
    assert.deepEqual(project.kerning.map(({ left, right, value }) => [left + right, value]), [
      ["AA", -25], ["DA", -25], ["DD", -25], ["BB", -20], ["DB", -20],
      ["AB", -15], ["AD", -15], ["BA", -15], ["BD", -15],
    ]);
    assert.equal(autoKernPair(p, "A", "C"), null);
    const spaced = autoSpaceProject(p).project;
    assert.deepEqual(["A", "B", "C", "D"].map((name) => spaced.glyphs[name].advanceWidth), [561, 563, 574, 560]);
  });

  it("leaves room between open letters and does not take all of them to the limit", () => {
    const { project } = autoKernProject(baseProject({ A: triangle("A", 0x41), V: wedge("V", 0x56) }));
    const { value } = getKerningValue(project, "A", "V");
    assert.ok(value < -40 && value > -180, `A V is ${value}`);
  });

  it("does not kern figures of one width with each other", () => {
    const figures = (width: number) => ({ one: { ...triangle("one", 0x31), advanceWidth: width }, seven: wedge("seven", 0x37), A: triangle("A", 0x41) });
    const tabular = autoKernProject(baseProject(figures(620))).project;
    assert.equal(getKerningValue(tabular, "one", "seven").value, 0);
    assert.ok(getKerningValue(tabular, "seven", "A").value < -20);
    assert.ok(getKerningValue(autoKernProject(baseProject(figures(640))).project, "one", "seven").value < -20);
  });

  it("spaces a letter that has no width yet, and not a mark without one", () => {
    const hebrewPoint = { ...makeGlyph("point", 0x5b0, 0, [poly([[-40, -100], [40, -100], [40, -40], [-40, -40]])]) };
    const nameless = { ...hebrewPoint, name: "point.alt", unicode: null, character: "" };
    const { project, spaced, keptMarks } = autoSpaceProject(baseProject({ A: { ...triangle("A", 0x41), advanceWidth: 0 }, point: hebrewPoint, "point.alt": nameless }));
    assert.deepEqual(spaced, ["A"]);
    assert.ok(project.glyphs.A.advanceWidth > 500);
    assert.equal(keptMarks, 2);
    assert.equal(project.glyphs["point.alt"].advanceWidth, 0);
  });

  it("keeps the figures of an italic at one width, also the second time", () => {
    const slanted = (name: string, code: number, width: number) => makeGlyph(name, code, 500, [poly([[40, 0], [40 + width, 0], [40 + width + 123.4, 700], [163.4, 700]])]);
    const base = baseProject({ zero: slanted("zero", 0x30, 401), one: slanted("one", 0x31, 97), two: slanted("two", 0x32, 333) });
    const metrics = { ...base.metrics, italicAngle: -10 };
    let project: FontProject = { ...base, metrics, masters: base.masters.map((master) => ({ ...master, metrics })) };
    for (let i = 0; i < 2; i++) {
      const result = autoSpaceProject(project);
      project = result.project;
      assert.ok(result.keptTabular);
      const widths = ["zero", "one", "two"].map((name) => project.glyphs[name].advanceWidth);
      assert.equal(new Set(widths).size, 1, widths.join(" "));
      assert.ok(Number.isInteger(widths[0]));
    }
  });
});
