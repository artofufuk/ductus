import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject, GlyphContour, GlyphData } from "@ductus/shared";
import { autoKernProject, autoSpaceProject, getKerningValue, getSidebearings } from "../index.js";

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
});
