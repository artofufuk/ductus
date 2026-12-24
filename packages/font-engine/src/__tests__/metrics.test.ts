/** Sidebearings and metrics keys. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyMetricsKeys, getSidebearings, glyphBounds, setAdvanceWidth, setSidebearings } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

describe("metrics and metrics keys", () => {
  it("computes and updates sidebearings, resolves metric keys in dependency order, and detects cycles", () => {
    const project = makeBaseProject({
      H: makeGlyph("H", 0x48, 600, [rectCCW(50, 0, 550, 700)]), // lsb=50, rsb=50
      O: makeGlyph("O", 0x4f, 680, [rectCCW(40, 0, 640, 700)]), // lsb=40, rsb=40
      I: makeGlyph("I", 0x49, 300, [rectCCW(10, 0, 110, 700)], {
        leftMetricsKey: "=H+10", // 60
        rightMetricsKey: "=|H" // 50 (opposite side of H)
      }),
      J: makeGlyph("J", 0x4a, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=I", // depends on I -> should get 60
        rightMetricsKey: "=O*0.95" // round(38) = 38
      }),
      K: makeGlyph("K", 0x4b, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=O-5" // 35
      }),
      X: makeGlyph("X", 0x58, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=Y"
      }),
      Y: makeGlyph("Y", 0x59, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=X"
      })
    });

    assert.deepEqual(getSidebearings(project, "H"), { lsb: 50, rsb: 50, advanceWidth: 600 });
    assert.deepEqual(glyphBounds(project, "H"), { xMin: 50, yMin: 0, xMax: 550, yMax: 700 });

    const shifted = setSidebearings(project, "H", { lsb: 70, rsb: 80 });
    assert.deepEqual(getSidebearings(shifted, "H"), { lsb: 70, rsb: 80, advanceWidth: 650 });

    const widened = setAdvanceWidth(shifted, "H", 700);
    assert.equal(getSidebearings(widened, "H").advanceWidth, 700);

    const { project: updated, changed, errors } = applyMetricsKeys(project);
    assert.deepEqual(getSidebearings(updated, "I"), { lsb: 60, rsb: 50, advanceWidth: 210 });
    assert.deepEqual(getSidebearings(updated, "J"), { lsb: 60, rsb: 38, advanceWidth: 198 });
    assert.equal(getSidebearings(updated, "K").lsb, 35);
    assert.ok(changed.includes("I"));
    assert.ok(changed.includes("J"));
    assert.ok(changed.includes("K"));
    assert.ok(
      errors.some((e) => e.glyph === "X" && /cyclic/i.test(e.message)),
      "expected cycle error for X"
    );
    assert.ok(
      errors.some((e) => e.glyph === "Y" && /cyclic/i.test(e.message)),
      "expected cycle error for Y"
    );
  });
});
