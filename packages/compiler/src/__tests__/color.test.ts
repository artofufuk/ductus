/** Color fonts: fills become layers, and come back when the font is read. */
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import type { FontProject, GlyphContour, Gradient } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableTTF, readFont, readSfntTables } from "../index.js";
import { glyph, needsFontTools, project, rect } from "./helpers.js";

const filled = (contour: GlyphContour, fill?: string): GlyphContour => ({ ...contour, ...(fill && { fill }) });

function sample(): FontProject {
  return project([
    // In front a white bar, behind it two red parts, and a shadow in the color of the text
    glyph("A", 0x41, [filled(rect(200, 200, 400, 300), "#FFFFFF"), filled(rect(100, 0, 300, 700), "#ff0000"), filled(rect(350, 0, 500, 700), "#ff0000"), rect(120, -20, 520, 680)]),
    glyph("B", 0x42, [rect(50, 0, 500, 700)]),
    glyph("dot", 0x2d9, [filled(rect(0, 0, 100, 100), "#00ff0080")], { advanceWidth: 100 }),
    glyph("Bdot", 0x1e02, [], { components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0 }, { baseGlyph: "dot", xOffset: 200, yOffset: 800 }] }),
  ]);
}

const drawing = ({ glyphs }: FontProject, name: string) =>
  glyphs[name].contours.map(({ fill, nodes }) => [fill ?? "text", Math.min(...nodes.map(({ x }) => x)), Math.min(...nodes.map(({ y }) => y))]);

describe("color fonts", () => {
  for (const [name, compile] of [["TrueType", compileTTF], ["CFF", compileOTF]] as const) {
    it(`writes layers from back to front and reads them again (${name})`, () => {
      const { bytes, report } = compile(sample());
      assert.equal(report.validation?.ok, true);
      const { project: read, warnings } = readFont(bytes);
      assert.deepEqual(warnings, []);
      assert.deepEqual(drawing(read, "A"), [["#ffffff", 200, 200], ["#ff0000", 100, 0], ["#ff0000", 350, 0], ["text", 120, -20]]);
      assert.deepEqual(drawing(read, "Bdot"), [["#00ff0080", 200, 800], ["text", 50, 0]]);
      assert.deepEqual(drawing(read, "B"), [["text", 50, 0]]);
      assert.deepEqual(Object.keys(read.glyphs).sort(), [".notdef", "A", "B", "Bdot", "dot", "space"]);
    });
  }

  it("keeps the font as it was without colors, and when they are not wanted", () => {
    const tags = (bytes: Uint8Array) => readSfntTables(bytes).tables.map(({ tag }) => tag);
    assert.ok(tags(compileTTF(sample()).bytes).includes("COLR"));
    assert.ok(!tags(compileTTF(sample(), { includeColor: false }).bytes).includes("COLR"));
    assert.ok(!tags(compileTTF(project([glyph("A", 0x41, [rect(0, 0, 10, 10)])])).bytes).includes("CPAL"));
  });

  it("moves the layers with the masters of a variable font", () => {
    const font = sample();
    font.axes = [{ tag: "wght", name: "Weight", min: 100, default: 100, max: 900 }];
    font.masters = [100, 900].map((wght) => ({ id: `w${wght}`, name: `W${wght}`, location: { wght }, metrics: font.metrics }));
    for (const own of Object.values(font.glyphs)) {
      const contours = own.contours.map((contour) => ({ ...contour, nodes: contour.nodes.map((n) => ({ ...n, x: n.x + 40, inX: n.inX + 40, outX: n.outX + 40 })) }));
      own.layers = { w900: { advanceWidth: own.advanceWidth + 80, contours, anchors: [], components: own.components } };
    }
    const { project: read } = readFont(compileVariableTTF(font).bytes);
    const bold = read.masters.find(({ location }) => location.wght === 900)!;
    const layer = { glyphs: Object.fromEntries(Object.entries(read.glyphs).map(([name, own]) => [name, { ...own, ...own.layers?.[bold.id] }])) } as FontProject;
    assert.deepEqual(drawing(layer, "A"), [["#ffffff", 240, 200], ["#ff0000", 140, 0], ["#ff0000", 390, 0], ["text", 160, -20]]);
    assert.deepEqual(drawing(layer, "Bdot"), [["#00ff0080", 240, 800], ["text", 90, 0]]);
  });

  it("is read the same way by fontTools", needsFontTools, () => {
    const file = join(tmpdir(), `ductus-color-${process.pid}.ttf`);
    writeFileSync(file, compileTTF(sample()).bytes);
    const script = `import sys,json
from fontTools.ttLib import TTFont
f=TTFont(sys.argv[1]);p=f["CPAL"].palettes[0]
print(json.dumps([["text" if l.colorID==0xffff else "#%02x%02x%02x%02x"%(p[l.colorID].red,p[l.colorID].green,p[l.colorID].blue,p[l.colorID].alpha) for l in f["COLR"].ColorLayers[n]] for n in ("A","Bdot")]))`;
    const layers = JSON.parse(execFileSync("python3", ["-c", script, file], { encoding: "utf8" }));
    rmSync(file);
    assert.deepEqual(layers, [["text", "#ff0000ff", "#ffffffff"], ["text", "#00ff0080"]]);
  });

  /** A bar from red to blue, a leaning ellipse with its light off the center, and plain parts. */
  function gradients(): FontProject {
    const linear: Gradient = { type: "linear", stops: [{ offset: 0, color: "#ff0000" }, { offset: 0.4, color: "#00ff0080" }, { offset: 1, color: "#0000ff" }], start: [100, 0], end: [100, 700], side: [-600, 0] };
    const radial: Gradient = { type: "radial", stops: [{ offset: 0, color: "#ffffff" }, { offset: 1, color: "#202020" }], start: [300, 300], end: [500, 380], side: [260, 400], focus: [0.25, -0.5] };
    const circle: Gradient = { ...radial, start: [50, 50], end: [100, 50], side: [50, 100], focus: undefined };
    return project([
      glyph("A", 0x41, [{ ...rect(200, 200, 400, 400), fill: "#808080", gradient: radial }, { ...rect(100, 0, 500, 700), fill: "#112233", gradient: linear }, rect(90, -20, 520, 680)]),
      glyph("B", 0x42, [{ ...rect(50, 0, 500, 700), fill: "#abcdef" }, rect(20, -20, 520, 680)]),
      glyph("dot", 0x2d9, [{ ...rect(0, 0, 100, 100), fill: "#909090", gradient: circle }], { advanceWidth: 100 }),
      glyph("Bdot", 0x1e02, [], { components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0 }, { baseGlyph: "dot", xOffset: 200, yOffset: 800, xScale: 2, yScale: 1 }] }),
    ]);
  }
  const close = (a: Gradient, b: Gradient) => {
    assert.equal(a.type, b.type);
    a.stops.forEach(({ offset, color }, i) => assert.ok(Math.abs(offset - b.stops[i].offset) < 0.001 && color === b.stops[i].color, `${offset} ${color}`));
    for (const key of ["start", "end", "side"] as const) for (const axis of [0, 1]) assert.ok(Math.abs(a[key][axis] - b[key][axis]) < 0.6, `${key}: ${a[key]} and ${b[key]}`);
    (b.focus ?? [0, 0]).forEach((value, axis) => assert.ok(Math.abs((a.focus ?? [0, 0])[axis] - value) < 0.002));
  };

  for (const [name, compile] of [["TrueType", compileTTF], ["CFF", compileOTF]] as const) {
    it(`writes gradients as version 1 and reads them again (${name})`, () => {
      const source = gradients();
      const { bytes, report } = compile(source);
      assert.equal(report.validation?.ok, true);
      const { project: read, warnings } = readFont(bytes);
      assert.deepEqual(warnings, []);
      const [radial, linear, shadow] = read.glyphs.A.contours;
      close(radial.gradient!, source.glyphs.A.contours[0].gradient!);
      close(linear.gradient!, source.glyphs.A.contours[1].gradient!);
      assert.deepEqual([shadow.gradient, shadow.fill], [undefined, undefined]);
      assert.deepEqual(drawing(read, "B"), [["#abcdef", 50, 0], ["text", 20, -20]]);
      // The scale of the component makes an ellipse of the circle
      close(read.glyphs.Bdot.contours[0].gradient!, { ...source.glyphs.dot.contours[0].gradient!, start: [300, 850], end: [400, 850], side: [300, 900] });
    });
  }

  it("is read the same way by fontTools, with plain colors beside the gradients", needsFontTools, () => {
    const file = join(tmpdir(), `ductus-gradient-${process.pid}.ttf`);
    writeFileSync(file, compileTTF(gradients()).bytes);
    const script = `import sys,json
from fontTools.ttLib import TTFont
from fontTools.colorLib.unbuilder import unbuildColrV1
f=TTFont(sys.argv[1]);c=f["COLR"].table
v1=unbuildColrV1(c.LayerList,c.BaseGlyphList)
def kinds(p): return [kinds(l) for l in p["Layers"]] if p["Format"]==1 else [int(p["Format"]),p["Glyph"],int(p["Paint"]["Format"])]
print(json.dumps([c.Version,sorted(v1),kinds(v1["A"]),[r.BaseGlyph for r in c.BaseGlyphRecordArray.BaseGlyphRecord],v1["A"]["Layers"][1]["Paint"]["y1"]]))`;
    const [version, painted, kinds, plain, end] = JSON.parse(execFileSync("python3", ["-c", script, file], { encoding: "utf8" }));
    rmSync(file);
    assert.deepEqual([version, painted, plain, end], [1, ["A", "Bdot", "dot"], ["A", "B", "dot", "Bdot"].filter((name) => plain.includes(name)), 700]);
    assert.deepEqual(kinds.map(([format, , fill]: [number, string, number]) => [format, fill]), [[10, 2], [10, 4], [10, 12]]);
  });

  /** A wheel of colors, one that is turned and stretched, and a circle that multiplies what is behind it. */
  function wheels(): FontProject {
    const sweep: Gradient = { type: "sweep", stops: [{ offset: 0, color: "#ff0000" }, { offset: 0.5, color: "#00ff00" }, { offset: 1, color: "#0000ff" }], start: [300, 300], end: [550, 300], side: [300, 550] };
    const turned: Gradient = { ...sweep, end: [300, 550], side: [175, 300] };
    return project([
      glyph("A", 0x41, [{ ...rect(0, 0, 600, 600), fill: "#808080", gradient: sweep }]),
      glyph("B", 0x42, [{ ...rect(0, 0, 600, 600), fill: "#808080", gradient: turned }]),
      glyph("C", 0x43, [{ ...rect(300, 300, 600, 600), fill: "#00ffff" }, { ...rect(100, 100, 400, 400), fill: "#ffff00", blend: "multiply" }, { ...rect(50, 50, 550, 550), fill: "#ff00ff" }, { ...rect(0, 0, 600, 600), fill: "#ffffff" }]),
      glyph("D", 0x44, [{ ...rect(0, 0, 600, 600), fill: "#ffff00", blend: "screen" }]),
    ]);
  }

  for (const [name, compile] of [["TrueType", compileTTF], ["CFF", compileOTF]] as const) {
    it(`writes sweeping gradients and layers that mix, and reads them again (${name})`, () => {
      const source = wheels();
      const { bytes, report } = compile(source);
      assert.equal(report.validation?.ok, true);
      const { project: read, warnings } = readFont(bytes);
      assert.deepEqual(warnings, []);
      close(read.glyphs.A.contours[0].gradient!, source.glyphs.A.contours[0].gradient!);
      const { start, end, side, type } = read.glyphs.B.contours[0].gradient!;
      // Its axes are of any length, and keep their directions and how long they are to each other
      const [a, b] = [[end[0] - start[0], end[1] - start[1]], [side[0] - start[0], side[1] - start[1]]];
      assert.ok(type === "sweep" && Math.abs(a[0]) < 0.1 && a[1] > 0 && Math.abs(b[1]) < 0.1 && Math.abs(-b[0] / a[1] - 0.5) < 0.001);
      assert.deepEqual(read.glyphs.C.contours.map(({ fill, blend }) => [fill, blend]), [["#00ffff", undefined], ["#ffff00", "multiply"], ["#ff00ff", undefined], ["#ffffff", undefined]]);
    });
  }

  it("writes a format 1 ClipList for COLR v1 painted glyphs", () => {
    const { bytes, report } = compileTTF(gradients());
    assert.equal(report.validation?.ok, true);
    const colr = readSfntTables(bytes).tables.find(({ tag }) => tag === "COLR")!.data;
    const view = new DataView(colr.buffer, colr.byteOffset, colr.byteLength);
    assert.equal(view.getUint16(0), 1);
    const clipOffset = view.getUint32(22);
    assert.ok(clipOffset > 0 && clipOffset < colr.length);
    assert.equal(view.getUint8(clipOffset), 1);
    const numClips = view.getUint32(clipOffset + 1);
    assert.ok(numClips > 0);
    for (let i = 0; i < numClips; i++) {
      const rec = clipOffset + 5 + i * 7;
      const start = view.getUint16(rec);
      const end = view.getUint16(rec + 2);
      const boxOffset = (view.getUint8(rec + 4) << 16) | view.getUint16(rec + 5);
      assert.equal(start, end);
      assert.equal(view.getUint8(clipOffset + boxOffset), 1);
      const xMin = view.getInt16(clipOffset + boxOffset + 1);
      const yMin = view.getInt16(clipOffset + boxOffset + 3);
      const xMax = view.getInt16(clipOffset + boxOffset + 5);
      const yMax = view.getInt16(clipOffset + boxOffset + 7);
      assert.ok(xMin <= xMax && yMin <= yMax);
    }
    assert.deepEqual(readFont(bytes).warnings, []);
  });

  it("leaves the clip boxes out of a variable font, where bolder letters are larger than those of the default master", () => {
    const font = gradients();
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [
      { id: "r", name: "Regular", location: { wght: 400 }, metrics: font.metrics },
      { id: "b", name: "Bold", location: { wght: 700 }, metrics: font.metrics },
    ];
    font.activeMasterId = "r";
    for (const own of Object.values(font.glyphs)) own.layers = { b: { advanceWidth: own.advanceWidth, contours: own.contours, anchors: own.anchors, components: own.components } };
    const colr = readSfntTables(compileVariableTTF(font).bytes).tables.find(({ tag }) => tag === "COLR")!.data;
    assert.equal(new DataView(colr.buffer, colr.byteOffset, colr.byteLength).getUint32(22), 0);
  });
});
