/** Icons stand in the middle of their box and on whole pixels, wherever they are shown. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { inflateSync } from "node:zlib";
import { boundsOf, FIELD_ICONS, polygonsOf, TOOL_ICONS } from "../scripts/icon-bounds.mjs";
import { panelIcons } from "../scripts/panel-icons.mjs";

const BOXES = [
  [TOOL_ICONS, 13],
  [FIELD_ICONS, 17],
];
/** In pixels; less than anybody sees on a screen with four pixels for one. */
const TOLERANCE = 0.05;

describe("icons", () => {
  it("measures lines with their width, corners and curves", () => {
    assert.deepEqual(boundsOf({ line: "M1 3.5h8" }), [1, 3, 9, 4]);
    assert.deepEqual(boundsOf({ line: "M1.5 1.5h9v9h-9z" }), [1, 1, 11, 11]);
    assert.deepEqual(boundsOf({ line: "M11.5 6.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0z" }), [1, 1, 12, 12]);
    assert.deepEqual(boundsOf({ fill: "M2 2q0-4 4-4v4z" }), [2, -2, 6, 2]);
    // The tip of an arrow stands out by half the diagonal of a pixel
    assert.deepEqual(boundsOf({ line: "M6 2L2 6l4 4" }).slice(0, 1), [1.29]);
  });

  it("are in the middle of their box, and inside of it", () => {
    const wrong = [];
    for (const [icons, size] of BOXES) {
      for (const [name, drawing] of Object.entries(icons)) {
        const [left, top, right, bottom] = boundsOf(drawing);
        const [x, y] = [(left + right - size) / 2, (top + bottom - size) / 2];
        if (Math.abs(x) > TOLERANCE || Math.abs(y) > TOLERANCE) wrong.push(`${name} is off by ${x.toFixed(2)}, ${y.toFixed(2)}`);
        if (left < -TOLERANCE || top < -TOLERANCE || right > size + TOLERANCE || bottom > size + TOLERANCE) wrong.push(`${name} is cut off at the edge`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  it("have their straight lines in the middle of a pixel", () => {
    const wrong = [];
    for (const [icons] of BOXES) {
      for (const [name, { line = "", dash = "" }] of Object.entries(icons)) {
        for (const { points, isClosed } of polygonsOf(line + dash)) {
          const own = isClosed ? [...points, points[0]] : points;
          own.slice(1).forEach(([x, y], i) => {
            const [fromX, fromY] = own[i];
            if (Math.hypot(x - fromX, y - fromY) < 1.5) return;
            const across = Math.abs(x - fromX) < 1e-6 ? x : Math.abs(y - fromY) < 1e-6 ? y : 0.5;
            if (Math.abs((((across % 1) + 1) % 1) - 0.5) > 1e-6) wrong.push(`${name}: a line at ${across}`);
          });
        }
      }
    }
    assert.deepEqual(wrong, []);
  });

  it("are the same on the collapsed panels", () => {
    const folder = new URL("../../../cep/icons/", import.meta.url);
    const files = panelIcons();
    assert.deepEqual(readdirSync(folder).sort(), [...files.keys()].sort());
    for (const [name, { pixels, gray }] of files) {
      const png = readFileSync(new URL(encodeURIComponent(name), folder));
      const length = png.readUInt32BE(33);
      const rows = inflateSync(png.subarray(41, 41 + length));
      const size = Math.sqrt(pixels.length);
      const found = pixels.map((_, i) => rows[Math.floor(i / size) + 1 + i * 4 + 3]);
      assert.equal(rows[1], gray, name);
      assert.ok(found.every((alpha, i) => Math.abs(alpha - pixels[i]) <= 1), `${name} is out of date: npm run icons --workspace=@ductus/panel`);
    }
  });
});
