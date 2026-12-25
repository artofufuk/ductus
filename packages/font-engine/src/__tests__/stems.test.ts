/** Stroke widths of simple letters. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GlyphContour } from "@ductus/shared";
import { measureStems } from "../index.js";
import { rectCCW, rectCW } from "./helpers.js";

/** A circle of four cubic curves; clockwise when `r` is negative. */
function circle(cx: number, cy: number, r: number): GlyphContour {
  const k = 0.5523 * Math.abs(r);
  const s = Math.sign(r);
  const node = (x: number, y: number, dx: number, dy: number) => ({ x, y, inX: x - dx, inY: y - dy, outX: x + dx, outY: y + dy, degree: 3 as const });
  const a = Math.abs(r);
  const nodes = [node(cx + a, cy, 0, s * k), node(cx, cy + s * a, -k, 0), node(cx - a, cy, 0, -s * k), node(cx, cy - s * a, k, 0)];
  return { closed: true, nodes };
}

describe("stem widths", () => {
  it("measures stems and bars of an H made of overlapping parts", () => {
    const H = [rectCCW(80, 0, 164, 700), rectCCW(500, 0, 584, 700), rectCCW(150, 320, 520, 392)];
    assert.deepEqual(measureStems(H), { vertical: 84, horizontal: 72 });
  });

  it("does not take the length of a stroke for its width", () => {
    assert.deepEqual(measureStems([rectCCW(0, 0, 90, 700)]), { vertical: 90, horizontal: null });
    assert.deepEqual(measureStems([rectCCW(0, 250, 320, 320)]), { vertical: null, horizontal: 70 });
  });

  it("measures a ring at its sides", () => {
    const { vertical, horizontal } = measureStems([circle(300, 350, 300), circle(300, 350, -220)]);
    assert.ok(vertical !== null && vertical >= 80 && vertical < 90, String(vertical));
    assert.ok(horizontal !== null && horizontal >= 80 && horizontal < 90, String(horizontal));
  });

  it("sees through a counter, and has nothing to say about nothing", () => {
    assert.deepEqual(measureStems([rectCCW(0, 0, 600, 700), rectCW(60, 50, 540, 650)]), { vertical: 60, horizontal: 50 });
    assert.deepEqual(measureStems([]), { vertical: null, horizontal: null });
    assert.deepEqual(measureStems([{ closed: false, nodes: [] }]), { vertical: null, horizontal: null });
  });
});
