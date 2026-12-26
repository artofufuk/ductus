/** Color fonts: fills become layers, and come back when the font is read. */
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import type { FontProject, GlyphContour } from "@ductus/shared";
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
});
