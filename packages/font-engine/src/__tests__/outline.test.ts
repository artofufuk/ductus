/** Contour geometry: direction, bounds, extremes and node edits. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GlyphContour } from "@ductus/shared";
import {
  addExtremes,
  addExtremesWithSplits,
  auditGlyph,
  contourArea,
  contourNestingDepths,
  contourNestingDepthsTS,
  contoursBounds,
  correctDirection,
  deleteNode,
  growContours,
  reverseContour,
  roundContours,
  setStartNode,
  splitSegment,
  transformContours,
} from "../index.js";
import { makeGlyph, rectCCW, rectCW } from "./helpers.js";

describe("outline geometry", () => {
  it("does not take overlapping parts of a letter for counters", () => {
    const stems = [rectCCW(80, 0, 170, 700), rectCCW(470, 0, 560, 700)];
    const bar = rectCCW(120, 310, 520, 390); // starts inside one stem and ends inside the other
    for (const contours of [[...stems, bar], [bar, ...stems], [...stems, bar].map(reverseContour)]) {
      assert.deepEqual(contourNestingDepths(contours), [0, 0, 0]);
      assert.deepEqual(contourNestingDepthsTS(contours), [0, 0, 0]);
      assert.ok(correctDirection(contours).every((contour) => contourArea(contour) > 0));
    }
    // A counter may touch the outline that it is in.
    assert.deepEqual(contourNestingDepths([rectCCW(0, 0, 500, 700), rectCCW(0, 100, 400, 600)]), [0, 1]);
  });

  it("computes signed area and corrects nested PostScript winding direction", () => {
    const outerWrong = rectCW(0, 0, 500, 700); // CW, should become CCW
    const holeWrong = rectCCW(100, 100, 400, 600); // CCW, should become CW
    const islandWrong = rectCW(200, 200, 300, 500); // CW, should become CCW

    assert.ok(contourArea(outerWrong) < 0);
    assert.ok(contourArea(holeWrong) > 0);
    assert.ok(contourArea(islandWrong) < 0);

    const fixed = correctDirection([outerWrong, holeWrong, islandWrong]);
    assert.ok(contourArea(fixed[0]) > 0, "outer contour must be CCW");
    assert.ok(contourArea(fixed[1]) < 0, "counter must be CW");
    assert.ok(contourArea(fixed[2]) > 0, "island inside counter must be CCW");
    assert.equal(Math.round(contourArea(fixed[0])), 350000);
  });

  it("reverses contours cleanly and preserves exact area magnitude", () => {
    const cubicCircle: GlyphContour = {
      closed: true,
      nodes: [
        { x: 0, y: 100, inX: 0, inY: 45, outX: 0, outY: 155, degree: 3, smooth: true },
        { x: 100, y: 200, inX: 45, inY: 200, outX: 155, outY: 200, degree: 3, smooth: true },
        { x: 200, y: 100, inX: 200, inY: 155, outX: 200, outY: 45, degree: 3, smooth: true },
        { x: 100, y: 0, inX: 155, inY: 0, outX: 45, outY: 0, degree: 3, smooth: true }
      ]
    };
    const a1 = contourArea(cubicCircle);
    const rev = reverseContour(cubicCircle);
    const a2 = contourArea(rev);
    assert.ok(Math.abs(a1 + a2) < 1e-6);
  });

  it("computes exact cubic curve bounds and splits at interior extrema", () => {
    // Diagonal cubic bulging above y=100 and right of x=100
    const arch: GlyphContour = {
      closed: true,
      nodes: [
        { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 200, degree: 3 },
        { x: 100, y: 100, inX: 200, inY: 100, outX: 100, outY: 100, degree: 1 },
        { x: 100, y: 0, inX: 100, inY: 0, outX: 100, outY: 0, degree: 1 }
      ]
    };
    const boundsBefore = contoursBounds([arch]);
    assert.ok(boundsBefore !== null);
    assert.ok(boundsBefore.yMax > 120, `expected yMax > 120, got ${boundsBefore.yMax}`);
    assert.ok(boundsBefore.xMax > 120, `expected xMax > 120, got ${boundsBefore.xMax}`);

    const { contours: withExtrema, splits } = addExtremesWithSplits([arch]);
    assert.deepEqual(splits, [[0, 0, 2]]);
    assert.deepEqual([[arch]].map(addExtremes), [withExtrema]);
    assert.ok(withExtrema[0].nodes.length > arch.nodes.length, "should insert extremum nodes");
    const boundsAfter = contoursBounds(withExtrema);
    assert.ok(boundsAfter !== null);
    assert.ok(Math.abs(boundsAfter.xMax - boundsBefore.xMax) < 1e-4);
    assert.ok(Math.abs(boundsAfter.yMax - boundsBefore.yMax) < 1e-4);

    // Verify auditGlyph reports MISSING_EXTREMA before, and none after
    const diagBefore = auditGlyph(makeGlyph("arch", null, 200, [arch]));
    assert.ok(diagBefore.some((d) => d.code === "MISSING_EXTREMA"));
    const diagAfter = auditGlyph(makeGlyph("arch", null, 200, withExtrema));
    assert.equal(
      diagAfter.filter((d) => d.code === "MISSING_EXTREMA").length,
      0
    );
  });

  it("supports splitSegment, deleteNode, setStartNode, roundContours, transformContours", () => {
    const r = rectCCW(0, 0, 100, 200);
    const split = splitSegment(r, 0, 0.5);
    assert.equal(split.nodes.length, 5);
    assert.equal(split.nodes[1].x, 50);
    assert.equal(split.nodes[1].y, 0);

    const deleted = deleteNode(split, 1);
    assert.equal(deleted.nodes.length, 4);

    const rotated = setStartNode(r, 2);
    assert.equal(rotated.nodes[0].x, 100);
    assert.equal(rotated.nodes[0].y, 200);

    const scaled = transformContours([r], [1.5, 0, 0, 1.5, 10.4, 20.6]);
    const rounded = roundContours(scaled);
    assert.equal(rounded[0].nodes[0].x, 10);
    assert.equal(rounded[0].nodes[0].y, 21);
  });

  it("handles opposite-sign offsets in growContours", () => {
    const r = rectCCW(100, 100, 300, 500);
    const [out] = growContours([r], 20, -10);
    const b = contoursBounds([out])!;
    assert.equal(Math.round(b.xMin), 80);
    assert.equal(Math.round(b.xMax), 320);
    assert.equal(Math.round(b.yMin), 110);
    assert.equal(Math.round(b.yMax), 490);
  });

  it("makes slanted strokes as much wider as upright ones", () => {
    const at = (x: number, y: number) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 as const });
    const [{ nodes }] = growContours([{ closed: true, nodes: [at(0, 0), at(80, 0), at(480, 700), at(400, 700)] }], 20, 0);
    const middle = (from: { x: number; y: number }, to: { x: number; y: number }) => from.x + ((to.x - from.x) * (350 - from.y)) / (to.y - from.y);
    assert.equal(Math.round(middle(nodes[1], nodes[2]) - middle(nodes[0], nodes[3])), 120);
  });
});
