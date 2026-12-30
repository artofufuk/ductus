/** Sidebearings and metrics keys. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyMetricsKeys, autoSpaceProject, decomposeGlyph, getSidebearings, glyphBounds, setAdvanceWidth, setSidebearings } from "../index.js";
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

  it("propagates width keys through empty glyphs and composites in just the chosen master", () => {
    const layer = (base?: string) => ({ advanceWidth: 400, anchors: [], contours: [], components: base ? [{ baseGlyph: base, xOffset: 7, yOffset: 0 }] : [] });
    const project = makeBaseProject({
      B: makeGlyph("B", 66, 330, [], { layers: { bold: layer() }, widthMetricsKey: "=A+15" }),
      Aacute: makeGlyph("Aacute", 193, 300, [], { layers: { bold: layer("A") } }),
      A: makeGlyph("A", 65, 300, [], { layers: { bold: layer() }, widthMetricsKey: "=510" }),
      missing: makeGlyph("missing", null, 200, [], { widthMetricsKey: "=550" }),
    });
    project.masters.push({ ...project.masters[0], id: "bold", location: { wght: 700 } });
    const old = structuredClone(project);
    const { project: next, changed, errors } = applyMetricsKeys(project, undefined, "bold");
    assert.deepEqual(errors, []);
    assert.deepEqual(changed, ["A", "B"]);
    assert.deepEqual(["A", "Aacute", "B"].map((name) => next.glyphs[name].layers!.bold.advanceWidth), [510, 510, 525]);
    assert.equal(next.glyphs.A.advanceWidth, 300);
    assert.equal(next.glyphs.missing, project.glyphs.missing);
    assert.equal(applyMetricsKeys(next, undefined, "bold").project, next);
    assert.deepEqual(project, old);
  });

  it("keeps accents on their letters when either is spaced", () => {
    const accented = (name: string, advanceWidth: number, parts: [string, number, number][]) => ({ ...makeGlyph(name, null, advanceWidth, []), anchors: [{ name: "top", x: 300, y: 900 }], components: parts.map(([baseGlyph, xOffset, yOffset]) => ({ baseGlyph, xOffset, yOffset })) });
    const project = makeBaseProject({
      // Before the letter that it is made of, as in fonts that are sorted by name
      Adouble: accented("Adouble", 600, [["Aacute", 0, 0], ["acute", 230, 180]]),
      Aacute: accented("Aacute", 600, [["A", 0, 0], ["acute", 200, 150]]),
      A: { ...makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)]), anchors: [{ name: "top", x: 300, y: 700 }] },
      acute: makeGlyph("acute", 0xb4, 200, [rectCCW(60, 600, 140, 700)]),
      period: makeGlyph("period", 0x2e, 200, [rectCCW(60, 0, 140, 80)]),
      colon: accented("colon", 200, [["period", 0, 0], ["period", 0, 400]])
    });
    /** Where the accents are, from the left side of the letter. */
    const places = (font: typeof project, name: string) => {
      const [first, ...others] = decomposeGlyph(font, name).map(({ nodes }) => Math.min(...nodes.map(({ x }) => x)));
      return others.map((x) => x - first);
    };
    const names = ["Aacute", "Adouble", "colon"];
    const before = names.map((name) => places(project, name));

    const spaced = setSidebearings(project, "A", { lsb: 80, rsb: 60 });
    assert.deepEqual(names.map((name) => places(spaced, name)), before);
    for (const name of ["A", "Aacute", "Adouble"]) assert.deepEqual(getSidebearings(spaced, name), { lsb: 80, rsb: 60, advanceWidth: 640 }, name);
    assert.deepEqual([spaced.glyphs.A.anchors[0].x, spaced.glyphs.Aacute.anchors[0].x], [330, 330]);
    assert.equal(spaced.glyphs.colon, project.glyphs.colon);

    // The accent by itself: letters with it stay as they are
    const moved = setSidebearings(project, "acute", { lsb: 10 });
    assert.deepEqual(names.map((name) => decomposeGlyph(moved, name)), names.map((name) => decomposeGlyph(project, name)));
    const all = autoSpaceProject(project).project;
    assert.deepEqual(names.map((name) => places(all, name)), before);
    const keyed = applyMetricsKeys({ ...project, glyphs: { ...project.glyphs, A: { ...project.glyphs.A, leftMetricsKey: "=100" } } }).project;
    assert.deepEqual([places(keyed, "Adouble"), getSidebearings(keyed, "Adouble").lsb], [before[1], 100]);
  });

  it("keeps combining marks at their width and preserves tabular figure groups", () => {
    const digits = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    const glyphs: Record<string, ReturnType<typeof makeGlyph>> = {
      acutecomb: { ...makeGlyph("acutecomb", 0x0301, 0, [rectCCW(-80, 600, 80, 720)]), character: "\u0301" },
      customMark: { ...makeGlyph("customMark", null, 300, [rectCCW(20, 600, 120, 720)]), anchors: [{ name: "_top", x: 70, y: 600 }] },
      H: makeGlyph("H", 0x48, 600, [rectCCW(50, 0, 550, 700)]),
    };
    digits.forEach((name, i) => {
      glyphs[name] = makeGlyph(name, 0x30 + i, 560, [rectCCW(80, 0, i === 1 ? 220 : 480, 700)]);
      glyphs[`${name}.tf`] = makeGlyph(`${name}.tf`, null, 600, [rectCCW(100, 0, i === 1 ? 240 : 500, 700)]);
    });
    const res = autoSpaceProject(makeBaseProject(glyphs));
    assert.equal(res.keptMarks, 2);
    assert.equal(res.keptTabular, true);
    assert.equal(res.project.glyphs.acutecomb.advanceWidth, 0);
    assert.equal(res.project.glyphs.customMark.advanceWidth, 300);
    const baseWidths = new Set(digits.map((name) => res.project.glyphs[name].advanceWidth));
    const tfWidths = new Set(digits.map((name) => res.project.glyphs[`${name}.tf`].advanceWidth));
    assert.equal(baseWidths.size, 1);
    assert.equal(tfWidths.size, 1);
    assert.ok([...baseWidths][0] >= 560);
    assert.ok([...tfWidths][0] >= 600);
    assert.ok(res.spaced.includes("H"));
  });

  it("allows proportional figures with differing initial widths to space individually", () => {
    const project = makeBaseProject({
      one: makeGlyph("one", 0x31, 300, [rectCCW(50, 0, 150, 700)]),
      zero: makeGlyph("zero", 0x30, 620, [rectCCW(50, 0, 550, 700)]),
    });
    const res = autoSpaceProject(project);
    assert.equal(res.keptTabular, false);
    assert.notEqual(res.project.glyphs.one.advanceWidth, res.project.glyphs.zero.advanceWidth);
  });
});
