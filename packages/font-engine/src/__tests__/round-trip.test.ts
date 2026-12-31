/** A project through its UFO sources and into every format. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import type { FontProject } from "@ductus/shared";
import { parseDesignspace, parseUfo, serializeUfoSources } from "../index.js";
import { compileAllFormats, readDesignspace, readUfoDirectory, writeUfoSources } from "../node/index.js";
import { makeGlyph, needsUfoLib, needsWoff2Reader, rectCCW } from "./helpers.js";

const execFileAsync = promisify(execFile);

describe("UFO v3 + Designspace 5.0 round-trip & compileAllFormats", () => {
  it("round-trips multi-master UFO/Designspace and builds valid TTF, OTF, WOFF2, and Variable TTF", needsUfoLib.skip ? needsUfoLib : needsWoff2Reader, async () => {
    const mReg = {
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      baseline: 0,
      italicAngle: 0,
      lineGap: 0
    };
    const mBold = { ...mReg, ascender: 820 };

    const project: FontProject = {
      schemaVersion: "1.0",
      id: "ductus-vf",
      familyName: "DuctusVF",
      styleName: "Regular",
      postscriptName: "DuctusVF-Regular",
      versionMajor: 1,
      versionMinor: 2,
      metrics: mReg,
      axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }],
      masters: [
        { id: "regular", name: "Regular", location: { wght: 400 }, metrics: mReg },
        { id: "bold", name: "Bold", location: { wght: 700 }, metrics: mBold }
      ],
      activeMasterId: "regular",
      instances: [
        { name: "Regular", location: { wght: 400 } },
        { name: "Medium", location: { wght: 550 } },
        { name: "Bold", location: { wght: 700 } }
      ],
      glyphs: {
        ".notdef": makeGlyph(".notdef", null, 500, [rectCCW(50, 0, 450, 700)], {
          layers: {
            bold: {
              advanceWidth: 540,
              contours: [rectCCW(40, 0, 500, 700)],
              anchors: []
            }
          }
        }),
        space: makeGlyph("space", 0x20, 260, [], {
          layers: { bold: { advanceWidth: 280, contours: [], anchors: [] } }
        }),
        A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)], {
          anchors: [{ name: "top", x: 300, y: 720 }],
          leftMetricsKey: "=50",
          layers: {
            bold: {
              advanceWidth: 660,
              contours: [rectCCW(40, 0, 620, 700)],
              anchors: [{ name: "top", x: 330, y: 720 }]
            }
          }
        }),
        V: makeGlyph("V", 0x56, 600, [rectCCW(50, 0, 550, 700)], {
          layers: {
            bold: {
              advanceWidth: 660,
              contours: [rectCCW(40, 0, 620, 700)],
              anchors: []
            }
          }
        }),
        O: makeGlyph(
          "O",
          0x4f,
          680,
          [
            {
              closed: true,
              nodes: [
                { x: 40, y: 350, inX: 40, inY: 160, outX: 40, outY: 540, degree: 3, smooth: true },
                { x: 340, y: 700, inX: 170, inY: 700, outX: 510, outY: 700, degree: 3, smooth: true },
                { x: 640, y: 350, inX: 640, inY: 540, outX: 640, outY: 160, degree: 3, smooth: true },
                { x: 340, y: 0, inX: 510, inY: 0, outX: 170, outY: 0, degree: 3, smooth: true }
              ]
            }
          ],
          {
            layers: {
              bold: {
                advanceWidth: 740,
                contours: [
                  {
                    closed: true,
                    nodes: [
                      { x: 30, y: 350, inX: 30, inY: 160, outX: 30, outY: 540, degree: 3, smooth: true },
                      { x: 370, y: 700, inX: 180, inY: 700, outX: 560, outY: 700, degree: 3, smooth: true },
                      { x: 710, y: 350, inX: 710, inY: 540, outX: 710, outY: 160, degree: 3, smooth: true },
                      { x: 370, y: 0, inX: 560, inY: 0, outX: 180, outY: 0, degree: 3, smooth: true }
                    ]
                  }
                ],
                anchors: []
              }
            }
          }
        )
      },
      kerning: [{ left: "A", right: "V", value: -50 }],
      kerningClasses: {
        left: { "@MMK_L_A": ["A"] },
        right: { "@MMK_R_V": ["V"] }
      },
      features: []
    };

    // 1. Pure in-memory UFO/Designspace round-trip
    const memMap = serializeUfoSources(project);
    const dsXml = memMap.get("DuctusVF.designspace");
    assert.ok(dsXml, "designspace XML should be present");

    const regFiles = new Map<string, string>();
    const boldFiles = new Map<string, string>();
    for (const [k, v] of memMap.entries()) {
      if (k.startsWith("DuctusVF-Regular.ufo/")) regFiles.set(k.slice("DuctusVF-Regular.ufo/".length), v);
      if (k.startsWith("DuctusVF-Bold.ufo/")) boldFiles.set(k.slice("DuctusVF-Bold.ufo/".length), v);
    }

    const singleParsed = parseUfo(regFiles);
    assert.equal(singleParsed.familyName, "DuctusVF");
    assert.equal(singleParsed.glyphs["A"].leftMetricsKey, "=50");
    assert.equal(singleParsed.glyphs["O"].contours[0].nodes[0].degree, 3);

    const dsParsed = parseDesignspace(
      dsXml,
      new Map([
        ["DuctusVF-Regular.ufo", regFiles],
        ["DuctusVF-Bold.ufo", boldFiles]
      ])
    ).project;
    assert.equal(dsParsed.masters.length, 2);
    assert.equal(dsParsed.axes.length, 1);
    assert.equal(dsParsed.glyphs["A"].layers?.["bold"]?.advanceWidth, 660);

    // 2. Disk round-trip + fontTools validation + multi-format compilation
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-engine-test-"));
    try {
      const { designspacePath, ufoDirs } = await writeUfoSources(project, tmpDir);
      const diskUfo = await readUfoDirectory(ufoDirs[0]);
      assert.equal(diskUfo.familyName, "DuctusVF");
      const diskDs = await readDesignspace(designspacePath);
      assert.equal(diskDs.masters.length, 2);

      // Verify UFO & Designspace with fontTools.ufoLib and designspaceLib
      const pyVerifyUfo = `
import sys
from fontTools.ufoLib import UFOReader
from fontTools.designspaceLib import DesignSpaceDocument
ds = DesignSpaceDocument.fromfile(sys.argv[1])
assert len(ds.axes) == 1 and ds.axes[0].tag == "wght"
assert len(ds.sources) == 2
reader = UFOReader(sys.argv[2], validate=True)
gs = reader.getGlyphSet()
assert "A" in gs and "O" in gs
print("UFO_DS_OK")
`;
      const { stdout: ufoOut } = await execFileAsync("python3", [
        "-c",
        pyVerifyUfo,
        designspacePath,
        ufoDirs[0]
      ]);
      assert.ok(ufoOut.includes("UFO_DS_OK"));

      // Compile all 5 formats
      const outDir = path.join(tmpDir, "out");
      const results = await compileAllFormats(project, outDir, [
        "ufo",
        "ttf",
        "otf",
        "woff2",
        "variable-ttf",
        "variable-woff2"
      ]);

      for (const r of results) {
        assert.equal(r.ok, true, `format ${r.format} failed: ${r.error ?? ""}`);
      }
      // Every format comes from the built-in compiler, without Python.
      for (const fmt of ["ttf", "otf", "woff2", "variable-ttf", "variable-woff2"]) {
        const r = results.find((x) => x.format === fmt);
        assert.equal(r?.compiler, "ductus", `${fmt} should use the built-in compiler`);
        assert.deepEqual(r?.warnings ?? [], [], `${fmt} warnings`);
      }

      const byFmt = Object.fromEntries(results.map((r) => [r.format, r.outputPath]));

      // Verify all binary fonts with Python TTFont
      const pyVerifyFonts = `
import sys
from fontTools.ttLib import TTFont

ttf = TTFont(sys.argv[1])
assert "glyf" in ttf and "cmap" in ttf and "hmtx" in ttf and "GPOS" in ttf
assert ttf.getBestCmap()[0x41] == "A"

otf = TTFont(sys.argv[2])
assert "CFF " in otf and "cmap" in otf and "hmtx" in otf
assert otf.getBestCmap()[0x41] == "A"

woff2 = TTFont(sys.argv[3])
assert woff2.flavor == "woff2" and "glyf" in woff2
assert woff2.getGlyphOrder() == ttf.getGlyphOrder()
for tag in ttf.reader.keys():
    if tag not in ("glyf", "loca", "head"):
        assert woff2.reader[tag] == ttf.reader[tag], tag
# glyf is stored transformed: the rebuilt table may be laid out differently,
# but every outline is the same.
for name in ttf.getGlyphOrder():
    a, b = ttf["glyf"][name], woff2["glyf"][name]
    assert a.numberOfContours == b.numberOfContours, name
    if a.numberOfContours > 0:
        assert list(a.coordinates) == list(b.coordinates), name
        assert [f & 1 for f in a.flags] == [f & 1 for f in b.flags], name

# Every CFF charstring decodes, and its bounds agree with hmtx left side bearings.
from fontTools.pens.boundsPen import BoundsPen
otf_glyphs = otf.getGlyphSet()
for name in otf.getGlyphOrder():
    pen = BoundsPen(otf_glyphs)
    otf_glyphs[name].draw(pen)
    advance, lsb = otf["hmtx"][name]
    if pen.bounds:
        assert int(pen.bounds[0] // 1) == lsb, (name, pen.bounds, lsb)
assert otf.getGlyphOrder() == ttf.getGlyphOrder()

vf = TTFont(sys.argv[4])
assert "fvar" in vf and "gvar" in vf and "HVAR" in vf and "STAT" in vf
assert [a.axisTag for a in vf["fvar"].axes] == ["wght"]
assert len(vf["fvar"].instances) == 3
from fontTools.varLib.instancer import instantiateVariableFont
bold = instantiateVariableFont(TTFont(sys.argv[4]), {"wght": 700})
assert bold["hmtx"]["A"][0] == 660 and bold["hmtx"]["space"][0] == 280, (bold["hmtx"]["A"], bold["hmtx"]["space"])
assert vf["hmtx"]["A"][0] == 600

# The variable WOFF2 holds the same font: every table but the transformed glyf and loca is identical.
vw = TTFont(sys.argv[5])
assert vw.flavor == "woff2"
for tag in vf.reader.keys():
    if tag not in ("glyf", "loca", "head"):
        assert vw.reader[tag] == vf.reader[tag], tag
for name in vf.getGlyphOrder():
    a, b = vf["glyf"][name], vw["glyf"][name]
    assert a.numberOfContours == b.numberOfContours, name
    if a.numberOfContours > 0:
        assert list(a.coordinates) == list(b.coordinates), name
assert instantiateVariableFont(vw, {"wght": 700})["hmtx"]["A"][0] == 660
print("ALL_FONTS_OK")
`;
      const { stdout: fontsOut } = await execFileAsync("python3", [
        "-c",
        pyVerifyFonts,
        byFmt["ttf"],
        byFmt["otf"],
        byFmt["woff2"],
        byFmt["variable-ttf"],
        byFmt["variable-woff2"]
      ]);
      assert.ok(fontsOut.includes("ALL_FONTS_OK"));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
