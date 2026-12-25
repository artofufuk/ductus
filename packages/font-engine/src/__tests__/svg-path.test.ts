/** Outlines from and to SVG path data. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contourArea, contoursBounds, contoursFromSvgPath, svgPathFromContours } from "../index.js";

const points = (path: string) => contoursFromSvgPath(path).map(({ closed, nodes }) => [closed, nodes.map(({ x, y }) => [x, y])]);

describe("SVG path data", () => {
  it("reads lines, absolute, relative and repeated", () => {
    const square = [[true, [[0, 0], [100, 0], [100, 200], [0, 200]]]];
    for (const path of ["M0 0H100V200H0Z", "m0,0 h100 v200 h-100z", "M0 0 100 0 100 200 0 200 0 0Z", "M0 0L1e2 0L100 200L0 200Z"]) {
      assert.deepEqual(points(path), square, path);
    }
    assert.deepEqual(points("M10 10l5 0 0 5zm20 0h5v5z"), [[true, [[10, 10], [15, 10], [15, 15]]], [true, [[30, 10], [35, 10], [35, 15]]]]);
  });

  it("reads curves, with their smooth forms", () => {
    const [{ nodes }] = contoursFromSvgPath("M0 0C0 50 50 100 100 100S200 50 200 0Q150 -50 100 -50T0 0Z");
    assert.deepEqual(nodes.map(({ degree }) => degree), [3, 3, 2, 2]);
    assert.deepEqual([nodes[1].outX, nodes[1].outY], [150, 100]);
    assert.deepEqual([nodes[3].outX, nodes[3].outY], [50, -50]);
  });

  it("draws arcs as circles", () => {
    const [circle] = contoursFromSvgPath("M0 300A300 300 0 0 1 600 300A300 300 0 0 1 0 300Z");
    assert.equal(circle.nodes.length, 4);
    const { xMin, xMax, yMin, yMax } = contoursBounds([circle])!;
    assert.deepEqual([xMin, xMax, yMin, yMax].map(Math.round), [0, 600, 0, 600]);
    assert.ok(Math.abs(Math.abs(contourArea(circle)) - Math.PI * 300 ** 2) < 200);
    // Flags may stand together with no space, and too small a radius grows.
    assert.equal(contoursFromSvgPath("M0 0A10 10 0 1 1 100 0Z")[0].nodes.length, 2 + 1);
  });

  it("gives back what it wrote", () => {
    for (const path of ["M0 0L100 0L100 200Z", "M0 0C0 50 50 100 100 100L100 0Z", "M0 0Q50 100 100 0Z", "M0 0L50 50"]) {
      assert.equal(svgPathFromContours(contoursFromSvgPath(path)), path);
    }
  });

  it("says what is wrong", () => {
    assert.throws(() => contoursFromSvgPath("M0 0L10"), /takes 2 numbers/);
    assert.throws(() => contoursFromSvgPath("M0 0 X"), /'X'/);
    assert.throws(() => contoursFromSvgPath("M0 0 # 5 5"), /'#'/);
    assert.deepEqual(contoursFromSvgPath(""), []);
  });
});
