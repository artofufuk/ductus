import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import {
  GLYPH_BAD_CONTOUR_DROPPED,
  GLYPH_INT16_OVERFLOW,
  MAX_INTERSECTIONS,
  WASM_BYTE_LENGTH,
  WASM_SHA256,
  buildSimpleGlyph,
  initNativeCore,
  iupOptimize,
  nativeCoreAvailable,
  nativeCoreStatus,
  nestingDepths,
  selfIntersections,
  setNativeCoreEnabled,
} from "../index.js";
import { WASM_BASE64 } from "../wasm-binary.generated.js";

function line(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}

function rect(x0: number, y0: number, x1: number, y1: number, ccw = true): GlyphContour {
  const pts: [number, number][] = ccw
    ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    : [[x0, y0], [x0, y1], [x1, y1], [x1, y0]];
  return { closed: true, nodes: pts.map(([x, y]) => line(x, y)) };
}

describe("native core loader", () => {
  it("embeds the module it claims to embed", () => {
    const bytes = Buffer.from(WASM_BASE64, "base64");
    assert.equal(bytes.length, WASM_BYTE_LENGTH);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), WASM_SHA256);
    assert.deepEqual([...bytes.subarray(0, 4)], [0x00, 0x61, 0x73, 0x6d]);
  });

  it("loads synchronously in Node and reports ready", () => {
    setNativeCoreEnabled(undefined);
    assert.equal(nativeCoreAvailable(), true);
    assert.deepEqual(nativeCoreStatus(), { state: "ready" });
  });

  it("can be switched off and on again", async () => {
    setNativeCoreEnabled(false);
    assert.equal(nativeCoreAvailable(), false);
    assert.equal(nativeCoreStatus().state, "disabled");
    assert.equal(buildSimpleGlyph([rect(0, 0, 10, 10)], 1), null);
    assert.equal(await initNativeCore(), false);
    setNativeCoreEnabled(true);
    assert.equal(await initNativeCore(), true);
    assert.equal(nativeCoreAvailable(), true);
    setNativeCoreEnabled(undefined);
  });
});

describe("native kernels", () => {
  it("encodes a simple glyph record with its bounding box", () => {
    const res = buildSimpleGlyph([rect(0, 0, 500, 700), rect(100, 100, 400, 600, false)], 1);
    assert.ok(res);
    assert.equal(res.status, 0);
    assert.equal(res.contourCount, 2);
    assert.equal(res.pointCount, 8);
    assert.deepEqual(res.bbox, { xMin: 0, yMin: 0, xMax: 500, yMax: 700 });
    assert.equal(res.bytes.length % 4, 0);
    const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    assert.equal(view.getInt16(0), 2); // numberOfContours
    assert.equal(view.getInt16(8), 700); // yMax
    assert.equal(view.getUint16(10), 3); // endPtsOfContours[0]
    assert.equal(view.getUint16(12), 7); // endPtsOfContours[1]
  });

  it("returns an empty record for empty and open outlines", () => {
    const empty = buildSimpleGlyph([], 1);
    assert.ok(empty);
    assert.equal(empty.bytes.length, 0);
    assert.equal(empty.bbox, null);
    const open = buildSimpleGlyph([{ ...rect(0, 0, 10, 10), closed: false }], 1);
    assert.ok(open);
    assert.equal(open.bytes.length, 0);
  });

  it("skips contours with invalid coordinates and flags int16 overflow", () => {
    const bad = rect(0, 0, 10, 10);
    bad.nodes[2].outY = Number.NaN;
    const res = buildSimpleGlyph([rect(0, 0, 100, 100), bad], 1);
    assert.ok(res);
    assert.equal(res.status & GLYPH_BAD_CONTOUR_DROPPED, GLYPH_BAD_CONTOUR_DROPPED);
    assert.equal(res.firstBadContour, 1);
    assert.equal(res.contourCount, 1);

    const wide = buildSimpleGlyph([rect(0, 0, 40000, 100)], 1);
    assert.ok(wide);
    assert.equal(wide.status & GLYPH_INT16_OVERFLOW, GLYPH_INT16_OVERFLOW);
    assert.equal(wide.bbox?.xMax, 40000);
  });

  it("computes nesting depths and signed areas", () => {
    const res = nestingDepths([rect(0, 0, 100, 100), rect(10, 10, 90, 90, false), rect(200, 0, 300, 100)]);
    assert.ok(res);
    assert.deepEqual([...res.depths], [0, 1, 0]);
    assert.deepEqual([...res.areas], [10000, -6400, 10000]);
  });

  it("finds a contour that crosses itself", () => {
    const bow: GlyphContour = { closed: true, nodes: [line(0, 0), line(100, 100), line(100, 0), line(0, 100)] };
    const res = selfIntersections([rect(0, 0, 10, 10), bow]);
    assert.ok(res);
    assert.equal(res.truncated, false);
    assert.deepEqual(res.hits, [{ contourIndex: 1, nodeA: 0, nodeB: 2, x: 50, y: 50 }]);
    const none = selfIntersections([rect(0, 0, 10, 10)]);
    assert.deepEqual(none, { hits: [], truncated: false });
    const capped = selfIntersections([bow], 16, 0);
    assert.deepEqual(capped, { hits: [], truncated: true });
    assert.equal(MAX_INTERSECTIONS, 32);
  });

  it("survives hostile input without trapping", () => {
    const nodes: GlyphNode[] = [];
    for (let i = 0; i < 2000; i++) {
      const v = i % 7 === 0 ? Number.POSITIVE_INFINITY : (i * 7919) % 2000;
      nodes.push({ x: v, y: (i * 104729) % 3000, inX: v, inY: 0, outX: -v, outY: 5, degree: (i % 5) as 1 | 2 | 3 });
    }
    const contours: GlyphContour[] = [{ closed: true, nodes }, { closed: true, nodes: nodes.slice(1, 900).map((n) => ({ ...n, x: n.x % 1000 })) }];
    assert.ok(buildSimpleGlyph(contours, 0.001));
    assert.ok(nestingDepths(contours));
    assert.ok(selfIntersections(contours));
    assert.equal(nativeCoreStatus().state, "ready");
  });

  it("rejects bad limits and mismatched IUP arrays without disabling the module", () => {
    const bow: GlyphContour = { closed: true, nodes: [line(0, 0), line(100, 100), line(100, 0), line(0, 100)] };
    const safe = selfIntersections([bow], 16, Number.NaN);
    assert.ok(safe);
    assert.equal(safe.hits.length, 1);
    assert.equal(iupOptimize([0, 0, 1, 1, 2, 2, 3, 3], [0, 0], [], 0.5), null);
    assert.equal(iupOptimize(new Float64Array((65540) * 2), new Float64Array((65540) * 2), [], 0.5), null);
    assert.equal(nativeCoreStatus().state, "ready");
  });

  it("respects DUCTUS_NATIVE=0 when restoring the default setting", () => {
    const before = process.env.DUCTUS_NATIVE;
    process.env.DUCTUS_NATIVE = "0";
    try {
      setNativeCoreEnabled(true);
      assert.equal(nativeCoreAvailable(), true);
      setNativeCoreEnabled(undefined);
      assert.equal(nativeCoreAvailable(), false);
      assert.equal(nativeCoreStatus().state, "disabled");
    } finally {
      if (before === undefined) delete process.env.DUCTUS_NATIVE;
      else process.env.DUCTUS_NATIVE = before;
      setNativeCoreEnabled(undefined);
    }
  });
});
