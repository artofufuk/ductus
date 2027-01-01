import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import { compileTTF, cubicToQuadratic, readSfntTables } from "../index.js";
import { needsFontTools } from "./helpers.js";

function rectContour(x0: number, y0: number, x1: number, y1: number, ccw = true): GlyphContour {
  const pts: [number, number][] = ccw
    ? [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ]
    : [
        [x0, y0],
        [x0, y1],
        [x1, y1],
        [x1, y0],
      ];
  return {
    closed: true,
    nodes: pts.map(([x, y]) => ({
      x,
      y,
      inX: x,
      inY: y,
      outX: x,
      outY: y,
      degree: 1 as const,
    })),
  };
}

function circleContour(cx: number, cy: number, rx: number, ry: number, ccw = true): GlyphContour {
  // Standard 4-node cubic approximation of an ellipse (k = 0.5522847498)
  const k = 0.5522847498;
  const kx = rx * k;
  const ky = ry * k;

  const nodes: GlyphNode[] = ccw
    ? [
        { x: cx + rx, y: cy, inX: cx + rx, inY: cy - ky, outX: cx + rx, outY: cy + ky, degree: 3, smooth: true },
        { x: cx, y: cy + ry, inX: cx + kx, inY: cy + ry, outX: cx - kx, outY: cy + ry, degree: 3, smooth: true },
        { x: cx - rx, y: cy, inX: cx - rx, inY: cy + ky, outX: cx - rx, outY: cy - ky, degree: 3, smooth: true },
        { x: cx, y: cy - ry, inX: cx - kx, inY: cy - ry, outX: cx + kx, outY: cy - ry, degree: 3, smooth: true },
      ]
    : [
        { x: cx + rx, y: cy, inX: cx + rx, inY: cy + ky, outX: cx + rx, outY: cy - ky, degree: 3, smooth: true },
        { x: cx, y: cy - ry, inX: cx + kx, inY: cy - ry, outX: cx - kx, outY: cy - ry, degree: 3, smooth: true },
        { x: cx - rx, y: cy, inX: cx - rx, inY: cy - ky, outX: cx - rx, outY: cy + ky, degree: 3, smooth: true },
        { x: cx, y: cy + ry, inX: cx - kx, inY: cy + ry, outX: cx + kx, outY: cy + ry, degree: 3, smooth: true },
      ];

  return { closed: true, nodes };
}

function makeBaseProject(glyphs: Record<string, GlyphData>): FontProject {
  const metrics = {
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 700,
    xHeight: 500,
    baseline: 0,
    italicAngle: 0,
    lineGap: 0,
  };
  return {
    schemaVersion: "1.0",
    id: "test-proj",
    familyName: "DuctusTest",
    styleName: "Regular",
    postscriptName: "DuctusTest-Regular",
    versionMajor: 1,
    versionMinor: 2,
    designer: "Test Designer",
    copyright: "Copyright 2026 Test",
    vendorID: "DUCT",
    metrics,
    axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }],
    masters: [{ id: "m0", name: "Regular", location: { wght: 400 }, metrics }],
    activeMasterId: "m0",
    glyphs,
    kerning: [],
    kerningClasses: { left: {}, right: {} },
    features: [],
  };
}

function evalCubicPt(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  t: number
): [number, number] {
  const mt = 1 - t;
  return [
    mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0],
    mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1],
  ];
}

function evalQuadPt(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  t: number
): [number, number] {
  const mt = 1 - t;
  return [
    mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
    mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
  ];
}

describe("cubicToQuadratic", () => {
  it("converts cubic S-curve within tolerance without mutating input", () => {
    const p0: [number, number] = [0, 0];
    const p1: [number, number] = [100, 400];
    const p2: [number, number] = [300, -200];
    const p3: [number, number] = [400, 200];

    const contour: GlyphContour = {
      closed: false,
      nodes: [
        { x: p0[0], y: p0[1], inX: p0[0], inY: p0[1], outX: p1[0], outY: p1[1], degree: 3 },
        { x: p3[0], y: p3[1], inX: p2[0], inY: p2[1], outX: p3[0], outY: p3[1], degree: 1 },
      ],
    };
    const snapshot = JSON.stringify(contour);

    const tol = 0.5;
    const quad = cubicToQuadratic(contour, tol);

    // Input must not be mutated
    assert.equal(JSON.stringify(contour), snapshot);
    // All non-terminal segments must be degree 2
    for (let i = 0; i < quad.nodes.length - 1; i++) {
      assert.equal(quad.nodes[i].degree, 2);
    }

    // Measure max error between original cubic and quadratic spline
    const n = quad.nodes.length - 1;
    assert.ok(n >= 2, `Expected S-curve to split into >= 2 pieces, got ${n}`);
    let maxErr = 0;
    for (let i = 0; i < n; i++) {
      const a = quad.nodes[i];
      const b = quad.nodes[i + 1];
      for (let s = 0; s <= 10; s++) {
        const u = s / 10;
        const t = (i + u) / n;
        const cPt = evalCubicPt(p0, p1, p2, p3, t);
        const qPt = evalQuadPt([a.x, a.y], [a.outX, a.outY], [b.x, b.y], u);
        const err = Math.hypot(cPt[0] - qPt[0], cPt[1] - qPt[1]);
        if (err > maxErr) maxErr = err;
      }
    }
    assert.ok(maxErr <= tol, `Expected max error <= ${tol}, got ${maxErr}`);

    // Tighter tolerance produces at least as many segments
    const tighter = cubicToQuadratic(contour, 0.05);
    assert.ok(tighter.nodes.length >= quad.nodes.length);
  });

  it("preserves degree 1 and degree 2 segments", () => {
    const contour = rectContour(0, 0, 500, 700, true);
    const out = cubicToQuadratic(contour, 1);
    assert.equal(out.nodes.length, 4);
    for (const n of out.nodes) {
      assert.equal(n.degree, 1);
    }
  });
});

describe("compileTTF", () => {
  it("compiles a full font and validates all tables with fontTools.ttLib.TTFont", needsFontTools, () => {
    const glyphs: Record<string, GlyphData> = {
      A: {
        name: "A",
        unicode: 0x0041,
        status: "approved",
        advanceWidth: 650,
        contours: [rectContour(50, 0, 600, 700, true)],
        anchors: [{ name: "top", x: 325, y: 720 }],
        components: [],
      },
      V: {
        name: "V",
        unicode: 0x0056,
        status: "approved",
        advanceWidth: 650,
        contours: [rectContour(50, 0, 600, 700, true)],
        anchors: [],
        components: [],
      },
      O: {
        name: "O",
        unicode: 0x004f,
        status: "approved",
        advanceWidth: 700,
        contours: [
          circleContour(350, 350, 300, 350, true),
          circleContour(350, 350, 200, 250, false),
        ],
        anchors: [{ name: "top", x: 350, y: 720 }],
        components: [],
      },
      acutecomb: {
        name: "acutecomb",
        unicode: 0x0301,
        status: "approved",
        advanceWidth: 0,
        contours: [rectContour(-50, 720, 50, 820, true)],
        anchors: [{ name: "_top", x: 0, y: 720 }],
        components: [],
      },
      Aacute: {
        name: "Aacute",
        unicode: 0x00c1,
        status: "approved",
        advanceWidth: 650,
        contours: [],
        anchors: [],
        components: [
          { baseGlyph: "A", xOffset: 0, yOffset: 0 },
          { baseGlyph: "acutecomb", xOffset: 325, yOffset: 0 },
        ],
      },
      ScaledA: {
        name: "ScaledA",
        unicode: 0x00c2,
        status: "approved",
        advanceWidth: 500,
        contours: [],
        anchors: [],
        components: [{ baseGlyph: "A", xOffset: 10, yOffset: 20, xScale: 0.75, yScale: 0.75 }],
      },
      MixedGlyph: {
        name: "MixedGlyph",
        unicode: 0x00c3,
        status: "approved",
        advanceWidth: 700,
        contours: [rectContour(0, -100, 700, -50, true)],
        anchors: [],
        components: [{ baseGlyph: "A", xOffset: 25, yOffset: 0 }],
      },
      Gbreve: {
        name: "Gbreve",
        unicode: 0x011e,
        status: "approved",
        advanceWidth: 700,
        contours: [rectContour(50, 0, 650, 700, true)],
        anchors: [],
        components: [],
      },
      f_i: {
        name: "f_i",
        unicode: null,
        status: "approved",
        advanceWidth: 600,
        contours: [rectContour(40, 0, 560, 700, true)],
        anchors: [{ name: "top_1", x: 180, y: 720 }],
        components: [],
      },
      emojiSmile: {
        name: "u1F600",
        unicode: 0x1f600,
        status: "approved",
        advanceWidth: 800,
        contours: [circleContour(400, 350, 300, 300, true)],
        anchors: [],
        components: [],
      },
      helperSkip: {
        name: "helperSkip",
        unicode: 0x0078,
        status: "draft",
        export: false,
        advanceWidth: 500,
        contours: [rectContour(0, 0, 400, 500, true)],
        anchors: [],
        components: [],
      },
    };

    const project = makeBaseProject(glyphs);
    project.glyphOrder = [
      "A",
      "V",
      "O",
      "acutecomb",
      "Aacute",
      "ScaledA",
      "MixedGlyph",
      "Gbreve",
      "f_i",
      "u1F600",
      "helperSkip",
    ];
    project.kerningClasses = {
      left: { "@MMK_L_A": ["A", "Aacute"] },
      right: { "@MMK_R_V": ["V"] },
    };
    project.kerning = [
      { left: "@MMK_L_A", right: "@MMK_R_V", value: -80 },
      { left: "A", right: "V", value: -120 },
      { left: "Aacute", right: "V", value: 0, exception: true },
      { left: "O", right: "V", value: -40 },
    ];

    const { bytes, report } = compileTTF(project, { quadraticTolerance: 1 });

    // .notdef + space + 10 exported glyphs (helperSkip excluded) = 12
    assert.equal(report.glyphCount, 12);
    assert.equal(report.warnings.length, 0);
    assert.ok(report.kerningPairs >= 4);
    assert.ok(bytes.length > 500);

    // Validate with Python fontTools.ttLib.TTFont
    const tmpDir = mkdtempSync(join(tmpdir(), "ductus-compiler-test-"));
    try {
      const ttfPath = join(tmpDir, "test.ttf");
      const rtPath = join(tmpDir, "roundtrip.ttf");
      writeFileSync(ttfPath, bytes);

      const pyScript = `
import json, sys
from fontTools.ttLib import TTFont

ttf_path, rt_path = sys.argv[1], sys.argv[2]
font = TTFont(ttf_path)

# Decompile every table cleanly
for tag in font.keys():
    _ = font[tag]

# Verify glyph order
order = font.getGlyphOrder()
assert order[0] == ".notdef", f"Expected .notdef first, got {order[0]}"
assert order[1] == "space", f"Expected space second, got {order[1]}"
assert "helperSkip" not in order, "export=false glyph should not be in font"
assert len(order) == 12, f"Expected 12 glyphs, got {len(order)}"

# Verify hmtx
assert font["hmtx"]["space"][0] == 250, f"Expected space width 250, got {font['hmtx']['space']}"
assert font["hmtx"]["A"][0] == 650

# Verify glyf: .notdef hollow rect (2 contours), O cubic->quad (2 contours), Aacute composite, MixedGlyph decomposed simple
glyf = font["glyf"]
assert glyf[".notdef"].numberOfContours == 2
assert glyf["space"].numberOfContours == 0
assert glyf["O"].numberOfContours == 2
assert glyf["Aacute"].isComposite()
assert len(glyf["Aacute"].components) == 2
assert glyf["ScaledA"].isComposite()
assert not glyf["MixedGlyph"].isComposite()
assert glyf["MixedGlyph"].numberOfContours == 2

# Verify TrueType winding direction on O (outer contour CW -> area < 0, inner contour CCW -> area > 0)
def signed_area(pts):
    area = 0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        area += x1 * y2 - x2 * y1
    return area / 2.0

o_coords, o_ends, _ = glyf["O"].getCoordinates(glyf)
outer_pts = list(o_coords[0:o_ends[0] + 1])
inner_pts = list(o_coords[o_ends[0] + 1:o_ends[1] + 1])
assert signed_area(outer_pts) < 0, f"Expected outer contour CW (area < 0), got {signed_area(outer_pts)}"
assert signed_area(inner_pts) > 0, f"Expected inner contour CCW (area > 0), got {signed_area(inner_pts)}"

# Verify overall SFNT file checksum equals 0xB1B0AFBA
with open(ttf_path, "rb") as f:
    raw = f.read()
padded = raw + b"\\x00" * ((4 - len(raw) % 4) % 4)
total_sum = 0
for i in range(0, len(padded), 4):
    total_sum = (total_sum + int.from_bytes(padded[i:i+4], "big")) & 0xFFFFFFFF
assert total_sum == 0xB1B0AFBA, f"Bad SFNT checkSumAdjustment: total={hex(total_sum)}"

# Verify cmap format 4 and format 12 (>0xFFFF)
cmap = font["cmap"]
formats = {st.format for st in cmap.tables}
assert 4 in formats, f"Missing cmap format 4: {formats}"
assert 12 in formats, f"Missing cmap format 12: {formats}"
best = font.getBestCmap()
assert best[0x0041] == "A"
assert best[0x011E] == "Gbreve"
assert best[0x1F600] == "u1F600"

# Verify OS/2 v4 flags; one letter of Turkish is no Turkish font
os2 = font["OS/2"]
assert os2.version == 4
assert (os2.fsSelection & 0x0080) != 0, "Missing USE_TYPO_METRICS"
assert (os2.fsSelection & 0x0040) != 0, "Missing REGULAR"
assert (os2.ulCodePageRange1 & (1 << 4)) == 0, "Turkish codepage bit"

# Verify name & post v2.0
assert font["name"].getDebugName(1) == "DuctusTest"
assert font["name"].getDebugName(6) == "DuctusTest-Regular"
assert font["post"].formatType == 2.0

# Verify GDEF
gdef = font["GDEF"].table
assert gdef.GlyphClassDef.classDefs["A"] == 1
assert gdef.GlyphClassDef.classDefs["f_i"] == 2
assert gdef.GlyphClassDef.classDefs["acutecomb"] == 3

# Verify GPOS scripts (DFLT, latn with AZE, TRK)
gpos = font["GPOS"].table
scripts = {sr.ScriptTag: sr.Script for sr in gpos.ScriptList.ScriptRecord}
assert "DFLT" in scripts and "latn" in scripts
latn_langs = {lr.LangSysTag.strip() for lr in scripts["latn"].LangSysRecord}
assert "TRK" in latn_langs and "AZE" in latn_langs

# Verify GPOS features (kern and mark)
feat_tags = [fr.FeatureTag for fr in gpos.FeatureList.FeatureRecord]
assert "kern" in feat_tags and "mark" in feat_tags

# Verify kern lookup has both PairPos Format 1 and Format 2
kern_feat = [fr.Feature for fr in gpos.FeatureList.FeatureRecord if fr.FeatureTag == "kern"][0]
kern_lookup = gpos.LookupList.Lookup[kern_feat.LookupListIndex[0]]
pair_formats = [st.Format for st in kern_lookup.SubTable]
assert pair_formats == [1, 2], f"Expected PairPos formats [1, 2], got {pair_formats}"

# Check Format 1 explicit pair A-V = -120 and exception Aacute-V = 0
fmt1 = kern_lookup.SubTable[0]
a_idx = fmt1.Coverage.glyphs.index("A")
a_pairs = {pvr.SecondGlyph: pvr.Value1.XAdvance for pvr in fmt1.PairSet[a_idx].PairValueRecord}
assert a_pairs["V"] == -120
aa_idx = fmt1.Coverage.glyphs.index("Aacute")
aa_pairs = {pvr.SecondGlyph: pvr.Value1.XAdvance for pvr in fmt1.PairSet[aa_idx].PairValueRecord}
assert aa_pairs["V"] == 0

# Check Format 2 class pair @MMK_L_A x @MMK_R_V = -80
fmt2 = kern_lookup.SubTable[1]
c1 = fmt2.ClassDef1.classDefs["A"]
c2 = fmt2.ClassDef2.classDefs["V"]
assert fmt2.Class1Record[c1].Class2Record[c2].Value1.XAdvance == -80

# Verify mark lookup is MarkBasePos Format 1
mark_feat = [fr.Feature for fr in gpos.FeatureList.FeatureRecord if fr.FeatureTag == "mark"][0]
mark_lookup = gpos.LookupList.Lookup[mark_feat.LookupListIndex[0]]
assert mark_lookup.LookupType == 4
assert mark_lookup.SubTable[0].Format == 1
assert "acutecomb" in mark_lookup.SubTable[0].MarkCoverage.glyphs
assert "A" in mark_lookup.SubTable[0].BaseCoverage.glyphs

# Round-trip save and reload
font.save(rt_path)
rt_font = TTFont(rt_path)
for tag in rt_font.keys():
    _ = rt_font[tag]
print(json.dumps({"ok": True, "tables": sorted(rt_font.keys())}))
`;

      const out = execFileSync("python3", ["-c", pyScript, ttfPath, rtPath], {
        encoding: "utf8",
      });
      const parsed = JSON.parse(out.trim()) as { ok: boolean; tables: string[] };
      assert.equal(parsed.ok, true);
      assert.ok(parsed.tables.includes("GDEF"));
      assert.ok(parsed.tables.includes("GPOS"));
      assert.ok(parsed.tables.includes("glyf"));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("skips GDEF and GPOS cleanly when no anchors or kerning exist", needsFontTools, () => {
    const project = makeBaseProject({
      H: {
        name: "H",
        unicode: 0x0048,
        status: "approved",
        advanceWidth: 700,
        contours: [rectContour(80, 0, 620, 700, true)],
        anchors: [],
        components: [],
      },
    });

    const { bytes, report } = compileTTF(project);
    assert.equal(report.glyphCount, 3); // .notdef, space, H
    assert.equal(report.kerningPairs, 0);

    const tmpDir = mkdtempSync(join(tmpdir(), "ductus-compiler-min-"));
    try {
      const ttfPath = join(tmpDir, "min.ttf");
      writeFileSync(ttfPath, bytes);
      const pyScript = `
import json, sys
from fontTools.ttLib import TTFont
font = TTFont(sys.argv[1])
for tag in font.keys():
    _ = font[tag]
assert "GDEF" not in font
assert "GPOS" not in font
assert {st.format for st in font["cmap"].tables} == {4}
assert (font["OS/2"].ulCodePageRange1 & (1 << 4)) == 0
print(json.dumps({"ok": True, "tables": sorted(font.keys())}))
`;
      const out = execFileSync("python3", ["-c", pyScript, ttfPath], {
        encoding: "utf8",
      });
      const parsed = JSON.parse(out.trim()) as { ok: boolean; tables: string[] };
      assert.equal(parsed.ok, true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("sets OS/2 Unicode and code page range bits across scripts and SMP blocks", () => {
    const glyphWith = (name: string, cp: number): GlyphData => ({
      name,
      unicode: cp,
      status: "approved",
      advanceWidth: 500,
      contours: [rectContour(40, 0, 460, 600, true)],
      anchors: [],
      components: [],
    });
    const project = makeBaseProject({
      A: glyphWith("A", 0x0041),
      Gbreve: glyphWith("Gbreve", 0x011e),
      Alpha: glyphWith("Alpha", 0x0391),
      De: glyphWith("De", 0x0414),
      Alef: glyphWith("Alef", 0x05d0),
      Beh: glyphWith("Beh", 0x0628),
      Han: glyphWith("Han", 0x4e2d),
      OldItalic: glyphWith("OldItalic", 0x10300),
      MathA: glyphWith("MathA", 0x1d400),
    });
    const { bytes } = compileTTF(project);
    const data = readSfntTables(bytes).tables.find((t) => t.tag === "OS/2")!.data;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const ranges = [0, 1, 2, 3].map((i) => view.getUint32(42 + i * 4));
    const hasUnicodeBit = (bit: number) => (ranges[bit >> 5] & (1 << (bit & 31))) !== 0;
    for (const bit of [0, 2, 7, 9, 11, 13, 57, 59, 85, 89]) {
      assert.ok(hasUnicodeBit(bit), `missing ulUnicodeRange bit ${bit}`);
    }
    const cp1 = view.getUint32(78);
    assert.equal(cp1, 1, "single stray glyphs must not claim non-Latin code pages");
    // Sufficient coverage sets the matching code page bit, and explicit ranges set both words.
    const turkishGlyphs: Record<string, GlyphData> = {};
    for (const cp of [0x011e, 0x011f, 0x0130, 0x0131, 0x015e, 0x015f]) {
      turkishGlyphs[`u${cp.toString(16)}`] = glyphWith(`u${cp.toString(16)}`, cp);
    }
    const trBytes = compileTTF(makeBaseProject(turkishGlyphs)).bytes;
    const trOs2 = readSfntTables(trBytes).tables.find((t) => t.tag === "OS/2")!.data;
    const trView = new DataView(trOs2.buffer, trOs2.byteOffset, trOs2.byteLength);
    assert.ok((trView.getUint32(78) & (1 << 4)) !== 0, "expected Turkish code page bit 4 with full coverage");
    const explicit = makeBaseProject({ A: glyphWith("A", 0x0041) });
    explicit.codePageRanges = [0, 4, 62];
    const exOs2 = readSfntTables(compileTTF(explicit).bytes).tables.find((t) => t.tag === "OS/2")!.data;
    const exView = new DataView(exOs2.buffer, exOs2.byteOffset, exOs2.byteLength);
    assert.equal(exView.getUint32(78), (1 << 0) | (1 << 4));
    assert.equal(exView.getUint32(82), 1 << (62 - 32));
    // An opened font that gets a script says so, and a part of it says what it has itself
    const greek = Object.fromEntries(Array.from({ length: 0x3c9 - 0x391 + 1 }, (_, i) => [`u${i}`, glyphWith(`u${i}`, 0x391 + i)]));
    const grown = { ...makeBaseProject({ A: glyphWith("A", 0x41), ...greek }), codePageRanges: [0], unicodeRanges: [0] };
    const wordsOf = (bytes: Uint8Array) => {
      const os2 = readSfntTables(bytes).tables.find((t) => t.tag === "OS/2")!.data;
      const view = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
      return [view.getUint32(42), view.getUint32(78)];
    };
    assert.deepEqual(wordsOf(compileTTF(grown).bytes), [(1 << 0) | (1 << 7), (1 << 0) | (1 << 3)]);
    const claims = { ...grown, codePageRanges: [0, 17], unicodeRanges: [0, 49] };
    assert.deepEqual(wordsOf(compileTTF(claims, { subset: { codepoints: [0x41] } }).bytes), [1, 1]);
  });
});
