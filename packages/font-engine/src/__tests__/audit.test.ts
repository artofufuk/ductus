/** Diagnostics of the preflight audit. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileTTF, readFont } from "@ductus/compiler";
import { auditProject } from "../index.js";
import { lineNode, makeBaseProject, makeGlyph, rectCCW, rectCW } from "./helpers.js";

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

  it("reports duplicate Unicode code points matching compiled cmap order and ignores unexported glyphs", () => {
    const project = makeBaseProject({
      A: makeGlyph("A", 0x0041, 600, [rectCCW(0, 0, 200, 700)]),
      Zed: makeGlyph("Zed", 0x0041, 600, [rectCCW(0, 0, 250, 700)]),
      AltB: makeGlyph("AltB", 0x0042, 600, [rectCCW(0, 0, 200, 700)], { unicodes: [0x0041] }),
      Hidden: makeGlyph("Hidden", 0x0041, 600, [rectCCW(0, 0, 200, 700)], { export: false }),
    });
    project.glyphOrder = [".notdef", "space", "Zed", "A", "AltB"];
    const dupes = auditProject(project).filter((d) => d.code === "DUPLICATE_UNICODE");
    assert.equal(dupes.length, 2);
    assert.deepEqual(dupes.map((d) => d.glyphName), ["A", "AltB"]);
    assert.equal(dupes[0].message, "U+0041 (A) belongs to 'Zed' already; 'A' cannot be typed.");

    // Verify compiled cmap agrees that 'Zed' wins U+0041.
    const { project: compiled } = readFont(compileTTF(project).bytes);
    const winner = Object.values(compiled.glyphs).find((g) => g.unicode === 0x0041);
    assert.equal(winner?.name, "Zed");
  });
});
