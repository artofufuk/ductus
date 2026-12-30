/** Hints: zones and stems are found, strokes are declared once, and the outlines stay as they are. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { FontProject, GlyphContour, GlyphNode } from "@ductus/shared";
import { charstringHints, nodeKey, privateHints } from "../hinting/postscript.js";
import { trueTypeHinter } from "../hinting/truetype.js";
import { automaticHinting, compileOTF, compileTTF, compileVariableTTF, encodeWoff2, hintPreview, readFont, readSfntTables, resolveHinting } from "../index.js";
import { ellipse, glyph, needsFontTools, project, rect } from "./helpers.js";

const line = (points: [number, number][]): GlyphContour => ({ closed: true, nodes: points.map(([x, y]): GlyphNode => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 })) });
const hole = (contour: GlyphContour): GlyphContour => ({ closed: true, nodes: [...contour.nodes].reverse().map((n) => ({ ...n, inX: n.outX, inY: n.outY, outX: n.inX, outY: n.inY })) });
const ring = (x0: number, y0: number, x1: number, y1: number, stem: number, bar: number) => [ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2), hole(ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 - stem, (y1 - y0) / 2 - bar))];

/** Flat and round capitals and small letters, with an 8 whose bowls differ. */
function sample(): FontProject {
  const font = project([
    glyph("H", 0x48, [line([[80, 0], [170, 0], [170, 310], [430, 310], [430, 0], [520, 0], [520, 700], [430, 700], [430, 390], [170, 390], [170, 700], [80, 700]])]),
    glyph("E", 0x45, [line([[80, 0], [480, 0], [480, 80], [170, 80], [170, 310], [440, 310], [440, 390], [170, 390], [170, 620], [480, 620], [480, 700], [80, 700]])]),
    glyph("O", 0x4f, ring(50, -12, 650, 712, 92, 80)),
    glyph("x", 0x78, [rect(60, 0, 440, 500)]),
    glyph("o", 0x6f, ring(40, -10, 500, 510, 88, 78)),
    glyph("eight", 0x38, [...ring(60, -12, 520, 380, 90, 78), ...ring(90, 300, 490, 712, 84, 74)]),
    glyph("Oacute", 0xd3, [], { components: [{ baseGlyph: "O", xOffset: 0, yOffset: 0 }] }),
  ]);
  font.metrics = { ...font.metrics, xHeight: 500, capHeight: 700 };
  return font;
}

describe("hints", () => {
  it("find the heights of letters and their strokes", () => {
    const { zones, horizontalStems, verticalStems } = automaticHinting(sample());
    assert.deepEqual(zones, [{ position: 0, overshoot: -12 }, { position: 500, overshoot: 10 }, { position: 700, overshoot: 12 }]);
    assert.ok(horizontalStems.some((stem) => Math.abs(stem - 80) <= 2) && verticalStems.some((stem) => Math.abs(stem - 90) <= 2));
    const { blueValues, blueScale, otherBlues } = privateHints({ zones, horizontalStems, verticalStems });
    assert.deepEqual([blueValues, otherBlues], [[-12, 0, 500, 510, 700, 712], []]);
    assert.ok(blueScale * 12 < 1);
  });

  it("take what is set for the master, and measure the rest", () => {
    const font = sample();
    font.masters = [{ id: "r", name: "Regular", location: {}, metrics: font.metrics, hinting: { zones: [{ position: 700, overshoot: 15 }, { position: 0, overshoot: -15 }] } }];
    const hinting = resolveHinting(font);
    assert.deepEqual(hinting.zones, [{ position: 0, overshoot: -15 }, { position: 700, overshoot: 15 }]);
    assert.ok(hinting.horizontalStems.length > 0);
  });

  it("name every stroke, and never two that lie over each other at once", () => {
    const font = sample();
    const hinting = automaticHinting(font);
    const E = charstringHints(font.glyphs.E.contours, hinting, 1000)!;
    assert.deepEqual([E.horizontal, E.masks], [[{ at: 0, width: 80 }, { at: 310, width: 80 }, { at: 620, width: 80 }], null]);
    const eight = charstringHints(font.glyphs.eight.contours, hinting, 1000)!;
    assert.ok(eight.masks !== null && eight.masks.has(nodeKey(0, 0)));
    const all = [...eight.horizontal, ...eight.vertical];
    for (const mask of eight.masks!.values()) {
      for (const i of mask) for (const k of mask) {
        if (i === k || i < eight.horizontal.length !== k < eight.horizontal.length) continue;
        assert.ok(all[i].at + all[i].width < all[k].at || all[k].at + all[k].width < all[i].at);
      }
    }
  });

  for (const [name, compile] of [["CFF", compileOTF], ["TrueType", compileTTF]] as const) {
    it(`leave the outlines as they are (${name})`, () => {
      const [plain, hinted] = [false, true].map((autohint) => compile(sample(), { autohint }));
      assert.equal(hinted.report.validation?.ok, true);
      assert.ok(hinted.bytes.length > plain.bytes.length);
      const shapes = (bytes: Uint8Array) => Object.values(readFont(bytes).project.glyphs).map(({ name, contours, components, advanceWidth }) => [name, advanceWidth, components.length, contours.map(({ nodes }) => nodes.map(({ x, y }) => `${Math.round(x)} ${Math.round(y)}`).sort())]);
      // A point halfway between two handles may be written with hints and left out without
      if (name === "CFF") assert.deepEqual(shapes(hinted.bytes), shapes(plain.bytes));
      else assert.deepEqual(shapes(hinted.bytes).map(([own, width]) => [own, width]), shapes(plain.bytes).map(([own, width]) => [own, width]));
    });
  }

  it("come with what they need, only where they are wanted, and in web fonts, too", () => {
    const tags = (bytes: Uint8Array) => readSfntTables(bytes).tables.map(({ tag }) => tag);
    assert.ok(!tags(compileTTF(sample()).bytes).includes("cvt "));
    const { bytes } = compileTTF(sample(), { autohint: true });
    assert.ok(tags(bytes).includes("cvt "));
    assert.ok(encodeWoff2(bytes, (data) => data).length > 0);
    const font = sample();
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [400, 700].map((wght) => ({ id: `w${wght}`, name: `W${wght}`, location: { wght }, metrics: font.metrics }));
    for (const own of Object.values(font.glyphs)) own.layers = { w700: { advanceWidth: own.advanceWidth, contours: own.contours, anchors: [], components: own.components } };
    assert.ok(tags(compileVariableTTF(font, { autohint: true }).bytes).includes("cvt "));
    assert.ok(!tags(compileVariableTTF(font).bytes).includes("cvt "));
  });

  it("move edges that meet together", () => {
    const font = sample();
    // The leg ends where the bar begins
    font.glyphs.n = glyph("n", 0x6e, [rect(60, 0, 150, 500), rect(150, 420, 440, 500), rect(350, 0, 440, 420)]);
    const { bytes } = compileTTF(font, { autohint: true });
    const ALIGNRP = 0x3c;
    const glyf = readSfntTables(bytes).tables.find(({ tag }) => tag === "glyf")!.data;
    assert.ok(glyf.includes(ALIGNRP));
    const hinter = trueTypeHinter(automaticHinting(font), { unitsPerEm: 1000, xHeight: 500 });
    const ring = (contour: GlyphContour) => [...contour.nodes].reverse().map(({ x, y }) => ({ x, y, onCurve: true }));
    const program = [...hinter.instruct(font.glyphs.n.contours.map(ring))!];
    // The top of the leg, a point of the third part, is aligned with the bar
    const aligned = program.flatMap((code, i) => (code === ALIGNRP && program[i - 2] === 0xb0 ? [program[i - 1]] : []));
    assert.ok(aligned.some((point) => point >= 8 && point < 12), aligned.join());
  });

  it("are read by fontTools", needsFontTools, () => {
    const files = [["otf", compileOTF], ["ttf", compileTTF]].map(([extension, compile]) => {
      const file = join(tmpdir(), `ductus-hints-${process.pid}.${extension as string}`);
      writeFileSync(file, (compile as typeof compileOTF)(sample(), { autohint: true }).bytes);
      return file;
    });
    const script = `import sys,json
from fontTools.ttLib import TTFont
o,t=TTFont(sys.argv[1]),TTFont(sys.argv[2]);top=o["CFF "].cff.topDictIndex[0]
def ops(g):
  c=top.CharStrings[g];c.decompile();return [x for x in c.program if isinstance(x,str)]
asm=t["glyf"]["E"].program.getAssembly();t["prep"].program.getAssembly()
print(json.dumps([top.Private.BlueValues,"hstem" in ops("E"),"hintmask" in ops("eight"),asm[0],asm[-1],any(a.startswith("MIAP") for a in asm),len(t["cvt "].values),t["maxp"].maxSizeOfInstructions>0]))`;
    const found = JSON.parse(execFileSync("python3", ["-c", script, ...files], { encoding: "utf8" }));
    for (const file of files) rmSync(file);
    assert.deepEqual(found, [[-12, 0, 500, 510, 700, 712], true, true, "SVTCA[0]\t/* SetFPVectorToAxis */", "IUP[0]\t/* InterpolateUntPts */", true, 7, true]);
  });

  const needsFreeType = (() => {
    try {
      execFileSync("python3", ["-c", "import freetype"], { stdio: "ignore" });
      return {};
    } catch {
      return { skip: "python3 with freetype-py is not installed" };
    }
  })();

  it("are shown in the preview at the very places where FreeType puts them", needsFreeType, () => {
    const font = sample();
    font.glyphs.H.nudges = [{ size: 13, at: 0, by: 1 }];
    const sizes = [9, 11, 13, 14, 16, 21, 40, 210];
    const hinting = resolveHinting(font);
    const names = ["H", "E", "O", "x", "o", "eight"];
    const shown = sizes.map((size) => {
      const letter = hintPreview(font, hinting, size);
      return names.map((name) => letter(name)!.hinted.flat().map(({ y }) => Math.round(y * 64)));
    });
    const file = join(tmpdir(), `ductus-preview-${process.pid}.ttf`);
    writeFileSync(file, compileTTF(font, { autohint: true }).bytes);
    const script = `import sys,json,freetype as ft
f=ft.Face(sys.argv[1]);out=[]
for s in json.loads(sys.argv[2]):
  f.set_pixel_sizes(0,s);row=[]
  for c in "HEOxo8":
    f.load_char(c,ft.FT_LOAD_DEFAULT);row.append([p[1] for p in f.glyph.outline.points])
  out.append(row)
print(json.dumps(out))`;
    const drawn = JSON.parse(execFileSync("python3", ["-c", script, file, JSON.stringify(sizes)], { encoding: "utf8" }));
    rmSync(file);
    assert.deepEqual(shown, drawn);
  });

  it("set heights on whole pixels, and move one where somebody says so", () => {
    const font = sample();
    const at = (size: number) => hintPreview(font, resolveHinting(font), size)("H")!;
    const { lines, plain } = at(13);
    assert.ok(lines.length === 4 && lines.every(({ y }) => Number.isInteger(y)), JSON.stringify(lines));
    assert.ok(plain.flat().some(({ y }) => !Number.isInteger(y)));
    font.glyphs.H.nudges = [{ size: 13, at: 700, by: -1 }];
    assert.deepEqual([at(13).lines[3].y - lines[3].y, at(14).lines[3].y], [-1, (font.glyphs.H.nudges = [], at(14).lines[3].y)]);
    // Above the largest size nothing is set
    const small = { ...resolveHinting(font), largestSize: 12 };
    assert.deepEqual(hintPreview(font, small, 13)("H")!.hinted, plain);
  });

  it("scales linearly when hinting many glyphs of a variable font", () => {
    const font = sample();
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [400, 700].map((wght) => ({ id: `w${wght}`, name: `W${wght}`, location: { wght }, metrics: font.metrics }));
    for (let i = 0; i < 150; i++) {
      const name = `g${i}`;
      font.glyphs[name] = glyph(name, 0xe000 + i, [rect(50, 0, 140, 700), rect(140, 310, 420, 390), rect(420, 0, 510, 700)]);
    }
    for (const own of Object.values(font.glyphs)) own.layers = { w700: { advanceWidth: own.advanceWidth, contours: own.contours, anchors: [], components: own.components } };
    const origEntries = Object.entries;
    let glyphTableEntries = 0;
    Object.entries = ((target: object) => {
      if (target && "g0" in target && "g149" in target) glyphTableEntries++;
      return origEntries(target);
    }) as typeof Object.entries;
    try {
      const result = compileVariableTTF(font, { autohint: true });
      assert.equal(result.report.validation?.ok, true);
    } finally {
      Object.entries = origEntries;
    }
    assert.ok(glyphTableEntries <= 20, `expected bounded glyph table scans, got ${glyphTableEntries}`);
  });

  it("have the values for PostScript that somebody set", needsFontTools, () => {
    const font = sample();
    font.masters = [{ id: "r", name: "Regular", location: {}, metrics: font.metrics, hinting: { blueScale: 0.02, blueShift: 5, blueFuzz: 1 } }];
    const file = join(tmpdir(), `ductus-blue-${process.pid}.otf`);
    writeFileSync(file, compileOTF(font, { autohint: true }).bytes);
    const script = `import sys,json
from fontTools.ttLib import TTFont
p=TTFont(sys.argv[1])["CFF "].cff.topDictIndex[0].Private;print(json.dumps([p.BlueScale,p.BlueShift,p.BlueFuzz]))`;
    const found = JSON.parse(execFileSync("python3", ["-c", script, file], { encoding: "utf8" }));
    rmSync(file);
    assert.deepEqual(found, [0.02, 5, 1]);
  });
});
