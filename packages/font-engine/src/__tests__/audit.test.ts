/** Diagnostics of the preflight audit. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { auditProject } from "../index.js";
import { lineNode, makeBaseProject, makeGlyph, rectCW } from "./helpers.js";

describe("audit diagnostics", () => {
  it("reports open contours, wrong winding, off-grid, zero-length, negative advance, missing base", () => {
    const badGlyph = makeGlyph(
      "bad",
      null,
      -10,
      [
        rectCW(0.5, 0, 100, 100), // wrong winding + off-grid
        { closed: false, nodes: [lineNode(0, 0), lineNode(0, 0)] } // open + zero-length
      ],
      { components: [{ baseGlyph: "missingBase", xOffset: 0, yOffset: 0 }] }
    );
    const project = makeBaseProject({ bad: badGlyph });
    const diags = auditProject(project);
    const codes = new Set(diags.map((d) => d.code));
    assert.ok(codes.has("NEGATIVE_ADVANCE"));
    assert.ok(codes.has("WRONG_WINDING"));
    assert.ok(codes.has("OPEN_CONTOUR"));
    assert.ok(codes.has("ZERO_LENGTH_SEGMENT"));
    assert.ok(codes.has("OFF_GRID"));
    assert.ok(codes.has("MISSING_COMPONENT_BASE"));
  });
});
