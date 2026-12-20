import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import { setNativeCoreEnabled } from "@ductus/native-core";
import {
  auditGlyph,
  contourArea,
  contourNestingDepths,
  contourNestingDepthsTS,
  correctDirection,
  findSelfIntersections,
  findSelfIntersectionsTS,
} from "../index.js";

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function line(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}

function rect(x0: number, y0: number, x1: number, y1: number, ccw = true): GlyphContour {
  const pts: [number, number][] = ccw
    ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    : [[x0, y0], [x0, y1], [x1, y1], [x1, y0]];
  return { closed: true, nodes: pts.map(([x, y]) => line(x, y)) };
}

function glyph(contours: GlyphContour[]): GlyphData {
  return { name: "test", unicode: 0x41, status: "draft", advanceWidth: 600, contours, anchors: [], components: [] };
}

function randomContours(r: () => number): GlyphContour[] {
  const coord = () => Math.round((r() * 1000 - 500) * (r() < 0.5 ? 1 : 0.1) * 100) / 100;
  const out: GlyphContour[] = [];
  const count = 1 + Math.floor(r() * 3);
  for (let c = 0; c < count; c++) {
    const nodes: GlyphNode[] = [];
    const n = Math.floor(r() * 12);
    for (let i = 0; i < n; i++) {
      const d = r();
      nodes.push({
        x: coord(),
        y: coord(),
        inX: coord(),
        inY: coord(),
        outX: coord(),
        outY: coord(),
        degree: d < 0.5 ? 3 : d < 0.7 ? 2 : 1,
      });
      if (r() < 0.01) nodes[i].y = Number.NaN;
    }
    out.push({ closed: r() < 0.95, nodes });
  }
  return out;
}

const bowTie: GlyphContour = { closed: true, nodes: [line(0, 0), line(100, 100), line(100, 0), line(0, 100)] };

// A single cubic segment whose control points cross: the curve forms a loop.
const loop: GlyphContour = {
  closed: true,
  nodes: [
    { x: 0, y: 0, inX: 0, inY: 0, outX: 300, outY: 200, degree: 3 },
    { x: 100, y: 0, inX: -200, inY: 200, outX: 100, outY: 0, degree: 1 },
  ],
};

for (const mode of ["native", "typescript"] as const) {
  describe(`self-intersections (${mode})`, () => {
    afterEach(() => setNativeCoreEnabled(undefined));
    const use = () => setNativeCoreEnabled(mode === "native");

    it("reports crossing edges and loops but not clean or overlapping contours", () => {
      use();
      assert.deepEqual(findSelfIntersections([rect(0, 0, 100, 100), rect(50, 50, 150, 150)]).intersections, []);
      assert.deepEqual(findSelfIntersections([rect(0, 0, 10, 10), bowTie]).intersections, [
        { contourIndex: 1, nodeA: 0, nodeB: 2, x: 50, y: 50 },
      ]);
      const hits = findSelfIntersections([loop]).intersections;
      assert.equal(hits.length, 1);
      assert.equal(hits[0].nodeA, 0);
      assert.equal(hits[0].nodeB, 0);
    });

    it("adds SELF_INTERSECTION warnings to auditGlyph", () => {
      use();
      const diags = auditGlyph(glyph([bowTie, loop])).filter((d) => d.code === "SELF_INTERSECTION");
      assert.equal(diags.length, 2);
      assert.equal(diags[0].severity, "warning");
      assert.equal(diags[0].contourIndex, 0);
      assert.match(diags[0].message, /Contour #0 crosses itself between segments #0 and #2 near \(50, 50\)/);
      assert.match(diags[1].message, /Contour #1 segment #0 loops over itself/);
      assert.equal(auditGlyph(glyph([rect(0, 0, 100, 100)])).some((d) => d.code === "SELF_INTERSECTION"), false);
    });

    it("lists at most the limit and says more exist", () => {
      use();
      const zig: GlyphContour = { closed: true, nodes: [] };
      for (let i = 0; i < 12; i++) zig.nodes.push(line(i * 10, i % 2 ? 100 : 0));
      zig.nodes.push(line(110, 50), line(-10, 50));
      const all = findSelfIntersections([zig]);
      assert.equal(all.truncated, false);
      assert.ok(all.intersections.length > 3);
      const few = findSelfIntersections([zig], 16, 3);
      assert.equal(few.truncated, true);
      assert.deepEqual(few.intersections, all.intersections.slice(0, 3));
    });
  });
}

describe("native and TypeScript geometry agree exactly", () => {
  afterEach(() => setNativeCoreEnabled(undefined));

  it("on random outlines (nesting, areas, winding, self-intersections)", () => {
    const r = rng(20261220);
    for (let iter = 0; iter < 3000; iter++) {
      const contours = randomContours(r);
      const limit = [32, 3, 0, 1][iter % 4];
      setNativeCoreEnabled(true);
      const nativeHits = findSelfIntersections(contours, 16, limit);
      const nativeDepths = contourNestingDepths(contours);
      const nativeFixed = correctDirection(contours);
      setNativeCoreEnabled(false);
      assert.deepEqual(nativeHits, findSelfIntersectionsTS(contours, 16, limit), `intersections differ at ${iter}`);
      assert.deepEqual(nativeDepths, contourNestingDepthsTS(contours), `depths differ at ${iter}`);
      assert.deepEqual(nativeFixed, correctDirection(contours), `winding differs at ${iter}`);
    }
  });

  it("keeps contourArea in step with the native signed area", () => {
    const r = rng(7);
    for (let iter = 0; iter < 500; iter++) {
      const contours = randomContours(r).filter((c) => c.nodes.every((n) => Number.isFinite(n.y)));
      setNativeCoreEnabled(true);
      const fixed = correctDirection(contours);
      for (let i = 0; i < contours.length; i++) {
        if (!contours[i].closed || contours[i].nodes.length < 2) continue;
        const a = contourArea(contours[i]);
        const b = contourArea(fixed[i]);
        assert.ok(Math.abs(Math.abs(a) - Math.abs(b)) <= 1e-6 * Math.max(1, Math.abs(a)));
      }
    }
  });
});
