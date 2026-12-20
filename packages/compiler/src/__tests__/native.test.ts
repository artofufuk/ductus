import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import { nativeCoreAvailable, setNativeCoreEnabled } from "@ductus/native-core";
import { compileTTF } from "../index.js";

/** Deterministic PRNG (LCG) so failures reproduce. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function project(glyphs: Record<string, GlyphData>): FontProject {
  const metrics = {
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 700,
    xHeight: 500,
    baseline: 0,
    italicAngle: 0,
    lineGap: 0,
  };
  return {
    schemaVersion: "1.0",
    id: "native-test",
    familyName: "Native Test",
    styleName: "Regular",
    postscriptName: "NativeTest-Regular",
    versionMajor: 1,
    versionMinor: 0,
    metrics,
    axes: [],
    masters: [{ id: "m0", name: "Regular", location: {}, metrics }],
    activeMasterId: "m0",
    glyphs,
    kerning: [],
    kerningClasses: { left: {}, right: {} },
    features: [],
  };
}

function glyph(name: string, unicode: number, contours: GlyphContour[]): GlyphData {
  return { name, unicode, status: "draft", advanceWidth: 600, contours, anchors: [], components: [] };
}

function line(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}

function randomProject(r: () => number, hostile: boolean): FontProject {
  const coord = () => {
    const v = r() * 2400 - 1200;
    return r() < 0.2 ? Math.round(v) : v;
  };
  const glyphs: Record<string, GlyphData> = {};
  for (let g = 0; g < 24; g++) {
    const contours: GlyphContour[] = [];
    const count = 1 + Math.floor(r() * 4);
    for (let c = 0; c < count; c++) {
      const nodes: GlyphNode[] = [];
      const n = Math.floor(r() * 14);
      for (let i = 0; i < n; i++) {
        const d = r();
        const node: GlyphNode = {
          x: coord(),
          y: coord(),
          inX: coord(),
          inY: coord(),
          outX: coord(),
          outY: coord(),
          degree: d < 0.5 ? 3 : d < 0.7 ? 2 : 1,
        };
        if (hostile && r() < 0.03) node.outY = Number.NaN;
        if (hostile && r() < 0.02) node.x = 40000;
        if (hostile && r() < 0.01) node.y = -Infinity;
        nodes.push(node);
      }
      contours.push({ closed: r() < 0.93, nodes });
    }
    glyphs[`g${g}`] = glyph(`g${g}`, 0x41 + g, contours);
  }
  // A mixed glyph exercises component decomposition through the same path.
  glyphs.mixed = {
    ...glyph("mixed", 0x2a, [{ closed: true, nodes: [line(0, 0), line(50, 0), line(50, 50)] }]),
    components: [{ baseGlyph: "g0", xOffset: 30, yOffset: -20, xScale: -1 }],
  };
  return project(glyphs);
}

function compileBoth(p: FontProject, tolerance: number) {
  const realNow = Date.now;
  Date.now = () => 1766188800000; // head.created / head.modified must not differ between runs
  try {
    setNativeCoreEnabled(true);
    assert.equal(nativeCoreAvailable(), true, "native core should load in Node");
    const native = compileTTF(p, { quadraticTolerance: tolerance });
    setNativeCoreEnabled(false);
    const reference = compileTTF(p, { quadraticTolerance: tolerance });
    return { native, reference };
  } finally {
    Date.now = realNow;
    setNativeCoreEnabled(undefined);
  }
}

describe("native core differential compilation", () => {
  afterEach(() => setNativeCoreEnabled(undefined));

  it("produces byte-identical fonts and reports through both paths", () => {
    const r = rng(0x5eed);
    const tolerances = [1, 0.1, 4, 0.0001, 25];
    for (let iter = 0; iter < 60; iter++) {
      const p = randomProject(r, iter % 3 === 2);
      const tol = tolerances[iter % tolerances.length];
      const { native, reference } = compileBoth(p, tol);
      assert.deepEqual(native.report, reference.report, `report differs at iteration ${iter}`);
      assert.equal(Buffer.compare(Buffer.from(native.bytes), Buffer.from(reference.bytes)), 0, `bytes differ at iteration ${iter}`);
    }
  });

  it("warns about invalid coordinates, int16 overflow and a bad tolerance on both paths", () => {
    const nan = [line(0, 0), line(100, 0), line(100, 100)];
    nan[1] = { ...nan[1], outX: Number.NaN };
    const p = project({
      A: glyph("A", 0x41, [
        { closed: true, nodes: [line(0, 0), line(500, 0), line(500, 700)] },
        { closed: true, nodes: nan },
      ]),
      B: glyph("B", 0x42, [{ closed: true, nodes: [line(0, 0), line(40000, 0), line(40000, 100)] }]),
    });
    const { native, reference } = compileBoth(p, Number.NaN);
    assert.deepEqual(native.report.warnings, reference.report.warnings);
    const warnings = native.report.warnings.join("\n");
    assert.match(warnings, /Invalid quadraticTolerance NaN/);
    assert.match(warnings, /Glyph 'A': skipped contours with NaN, infinite or out-of-range coordinates \(first: #1\)/);
    assert.match(warnings, /Glyph 'B' has coordinates outside the TrueType 16-bit range/);
    assert.equal(native.report.glyphCount, 4);
  });

  it("leaves a glyph that exceeds the TrueType point limit empty and says so", () => {
    const nodes: GlyphNode[] = [];
    for (let i = 0; i < 70000; i++) nodes.push(line(i % 500, (i * 7) % 600));
    const { native, reference } = compileBoth(project({ big: glyph("big", 0x42, [{ closed: true, nodes }]) }), 1);
    assert.deepEqual(native.report, reference.report);
    assert.match(native.report.warnings.join("\n"), /exceeds the TrueType limit of 65535 points/);
  });
});
