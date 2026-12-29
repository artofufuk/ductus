/** The remembering versions of auditProject and decomposeGlyph agree with the plain ones. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject, GlyphData } from "@ductus/shared";
import { auditProject, createOutlineResolver, createProjectAuditor, decomposeGlyph, glyphMapByCodepoint, glyphNameForChar } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW, rectCW } from "./helpers.js";

const component = (baseGlyph: string, xOffset = 0) => ({ baseGlyph, xOffset, yOffset: 0 });
const withGlyph = (project: FontProject, glyph: GlyphData): FontProject => ({ ...project, glyphs: { ...project.glyphs, [glyph.name]: glyph } });

const start = makeBaseProject({
  A: makeGlyph("A", 0x41, 600, [rectCW(0, 0, 100, 700)]),
  acute: makeGlyph("acute", 0xb4, 200, [rectCCW(0, 720, 60, 800)]),
  Aacute: makeGlyph("Aacute", 0xc1, 600, [], { components: [component("A"), component("acute", 20)] }),
  nested: makeGlyph("nested", null, 600, [], { components: [component("Aacute", 5), component("nowhere")] }),
  loop: makeGlyph("loop", null, 600, [rectCCW(0, 0, 5, 5)], { components: [component("loop")] }),
});
const { acute: _, ...withoutAcute } = start.glyphs;
const steps: FontProject[] = [
  start,
  start,
  withGlyph(start, makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 120, 700)])),
  withGlyph(start, makeGlyph("nowhere", null, 100, [rectCCW(0, 0, 9, 9)])),
  { ...start, glyphs: withoutAcute },
  start,
];

describe("remembered results", () => {
  it("audits as auditProject does after every edit", () => {
    const audit = createProjectAuditor();
    const withDupes = withGlyph(start, makeGlyph("Zed", 0x41, 600, [rectCCW(0, 0, 80, 700)]));
    const withDupesEdited = withGlyph(withDupes, makeGlyph("Zed", 0x41, 600, [rectCCW(0, 0, 90, 700)]));
    for (const project of [...steps, withDupes, withDupesEdited]) assert.deepEqual(audit(project), auditProject(project));
    assert.equal(audit(start), audit(start));
  });

  it("resolves outlines as decomposeGlyph does, also when only a base changed", () => {
    const resolve = createOutlineResolver();
    for (const project of steps) {
      for (const name of [...Object.keys(project.glyphs), "missing"]) assert.deepEqual(resolve(project, name), decomposeGlyph(project, name), name);
    }
  });

  it("gives the same array for glyphs that an edit did not touch", () => {
    const resolve = createOutlineResolver();
    const before = resolve(start, "Aacute");
    assert.equal(resolve(withGlyph(start, makeGlyph("H", 0x48, 1, [])), "Aacute"), before);
    assert.notEqual(resolve(steps[2], "Aacute"), before);
  });

  it("does not mix up masters", () => {
    const layers = { bold: { advanceWidth: 700, contours: [rectCCW(0, 0, 300, 700)], anchors: [] } };
    const project = withGlyph(start, makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 100, 700)], { layers }));
    const resolve = createOutlineResolver();
    for (const master of [undefined, "bold", undefined, "none"]) assert.deepEqual(resolve(project, "A", master), decomposeGlyph(project, "A", master));
  });

  it("maps characters by cmap order including unicodes and caches per glyphs object", () => {
    const project = makeBaseProject({
      "Zhe-cy": makeGlyph("Zhe-cy", 0x0416, 600, [rectCCW(0, 0, 100, 700)], { unicodes: [0x0436] }),
      uni0416: makeGlyph("uni0416", 0x0416, 500, []),
      hidden: makeGlyph("hidden", 0x0417, 500, [], { export: false }),
      shown: makeGlyph("shown", 0x0417, 500, []),
    });
    const map = glyphMapByCodepoint(project);
    assert.equal(glyphMapByCodepoint(project), map);
    assert.equal(glyphNameForChar(project, "Ж"), "Zhe-cy");
    assert.equal(glyphNameForChar(project, "ж"), "Zhe-cy");
    assert.equal(glyphNameForChar(project, "З"), "shown");
    assert.notEqual(glyphMapByCodepoint({ ...project, glyphs: { ...project.glyphs } }), map);
  });
});
