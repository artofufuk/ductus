import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { setNativeCoreEnabled } from "@ductus/native-core";
import { compileOTF, compileVariableOTF, readSfntTables } from "../index.js";
import { buildCharstring, buildCharstringTS } from "../glyphs/charstring.js";
import { FEA, needsFontTools, rect, rng, sampleProject } from "./helpers.js";

describe("CFF charstrings", () => {
  afterEach(() => setNativeCoreEnabled(undefined));

  it("encode moveto, lines, curves, width and endchar", () => {
    const cs = buildCharstringTS([rect(10, 20, 110, 220)], 500);
    // 500 (width) 10 20 rmoveto 100 0 0 200 -100 0 rlineto endchar
    assert.deepEqual(
      [...cs.bytes],
      [248, 136, 149, 159, 21, 239, 139, 139, 247, 92, 39, 139, 5, 14]
    );
    assert.deepEqual(cs.bbox, { xMin: 10, yMin: 20, xMax: 110, yMax: 220 });
    assert.deepEqual([...buildCharstringTS([], 0).bytes], [14]);
    assert.deepEqual([...buildCharstringTS([], 250).bytes], [247, 142, 14]);
  });

  it("are byte-identical between the native core and TypeScript", () => {
    const r = rng(42);
    const coord = () => (r() < 0.3 ? Math.round(r() * 3000 - 1500) : r() * 3000 - 1500);
    for (let iter = 0; iter < 2000; iter++) {
      const contours: GlyphContour[] = [];
      const count = Math.floor(r() * 4);
      for (let c = 0; c < count; c++) {
        const nodes: GlyphNode[] = [];
        const n = Math.floor(r() * 30);
        for (let i = 0; i < n; i++) {
          const d = r();
          nodes.push({ x: coord(), y: coord(), inX: coord(), inY: coord(), outX: coord(), outY: coord(), degree: d < 0.5 ? 3 : d < 0.7 ? 2 : 1 });
          if (r() < 0.01) nodes[i].inY = Number.NaN;
          if (r() < 0.01) nodes[i].x = 50000;
        }
        contours.push({ closed: r() < 0.95, nodes });
      }
      const width = Math.floor(r() * 2000);
      setNativeCoreEnabled(true);
      const native = buildCharstring(contours, width);
      assert.deepEqual(native, buildCharstringTS(contours, width), `charstring differs at ${iter}`);
    }
  });
});

describe("OpenType CFF output", () => {
  it("builds an OTTO font whose tables are consistent", () => {
    const { bytes, report } = compileOTF(sampleProject(), { features: FEA, includeKerning: false });
    assert.deepEqual(report.warnings, []);
    const { flavor, tables } = readSfntTables(bytes);
    assert.equal(flavor, 0x4f54544f);
    const tags = tables.map((t) => t.tag);
    for (const t of ["CFF ", "head", "hhea", "hmtx", "maxp", "cmap", "name", "post", "OS/2", "GSUB", "GPOS"]) {
      assert.ok(tags.includes(t), `missing ${t}`);
    }
    assert.ok(!tags.includes("glyf") && !tags.includes("loca"));
    const maxp = tables.find((t) => t.tag === "maxp")!.data;
    assert.equal(maxp.length, 6);
    assert.equal(new DataView(maxp.buffer, maxp.byteOffset).getUint32(0), 0x00005000);
    const post = tables.find((t) => t.tag === "post")!.data;
    assert.equal(post.length, 32);
    assert.equal(new DataView(post.buffer, post.byteOffset).getUint32(0), 0x00030000);
  });

  it("keeps post version 2.0 for variable CFF2 fonts", () => {
    const base = sampleProject();
    base.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    base.masters = [
      { id: "r", name: "Regular", location: { wght: 400 }, metrics: base.metrics },
      { id: "b", name: "Bold", location: { wght: 700 }, metrics: base.metrics },
    ];
    base.activeMasterId = "r";
    for (const glyph of Object.values(base.glyphs)) {
      glyph.layers = { b: { advanceWidth: glyph.advanceWidth + 40, contours: glyph.contours, anchors: glyph.anchors, components: glyph.components } };
    }
    const { bytes } = compileVariableOTF(base);
    const post = readSfntTables(bytes).tables.find((t) => t.tag === "post")!.data;
    assert.equal(new DataView(post.buffer, post.byteOffset).getUint32(0), 0x00020000);
  });

  it("is read back by fontTools with matching outlines and metrics", needsFontTools, () => {
    for (const upm of [1000, 2048]) {
      const { bytes } = compileOTF(sampleProject(upm), { features: FEA });
      const dir = mkdtempSync(join(tmpdir(), "ductus-otf-"));
      try {
        writeFileSync(join(dir, "font.otf"), bytes);
        const script = `
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import RecordingPen
f = TTFont(sys.argv[1])
cff = f["CFF "].cff
top = cff[cff.fontNames[0]]
assert cff.fontNames == ["FormatsTest-Regular"]
assert top.FamilyName == "Formats Test"
upm = int(sys.argv[2])
assert abs(top.FontMatrix[0] - 1 / upm) < 1e-9, top.FontMatrix
gs = f.getGlyphSet()
for name in f.getGlyphOrder():
    pen = BoundsPen(gs)
    gs[name].draw(pen)
    adv, lsb = f["hmtx"][name]
    cs = top.CharStrings[name]
    cs.decompile()
    if pen.bounds:
        assert int(pen.bounds[0] // 1) == lsb, (name, pen.bounds, lsb)
rec = RecordingPen()
gs["Adieresis"].draw(rec)
assert sum(1 for op, _ in rec.value if op == "moveTo") == 2
assert f.getBestCmap()[0x4F] == "O"
print("OTF_OK")
`;
        assert.match(execFileSync("python3", ["-c", script, join(dir, "font.otf"), String(upm)]).toString(), /OTF_OK/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
