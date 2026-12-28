/** Fonts as text come back as they were. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { auditProject, createProjectAuditor, GLYPHS_PER_PART, packContours, packGlyphs, packProject, unpackContours, unpackGlyphs, unpackProject } from "../index.js";
import { lineNode, makeBaseProject, makeGlyph, randomNumbers, rectCCW, rectCW } from "./helpers.js";

describe("fonts as text", () => {
  const random = randomNumbers(7);
  const unit = () => Math.round((random() - 0.5) * 3000);
  const node = (): GlyphNode => {
    const [x, y] = [unit(), unit()];
    const [hasIn, hasOut] = [random() > 0.5, random() > 0.5];
    return {
      x,
      y,
      inX: hasIn ? unit() : x,
      inY: hasIn ? unit() : y,
      outX: hasOut ? unit() : x,
      outY: hasOut ? unit() : y,
      degree: (1 + Math.floor(random() * 3)) as GlyphNode["degree"],
      ...(random() > 0.6 && { smooth: random() > 0.5 })
    };
  };

  it("keeps every kind of point", () => {
    const contours: GlyphContour[] = Array.from({ length: 40 }, (_, i) => ({ closed: i % 3 > 0, nodes: Array.from({ length: i }, node) }));
    const text = packContours(contours);
    assert.ok(text !== null);
    assert.deepEqual(unpackContours(text), contours);
    assert.ok(text.length * 4 < JSON.stringify(contours).length);
  });

  it("keeps the curves of a TrueType font, whose handles are at thirds of a unit", () => {
    const half = () => Math.round((random() - 0.5) * 6000) / 2;
    const curve = (): GlyphNode => {
      const [x, y] = [half(), half()];
      const towards = (from: number, control: number) => from + (2 / 3) * (control - from);
      return { x, y, inX: towards(x, unit()), inY: towards(y, unit()), outX: towards(x, unit()), outY: towards(y, unit()), degree: 3, ...(random() > 0.5 && { smooth: true }) };
    };
    const contours: GlyphContour[] = [{ closed: true, nodes: [{ ...lineNode(-0.5, 0.5), smooth: false }, ...Array.from({ length: 3000 }, curve)] }];
    const text = packContours(contours);
    assert.ok(text !== null);
    assert.deepEqual(unpackContours(text), contours);
    assert.ok(text.length * 3 < JSON.stringify(contours).length);
  });

  it("leaves outlines as they are that have more to them", () => {
    const [plain] = [rectCCW(0, 0, 10, 10)];
    for (const own of [{ ...plain, fill: "#ff0000" }, { ...plain, nodes: [{ ...lineNode(0.25, 0) }, lineNode(1, 1)] }] as GlyphContour[]) {
      assert.equal(packContours([own]), null);
      const glyph = makeGlyph("a", 97, 500, [own]);
      assert.deepEqual(unpackGlyphs(packGlyphs([glyph])), [glyph]);
    }
    assert.throws(() => unpackContours("(A 1"), /damaged/);
  });

  it("keeps a project, with masters and in the order of its glyphs", () => {
    const names = Array.from({ length: GLYPHS_PER_PART * 2 + 5 }, (_, i) => `g${(i * 7919) % 10007}`);
    const project = makeBaseProject(
      Object.fromEntries(names.map((name, i) => [name, makeGlyph(name, 0xe000 + i, i, [rectCCW(0, 0, i + 1, 10)], { layers: { bold: { advanceWidth: i, contours: [rectCW(0, 0, 9, i + 1)], anchors: [] } } })]))
    );
    const parts = [...packProject(project)];
    assert.equal(parts.length, 4);
    const back = unpackProject(parts);
    assert.deepEqual(back, project);
    assert.deepEqual(Object.keys(back!.glyphs), names);
    assert.equal(unpackProject(["{}"]), null);
  });
});

describe("an audit in parts", () => {
  it("finds the same as one in a single go, also after an edit", () => {
    const glyphs = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`g${i}`, makeGlyph(`g${i}`, 0xe000 + i, i % 9 === 0 ? -1 : 400, [i % 4 === 0 ? rectCW(0, 0, 50, 50) : rectCCW(0, 0, 50, 50)])]));
    const project = makeBaseProject(glyphs);
    const auditor = createProjectAuditor();
    const inParts = (own: typeof project) => {
      for (let steps = 1; ; steps++) {
        let looks = 0;
        if (auditor.advance(own, () => looks++ < 5)) return { found: auditor(own), steps };
        assert.ok(steps < 1000);
      }
    };
    const first = inParts(project);
    assert.ok(first.steps > 5);
    assert.deepEqual(first.found, auditProject(project));
    const edited = { ...project, glyphs: { ...glyphs, g1: makeGlyph("g1", 0xe001, -5, [rectCW(0, 0, 50, 50)]) } };
    const second = inParts(edited);
    assert.deepEqual(second.found, auditProject(edited));
  });
});
