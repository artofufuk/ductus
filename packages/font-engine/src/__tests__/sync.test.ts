/** What a sync with Illustrator takes from the artboards, and what it leaves alone. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeArtboards, withoutDrawings, type DrawnArtboard } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

/** An artboard with a rectangle of `width` units on it, 10 units to the point. */
function artboard(glyphName: string, width = 300, advanceWidthPt = 50): DrawnArtboard {
  const corners = [[0, 0], [width / 10, 0], [width / 10, 70], [0, 70]] as [number, number][];
  const pathPoints = corners.map((point) => ({ anchor: point, leftDirection: point, rightDirection: point, pointType: "corner" as const }));
  return { glyphName, advanceWidthPt, drawing: { origin: [0, 0], unitsPerPoint: 10, yDown: false, paths: [{ closed: true, pathPoints }] } };
}

describe("sync with artboards", () => {
  it("takes the outline and the advance width from the artboard", () => {
    const { project, drawnCount, changed } = mergeArtboards(makeBaseProject({}), [artboard("H")]);
    assert.deepEqual([drawnCount, changed], [1, true]);
    const { unicode, character, advanceWidth, contours } = project.glyphs.H;
    assert.deepEqual([unicode, character, advanceWidth], [0x48, "H", 500]);
    assert.deepEqual(contours[0].nodes.map(({ x, y }) => [x, y]).sort(), [[0, 0], [0, 700], [300, 0], [300, 700]]);
  });

  it("keeps metrics keys, code points, anchors and the layers of other masters", () => {
    const kept = {
      leftMetricsKey: "=H",
      widthMetricsKey: "=O*0.95",
      unicodes: [0x41, 0x391],
      note: "wide",
      anchors: [{ name: "top", x: 150, y: 700 }],
      layers: { bold: { advanceWidth: 640, contours: [rectCCW(0, 0, 400, 700)], anchors: [] } },
    };
    const before = makeBaseProject({ A: makeGlyph("A", 0x41, 600, [], kept) });
    const { A } = mergeArtboards(before, [artboard("A")]).project.glyphs;
    assert.equal(A.advanceWidth, 500);
    for (const [key, value] of Object.entries(kept)) assert.deepEqual(A[key as keyof typeof A], value, key);
  });

  it("removes glyphs whose artboard is gone, but not composites that never had one", () => {
    const drawn = mergeArtboards(makeBaseProject({}), [artboard("A"), artboard("H")]).project;
    const Aacute = makeGlyph("Aacute", 0xc1, 600, [], { components: [{ baseGlyph: "A", xOffset: 0, yOffset: 0 }] });
    const { project } = mergeArtboards({ ...drawn, glyphs: { ...drawn.glyphs, Aacute } }, [artboard("A")]);
    assert.equal(project.glyphs.H, undefined);
    assert.equal(project.glyphs.Aacute, Aacute);
  });

  it("gives back the same objects when the artboards are as before", () => {
    const first = mergeArtboards(makeBaseProject({}), [artboard("A"), artboard("H")]).project;
    const again = mergeArtboards(first, [artboard("A"), artboard("H")]);
    assert.equal(again.changed, false);
    assert.equal(again.project, first);
    const edited = mergeArtboards(first, [artboard("A"), artboard("H", 310)]);
    assert.equal(edited.changed, true);
    assert.equal(edited.project.glyphs.A, first.glyphs.A);
    assert.notEqual(edited.project.glyphs.H, first.glyphs.H);
  });

  it("puts back what the artboard shows when the panel's outline differs", () => {
    const first = mergeArtboards(makeBaseProject({}), [artboard("H")]).project;
    const H = { ...first.glyphs.H, contours: [rectCCW(0, 0, 10, 10)] };
    const { project, changed } = mergeArtboards({ ...first, glyphs: { ...first.glyphs, H } }, [artboard("H")]);
    assert.equal(changed, true);
    assert.deepEqual(project.glyphs.H.contours, first.glyphs.H.contours);
  });

  it("keeps glyphs whose artboard is said to be unchanged", () => {
    const first = mergeArtboards(makeBaseProject({}), [artboard("A"), artboard("H")]).project;
    const { project, drawnCount, changed } = mergeArtboards(first, [{ glyphName: "A", unchanged: true }, artboard("H", 320)]);
    assert.deepEqual([drawnCount, changed], [2, true]);
    assert.equal(project.glyphs.A, first.glyphs.A);
    assert.equal(mergeArtboards(first, ["A", "H"].map((glyphName) => ({ glyphName, unchanged: true as const }))).project, first);
  });

  it("is whole again after saving without the drawings", () => {
    const drawn = mergeArtboards(makeBaseProject({}), [artboard("A"), artboard("H")]).project;
    const A = { ...drawn.glyphs.A, leftMetricsKey: "=H" };
    const project = { ...drawn, glyphs: { ...drawn.glyphs, A }, kerning: [{ left: "A", right: "H", value: -20 }] };
    const saved = JSON.stringify(withoutDrawings(project));
    assert.ok(saved.length < JSON.stringify(project).length / 2);
    assert.deepEqual(mergeArtboards(JSON.parse(saved), [artboard("A"), artboard("H")]).project, project);
  });

  it("keeps approved status when reading drawn glyphs back", () => {
    const first = mergeArtboards(makeBaseProject({}), [artboard("A")]).project;
    const approved = { ...first, glyphs: { ...first.glyphs, A: { ...first.glyphs.A, status: "approved" as const } } };
    const again = mergeArtboards(approved, [artboard("A")]);
    assert.equal(again.project.glyphs.A.status, "approved");
  });
});
