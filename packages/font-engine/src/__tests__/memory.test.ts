/** What a large font may take in memory, and that nothing brings all of its points back. */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { compileTTF } from "@ductus/compiler";
import type { FontProject, GlyphContour, GlyphData } from "@ductus/shared";
import { hasSameOutline, isPacked, packed, withOutline } from "../packed-glyph.js";
import { createOutlineResolver, createProjectAuditor, hasOutline, isColorFont, mergeArtboards, openBinaryFont, outlineOf, packProject, roundContours, transformGlyphs, unpackProject, withoutDrawings } from "../index.js";
import { openFontInSteps } from "../import/open.js";
import { drawnCharacters } from "../languages/index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

const GLYPHS = 2400;
/** The compiler adds a space. */
const IN_FONT = GLYPHS + 1;

function largeFont(): FontProject {
  const glyphs = Array.from({ length: GLYPHS }, (_, i) =>
    makeGlyph(i === 0 ? ".notdef" : `g${i}`, i === 0 ? null : 0x4e00 + i, 1000, Array.from({ length: 10 }, (_, k) => rectCCW(k * 90, i % 300, k * 90 + 40, 700)))
  );
  return makeBaseProject(Object.fromEntries(glyphs.map((glyph) => [glyph.name, glyph])));
}

const collect = (() => {
  setFlagsFromString("--expose-gc");
  return runInNewContext("gc") as () => void;
})();

/** The bytes that stay in memory for what `make` returns. */
function bytesOf<T>(make: () => T): { made: T; bytes: number } {
  collect();
  const start = process.memoryUsage().heapUsed;
  const made = make();
  collect();
  return { made, bytes: process.memoryUsage().heapUsed - start };
}

/** Whether the points were never asked for: they would be kept, and be the same array each time. */
const isUntouched = (glyph: GlyphData) => !hasOutline(glyph) || (isPacked(glyph) && outlineOf(glyph) !== outlineOf(glyph));

describe("a font with thousands of glyphs", () => {
  let bytes: Uint8Array;
  let project: FontProject;
  before(() => {
    bytes = compileTTF(largeFont()).bytes;
    project = openBinaryFont(bytes).project;
  });

  it("is opened with outlines that take a quarter of what their points would", () => {
    const { made, bytes: size } = bytesOf(() => openBinaryFont(bytes).project);
    const { made: points, bytes: asPoints } = bytesOf(() => Object.values(made.glyphs).map(outlineOf));
    const count = points.flat().reduce((sum, { nodes }) => sum + nodes.length, 0);
    assert.equal(count, GLYPHS * 40);
    assert.ok(size < GLYPHS * 1000, `${Math.round(size / GLYPHS)} bytes for a glyph`);
    assert.ok(asPoints > size * 4, `${size} bytes, and ${asPoints} as points`);
  });

  it("stays so when it is checked, saved, read back and brought together with the artboards", () => {
    const audit = createProjectAuditor();
    while (!audit.advance(project, () => true));
    assert.equal(drawnCharacters(project).size, GLYPHS - 1);
    const { project: merged } = mergeArtboards(project, []);
    assert.equal(Object.keys(merged.glyphs).length, IN_FONT);
    withoutDrawings(project);
    assert.equal(isColorFont(project), false);
    const back = unpackProject([...packProject(project)])!;
    for (const font of [project, merged, back]) assert.ok(Object.values(font.glyphs).every(isUntouched));
    for (const name of ["g1", "g2399"]) assert.deepEqual(back.glyphs[name], largeFontGlyph(name));
  });

  it("keeps the outlines that were shown last, and lets those before go", () => {
    const resolve = createOutlineResolver();
    const names = Object.keys(project.glyphs).filter((name) => hasOutline(project.glyphs[name]));
    const { bytes: size } = bytesOf(() => {
      for (let i = 0; i < 3; i++) for (const name of names) resolve(project, name);
      return resolve;
    });
    assert.ok(Object.values(project.glyphs).every(isUntouched));
    assert.equal(resolve(project, names[2000]), resolve(project, names[2000]));
    // Two times 1,500 outlines of forty points at the most, and not one for every time that it was asked
    assert.ok(size < 3000 * 6000, `${size} bytes`);
  });

  it("is read in steps that say how far it is", () => {
    const steps = openFontInSteps("/large.ttf", { readBytes: () => bytes, readText: () => "", exists: () => true, list: () => [] } as never);
    const told: number[] = [];
    for (let step = steps.next(); ; step = steps.next()) {
      if (step.done) {
        assert.equal(Object.keys(step.value.project.glyphs).length, IN_FONT);
        break;
      }
      told.push(step.value);
    }
    assert.ok(told.length > 10 && told.every((done, i) => done < 1 && (i === 0 || done > told[i - 1])));
  });

  const largeFontGlyph = (name: string) => withOutline(project.glyphs[name], outlineOf(project.glyphs[name]));
});

describe("a glyph whose outline is a text", () => {
  const contours = [rectCCW(0, 0, 100, 700)];
  const glyph = makeGlyph("I", 73, 200, contours);

  it("is used like any other", () => {
    const own = packed(glyph);
    assert.ok(isPacked(own) && !isPacked(glyph) && hasOutline(own));
    assert.deepEqual(own, glyph);
    assert.deepEqual(JSON.parse(JSON.stringify(own)), glyph);
    assert.equal(own.contours, own.contours);
    assert.deepEqual({ ...own, advanceWidth: 1 }, { ...glyph, advanceWidth: 1 });
    assert.deepEqual(structuredClone({ ...own }), glyph);
    own.contours = [];
    assert.ok(!hasOutline(own) && !isPacked(own));
  });

  it("stays as it is with colors, parts of units or nothing drawn", () => {
    const colored: GlyphContour[] = [{ ...contours[0], fill: "#ff0000" } as GlyphContour];
    const half = contours.map((contour) => ({ ...contour, nodes: contour.nodes.map((node) => ({ ...node, x: node.x + 0.25 })) }));
    for (const own of [colored, half, []]) assert.equal(isPacked(packed({ ...glyph, contours: own })), false);
  });

  it("stays a text when many letters are changed together", () => {
    const drawn = (name: string) => makeGlyph(name, null, 500, [rectCCW(50, 0, 450, 500)]);
    const font = makeBaseProject({ n: packed(drawn("n")), o: drawn("o") });
    const next = transformGlyphs(font, ["n", "o"], { matrix: [2, 0, 0, 1, 0, 0] });
    assert.deepEqual([isPacked(next.glyphs.n), isPacked(next.glyphs.o)], [true, false]);
    assert.deepEqual(next.glyphs.n.contours, next.glyphs.o.contours);
    assert.deepEqual([next.glyphs.n.contours[0].nodes[1].x, next.glyphs.n.advanceWidth], [900, 2 * font.glyphs.n.advanceWidth]);
    // The points of those that it was made from were not left in memory either
    assert.ok(Object.getOwnPropertySymbols(font.glyphs.n).every((key) => !Array.isArray((font.glyphs.n as unknown as Record<symbol, unknown>)[key])));
  });

  it("is compared and copied without its points", () => {
    const [one, other] = [packed(glyph), packed({ ...glyph })];
    const never = () => assert.fail("The points were compared");
    assert.ok(hasSameOutline(one, other, never));
    assert.ok(!hasSameOutline(one, packed({ ...glyph, contours: [rectCCW(0, 0, 90, 700)] }), never));
    assert.deepEqual(withOutline(one, []), { ...glyph, contours: [] });
    assert.notEqual(outlineOf(one), outlineOf(one));
  });
});

describe("the points of an outline", () => {
  it("take the room of whole numbers, also where they came from fractions", () => {
    const { made, bytes } = bytesOf(() => roundContours(Array.from({ length: 3000 }, (_, i) => rectCCW(i + 0.25, 0.5, 80.75, 700))));
    const count = made.length * 4;
    // Eight fields of eight bytes in Node, and four in Illustrator. A fraction among them would double that
    assert.ok(bytes / count < 130, `${Math.round(bytes / count)} bytes`);
  });
});
