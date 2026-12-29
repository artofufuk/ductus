// Variable TrueType fonts: fvar, gvar, HVAR, MVAR and STAT from the project's
// masters, checked against fontTools varLib and HarfBuzz.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FontProject } from "@ductus/shared";
import { compileTTF, compileVariableTTF, IncompatibleMastersError, readSfntTables, validateFont, VariationModel } from "../index.js";
import { encodeGvar, optimizeTuple } from "../variable/gvar.js";
import { needsFontTools, needsHarfBuzz, variableProject } from "./helpers.js";

/** One master of `p` on its own, as a static project. */
function staticMaster(p: FontProject, id: string): FontProject {
  const m = p.masters.find((x) => x.id === id)!;
  return {
    ...p,
    metrics: m.metrics,
    axes: [],
    masters: [m],
    glyphs: Object.fromEntries(
      Object.entries(p.glyphs).map(([name, g]) => {
        const l = g.layers?.[m.id];
        return [name, l ? { ...g, ...l, components: l.components ?? g.components, layers: undefined } : { ...g, layers: undefined }];
      })
    ),
  };
}

/** variableProject with a mark that attaches above g0 to g3 and stacks on itself, its anchors moving between masters. */
function markedProject(seed: number): FontProject {
  const p = variableProject(seed);
  let s = seed;
  const r = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), s / 4294967296);
  const jitter = (v: number, k: number) => v + Math.round((r() - 0.5) * k);
  const withAnchors = (name: string, anchors: (k: number) => { name: string; x: number; y: number }[]) => {
    const g = p.glyphs[name];
    g.anchors = anchors(0);
    for (const m of p.masters.slice(1)) g.layers![m.id].anchors = anchors(120);
  };
  for (const name of ["g0", "g1", "g2", "g3"]) {
    withAnchors(name, (k) => [
      { name: "top", x: jitter(250, k), y: jitter(620, k) },
      // Fixed in every master: stays a plain anchor.
      { name: "bottom", x: 250, y: -10 },
    ]);
  }
  // Only y moves on g3's top anchor.
  for (const m of p.masters.slice(1)) p.glyphs.g3.layers![m.id].anchors[0].x = p.glyphs.g3.anchors[0].x;
  const mark = { advanceWidth: 0, contours: [{ closed: true, nodes: [0, 1, 2].map((i) => ({ x: [0, 80, 40][i] - 40, y: [700, 700, 780][i], inX: 0, inY: 0, outX: 0, outY: 0, degree: 1 as const })) }] };
  for (const n of mark.contours[0].nodes) Object.assign(n, { inX: n.x, inY: n.y, outX: n.x, outY: n.y });
  p.glyphs.acutecomb = { name: "acutecomb", unicode: 0x301, status: "draft", ...mark, components: [], anchors: [], layers: {} };
  for (const m of p.masters.slice(1)) p.glyphs.acutecomb.layers![m.id] = { ...structuredClone(mark), anchors: [] };
  // A mark below whose anchor never moves.
  p.glyphs.dotbelowcomb = { ...structuredClone(p.glyphs.acutecomb), name: "dotbelowcomb", unicode: 0x323 };
  withAnchors("dotbelowcomb", () => [{ name: "_bottom", x: 0, y: 0 }]);
  withAnchors("acutecomb", (k) => [
    { name: "_top", x: jitter(0, k / 2), y: jitter(600, k / 2) },
    { name: "top", x: jitter(0, k / 2), y: jitter(820, k) },
  ]);
  return p;
}

describe("variation model", () => {
  it("orders masters and computes supports as fontTools does", () => {
    // fontTools' own docstring example (varLib/models.py).
    const model = new VariationModel(
      [{ wght: 0.55, wdth: 0 }, { wght: -0.55, wdth: 0 }, { wght: -1, wdth: 0 }, { wght: 0, wdth: 1 }, { wght: 0.66, wdth: 1 }, { wght: 0.66, wdth: 0.66 }, { wght: 0, wdth: 0 }, { wght: 1, wdth: 1 }, { wght: 1, wdth: 0 }],
      ["wght"]
    );
    assert.deepEqual(model.locations, [
      {},
      { wght: -0.55 },
      { wght: -1 },
      { wght: 0.55 },
      { wght: 1 },
      { wdth: 1 },
      { wght: 1, wdth: 1 },
      { wght: 0.66, wdth: 1 },
      { wght: 0.66, wdth: 0.66 },
    ]);
    // VariationModel(...).supports from fontTools 4.69 for the same input.
    assert.deepEqual(model.supports, [
      {},
      { wght: [-1, -0.55, 0] },
      { wght: [-1, -1, -0.55] },
      { wght: [0, 0.55, 1] },
      { wght: [0.55, 1, 1] },
      { wdth: [0, 1, 1] },
      { wght: [0, 1, 1], wdth: [0, 1, 1] },
      { wght: [0, 0.66, 1], wdth: [0, 1, 1] },
      { wght: [0, 0.66, 1], wdth: [0, 0.66, 1] },
    ]);
    // Deltas for the same master values, as fontTools computes them.
    const deltas = model.getDeltas([[10], [20], [30], [40], [50], [60], [0], [80], [90]]);
    assert.deepEqual(deltas.map((d) => d[0]), [0, 20, 30, 10, 90, 40, -50, 13, 17]); // fontTools getDeltas(..., round=round)
  });
});

describe("variable TrueType", () => {
  it("writes fvar, gvar, HVAR, MVAR and STAT, and names the axes and instances", () => {
    const { bytes, report } = compileVariableTTF(variableProject(1));
    assert.equal(report.axes, 2);
    assert.equal(report.masters, 6);
    assert.equal(report.instances, 5);
    // 12 outlines, the composite, the scaled composite (as outlines), space,
    // and the .notdef drawn from each master's metrics.
    assert.equal(report.variedGlyphs, 16);
    const tags = readSfntTables(bytes).tables.map((t) => t.tag);
    for (const tag of ["fvar", "gvar", "HVAR", "MVAR", "STAT", "glyf", "name"]) assert.ok(tags.includes(tag), tag);
  });

  it("explains why masters cannot be merged", () => {
    const p = variableProject(2);
    p.glyphs.g3.layers!.black.contours.pop();
    p.glyphs.g4.layers!.thin.contours[0].nodes[1].degree = 1;
    p.masters[0].location.wght = 450; // no master at the default any more
    assert.throws(() => compileVariableTTF(p), (e: unknown) => e instanceof IncompatibleMastersError && /default of every axis/.test(e.message));
    p.masters[0].location.wght = 400;
    assert.throws(
      () => compileVariableTTF(p),
      (e: unknown) =>
        e instanceof IncompatibleMastersError &&
        e.problems.some((x) => /g3.*Black.*2 contours/.test(x)) &&
        e.problems.some((x) => /g4.*Thin.*contour 1/.test(x))
    );
  });

  it("leaves a glyph out of the masters that do not draw it", () => {
    const p = variableProject(3);
    delete p.glyphs.g5.layers!.semibold;
    p.glyphs.g6.layers!.cond = { advanceWidth: 0, anchors: [], contours: [] };
    const { report } = compileVariableTTF(p);
    assert.equal(report.variedGlyphs, 16);
  });

  it("reproduces each master's outlines at its location", needsFontTools, () => {
    const p = variableProject(21);
    const dir = mkdtempSync(join(tmpdir(), "ductus-vf-masters-"));
    try {
      // Every delta kept: IUP may move an untouched point by up to half a unit.
      writeFileSync(join(dir, "vf.ttf"), compileVariableTTF(p, { optimizeDeltas: false }).bytes);
      // Each master on its own, compiled as a static font.
      for (const m of p.masters) {
        const single: FontProject = {
          ...p,
          metrics: m.metrics,
          axes: [],
          masters: [m],
          glyphs: Object.fromEntries(
            Object.entries(p.glyphs).map(([name, g]) => {
              const l = g.layers?.[m.id];
              return [name, l ? { ...g, ...l, components: l.components ?? g.components, layers: undefined } : { ...g, layers: undefined }];
            })
          ),
        };
        writeFileSync(join(dir, `${m.id}.ttf`), compileTTF(single).bytes);
      }
      const script = `
import sys, os, json
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.areaPen import AreaPen
from fontTools.varLib.instancer import instantiateVariableFont
d = sys.argv[1]
masters = json.loads(sys.argv[2])
worst = 0
for mid, loc in masters:
    inst = instantiateVariableFont(TTFont(os.path.join(d, "vf.ttf")), loc)
    static = TTFont(os.path.join(d, mid + ".ttf"))
    a, b = inst.getGlyphSet(), static.getGlyphSet()
    # Font-wide metrics from MVAR.
    for table, fields in (("OS/2", ("sTypoAscender", "sTypoDescender", "sTypoLineGap", "usWinAscent", "usWinDescent", "sxHeight", "sCapHeight", "yStrikeoutPosition")), ("post", ("underlinePosition", "underlineThickness")), ("hhea", ("caretSlopeRise", "caretSlopeRun"))):
        for field in fields:
            assert getattr(inst[table], field) == getattr(static[table], field), (mid, table, field, getattr(inst[table], field), getattr(static[table], field))
    for name in static.getGlyphOrder():
        assert inst["hmtx"][name][0] == static["hmtx"][name][0], (mid, name)
        pa, pb = BoundsPen(a), BoundsPen(b)
        a[name].draw(pa); b[name].draw(pb)
        if pb.bounds is None:
            assert pa.bounds is None, (mid, name)
            continue
        d1 = max(abs(x - y) for x, y in zip(pa.bounds, pb.bounds))
        aa, ab = AreaPen(a), AreaPen(b)
        a[name].draw(aa); b[name].draw(ab)
        # Splitting a curve into more pieces than this master needs moves it by
        # well under the conversion tolerance; rounding adds at most a unit.
        assert d1 <= 2, (mid, name, pa.bounds, pb.bounds)
        assert abs(aa.value - ab.value) <= 0.002 * abs(ab.value) + 50, (mid, name, aa.value, ab.value)
        worst = max(worst, d1)
print("MASTERS_OK", worst)
`;
      const masters = JSON.stringify(p.masters.map((m) => [m.id, m.location]));
      const out = execFileSync("python3", ["-c", script, dir, masters], { encoding: "utf8" });
      assert.match(out, /MASTERS_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("moves marks with their anchors across the design space, as varLib's GPOS merger does", needsHarfBuzz, () => {
    const dir = mkdtempSync(join(tmpdir(), "ductus-vf-marks-"));
    try {
      const seeds = [31, 32, 33];
      for (const seed of seeds) {
        const p = markedProject(seed);
        const { bytes, report } = compileVariableTTF(p);
        assert.deepEqual(report.warnings, []);
        writeFileSync(join(dir, `vf${seed}.ttf`), bytes);
        writeFileSync(join(dir, `vf${seed}-full.ttf`), compileVariableTTF(p, { optimizeDeltas: false }).bytes);
        for (const m of p.masters) writeFileSync(join(dir, `s${seed}_${m.id}.ttf`), compileTTF(staticMaster(p, m.id)).bytes);
      }
      const script = `
import sys, os, io, json, random
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.varLib import build
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.designspaceLib import DesignSpaceDocument, AxisDescriptor, SourceDescriptor

d, seeds, masters = sys.argv[1], json.loads(sys.argv[2]), json.loads(sys.argv[3])
TEXTS = ["a\u0301", "b\u0301\u0301", "c\u0301\u0323", "d\u0323\u0301\u0301\u0301"]

def shape(path, loc):
    font = hb.Font(hb.Face(hb.Blob.from_file_path(path)))
    if loc is not None:
        font.set_variations(loc)
    out = []
    for text in TEXTS:
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(font, buf, {})
        out.append([(i.codepoint, p.x_advance, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)])
    return out

for seed in seeds:
    path = os.path.join(d, "vf%d.ttf" % seed)
    ours = TTFont(path)
    gdef = ours["GDEF"].table
    assert gdef.Version == 0x00010003 and gdef.VarStore is not None
    # Fixed anchors stay format 1; moving ones carry device tables.
    formats = set()
    for lookup in ours["GPOS"].table.LookupList.Lookup:
        for st in lookup.SubTable:
            if lookup.LookupType == 4:
                for rec in st.BaseArray.BaseRecord:
                    formats.update(a.Format for a in rec.BaseAnchor if a)
    assert formats == {1, 3}, formats
    # At each master, marks sit where that master's static font puts them.
    for mid, loc in masters:
        static = shape(os.path.join(d, "s%d_%s.ttf" % (seed, mid)), None)
        assert shape(path, loc) == static, (seed, mid, shape(path, loc), static)
    # varLib merges the masters' own GPOS (each compiled as a static font);
    # marks land in the same place everywhere in between.
    doc = DesignSpaceDocument()
    for tag, name, lo, df, hi in (("wght", "Weight", 100, 400, 900), ("wdth", "Width", 75, 100, 100)):
        a = AxisDescriptor(); a.tag = tag; a.name = name; a.minimum = lo; a.default = df; a.maximum = hi
        doc.addAxis(a)
    for mid, loc in masters:
        inst = instantiateVariableFont(TTFont(os.path.join(d, "vf%d-full.ttf" % seed)), loc)
        static = TTFont(os.path.join(d, "s%d_%s.ttf" % (seed, mid)))
        inst["GPOS"] = static["GPOS"]
        inst["GDEF"] = static["GDEF"]
        mp = os.path.join(d, "m%d_%s.ttf" % (seed, mid))
        inst.save(mp)
        s = SourceDescriptor(); s.path = mp; s.location = {"Weight": loc["wght"], "Width": loc["wdth"]}
        doc.addSource(s)
    theirs = os.path.join(d, "theirs%d.ttf" % seed)
    build(doc)[0].save(theirs)
    rnd = random.Random(seed)
    for _ in range(60):
        loc = {"wght": rnd.uniform(100, 900), "wdth": rnd.uniform(75, 100)}
        assert shape(path, loc) == shape(theirs, loc), (seed, loc)
    # The instancer bakes the same positions from both fonts.
    for k, loc in enumerate(({"wght": 700, "wdth": 90}, {"wght": 250, "wdth": 80})):
        baked = []
        for src in (path, theirs):
            out = os.path.join(d, "inst%d_%d_%d.ttf" % (seed, k, len(baked)))
            instantiateVariableFont(TTFont(src), loc).save(out)
            baked.append(shape(out, None))
        assert baked[0] == baked[1], (seed, loc, baked)
print("MARKS_OK")
`;
      const masters = JSON.stringify(markedProject(31).masters.map((m) => [m.id, { wght: m.location.wght, wdth: m.location.wdth }]));
      const out = execFileSync("python3", ["-c", script, dir, JSON.stringify(seeds), masters], { encoding: "utf8", maxBuffer: 1 << 26 });
      assert.match(out, /MARKS_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("warns about an anchor that a master leaves out, and places it from the other masters", () => {
    const p = markedProject(41);
    p.glyphs.g1.layers!.semibold.anchors = [];
    const { report } = compileVariableTTF(p);
    assert.deepEqual(report.warnings, ["glyph 'g1' has no anchor 'top' in master 'SemiBold'; the other masters place it there", "glyph 'g1' has no anchor 'bottom' in master 'SemiBold'; the other masters place it there"]);
  });

  it("writes the deltas fontTools varLib writes for the same masters, with and without IUP", needsFontTools, () => {
    const dir = mkdtempSync(join(tmpdir(), "ductus-vf-"));
    try {
      for (const seed of [11, 12, 13]) {
        const p = variableProject(seed);
        if (seed === 13) delete p.glyphs.g5.layers!.semibold; // sparse: varLib leaves the master out too
        writeFileSync(join(dir, `vf${seed}.ttf`), compileVariableTTF(p).bytes);
        writeFileSync(join(dir, `vf${seed}-full.ttf`), compileVariableTTF(p, { optimizeDeltas: false }).bytes);
      }
      const script = `
import sys, os, io, random
from fontTools.ttLib import TTFont
from fontTools.varLib import build
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.designspaceLib import DesignSpaceDocument, AxisDescriptor, SourceDescriptor

d = sys.argv[1]
MASTERS = [(400, 100), (100, 100), (900, 100), (600, 100), (400, 75), (900, 75)]
try:
    import uharfbuzz as hb
except ImportError:
    hb = None

def outline(font, name):
    g = font["glyf"][name]
    if g.isComposite():
        return [(c.glyphName, c.x, c.y) for c in g.components]
    return list(g.getCoordinates(font["glyf"])[0]) if g.numberOfContours else []

for seed in (11, 12, 13):
    path = os.path.join(d, "vf%d.ttf" % seed)
    ours = TTFont(path)
    for tag in ours.keys():
        ours[tag]  # every table decompiles
    # A component that only moves stays a component; one that scales differently is outlined.
    assert ours["glyf"]["comp"].isComposite() and ours["glyf"]["scaled"].numberOfContours == 3
    # Masters as fontTools sees them: our font instanced at each master location.
    doc = DesignSpaceDocument()
    for tag, name, lo, df, hi in (("wght", "Weight", 100, 400, 900), ("wdth", "Width", 75, 100, 100)):
        a = AxisDescriptor(); a.tag = tag; a.name = name; a.minimum = lo; a.default = df; a.maximum = hi
        doc.addAxis(a)
    for i, (w, wd) in enumerate(MASTERS):
        # Masters from the font with every delta, which reproduces them exactly.
        inst = instantiateVariableFont(TTFont(os.path.join(d, "vf%d-full.ttf" % seed)), {"wght": w, "wdth": wd})
        if seed == 13 and (w, wd) == (600, 100):
            inst["glyf"]["g5"].numberOfContours = 0  # empty: varLib treats it as missing
            inst["glyf"]["g5"].coordinates = []
            inst["glyf"]["g5"].endPtsOfContours = []
            inst["glyf"]["g5"].flags = []
        mp = os.path.join(d, "m%d_%d.ttf" % (seed, i))
        inst.save(mp)
        s = SourceDescriptor(); s.path = mp; s.location = {"Weight": w, "Width": wd}
        doc.addSource(s)
    def reloaded(font):
        buf = io.BytesIO()
        font.save(buf)  # store region coordinates as F2Dot14, as ours are
        buf.seek(0)
        return TTFont(buf)
    def same_gvar(x, y):
        for g in x.getGlyphOrder():
            key = lambda v: sorted(v.axes.items())
            a = sorted(((key(v), list(v.coordinates)) for v in x["gvar"].variations.get(g, [])))
            b = sorted(((key(v), list(v.coordinates)) for v in y["gvar"].variations.get(g, [])))
            assert a == b, (seed, g, a, b)
    # With and without IUP optimization, point for point (None where a delta is left out).
    same_gvar(TTFont(os.path.join(d, "vf%d-full.ttf" % seed)), reloaded(build(doc, optimize=False)[0]))
    theirs = reloaded(build(doc, optimize=True)[0])
    same_gvar(ours, theirs)
    assert any(None in v.coordinates for vs in ours["gvar"].variations.values() for v in vs)
    # Instances anywhere in the design space agree, outlines and advances.
    rnd = random.Random(seed)
    for _ in range(25):
        loc = {"wght": rnd.uniform(100, 900), "wdth": rnd.uniform(75, 100)}
        x = instantiateVariableFont(TTFont(path), loc)
        y = instantiateVariableFont(theirs, loc, inplace=False)
        for table, fields in (("OS/2", ("sTypoAscender", "sTypoDescender", "usWinAscent", "usWinDescent", "sxHeight", "sCapHeight", "yStrikeoutPosition")), ("post", ("underlinePosition",))):
            for field in fields:
                assert getattr(x[table], field) == getattr(y[table], field), (seed, loc, table, field)
        for g in ours.getGlyphOrder():
            assert outline(x, g) == outline(y, g), (seed, loc, g)
            assert x["hmtx"][g][0] == y["hmtx"][g][0], (seed, loc, g, x["hmtx"][g], y["hmtx"][g])
        if hb:
            font = hb.Font(hb.Face(hb.Blob.from_file_path(path)))
            font.set_variations(loc)
            for g in ours.getGlyphOrder():
                gid = ours.getGlyphID(g)
                assert font.get_glyph_h_advance(gid) == x["hmtx"][g][0], (seed, loc, g)
print("VF_OK")
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8", maxBuffer: 1 << 26 });
      assert.match(out, /VF_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("gvar tuple optimization and packing", () => {
  const support = { wght: [0, 1, 1] as [number, number, number] };

  /** Returns the raw tuple body bytes (after header and the 1-byte shared `[0]` points) for glyph 0, tuple 0. */
  function firstTupleBody(gvar: Uint8Array): { data: Uint8Array; bodyOffset: number; headerFlags: number; bodyLen: number } {
    const v = new DataView(gvar.buffer, gvar.byteOffset, gvar.byteLength);
    const glyphOffset = v.getUint32(16) + v.getUint32(20);
    const dataOffset = v.getUint16(glyphOffset + 2);
    const bodyLen = v.getUint16(glyphOffset + 4);
    const headerFlags = v.getUint16(glyphOffset + 6);
    const sharedPointsLen = 1; // packPoints(null) === [0]
    const dataStart = glyphOffset + dataOffset + sharedPointsLen;
    const data = gvar.subarray(dataStart, dataStart + bodyLen);
    return { data, bodyOffset: dataStart, headerFlags, bodyLen };
  }

  it("keeps all-zero tuples intact instead of emitting an empty point list with no deltas", () => {
    // 4 contour points + 4 phantom points = 8 points (16 coordinates)
    const coords = [0, 0, 100, 0, 100, 100, 0, 100, 0, 0, 500, 0, 0, 0, 0, 0];
    const deltas = new Array<number>(16).fill(0);
    const tuple = { support, deltas, points: null };
    const optimized = optimizeTuple(tuple, coords, [3]);
    assert.equal(optimized.points, null);

    const gvarOpt = encodeGvar([[optimized]], ["wght"]);
    const gvarEmpty = encodeGvar([[{ support, deltas, points: [] }]], ["wght"]);
    const gvarNull = encodeGvar([[tuple]], ["wght"]);
    assert.deepEqual(gvarOpt, gvarNull);
    assert.deepEqual(gvarEmpty, gvarNull);

    // Body must contain the packed x/y zero runs (0x87, 0x87), not zero bytes.
    const { data, bodyLen } = firstTupleBody(gvarNull);
    assert.equal(bodyLen, 2);
    assert.deepEqual(Array.from(data), [0x87, 0x87]);
  });

  it("switches packPoints back from 16-bit word runs to 8-bit byte runs after a large gap", () => {
    const pointCount = 350;
    const points = Array.from({ length: 80 }, (_, i) => 260 + i);
    const deltas = new Array<number>(pointCount * 2).fill(0);
    for (const p of points) deltas[p * 2] = 10;

    // Give a second tuple with a different point set so `points` is encoded privately (or shared).
    const other = { support: { wght: [-1, -1, 0] as [number, number, number] }, deltas: new Array<number>(pointCount * 2).fill(1), points: [0, 1] };
    const gvar = encodeGvar([[{ support, deltas, points }, other]], ["wght"]);
    const v = new DataView(gvar.buffer, gvar.byteOffset, gvar.byteLength);
    const glyphOffset = v.getUint32(16) + v.getUint32(20);
    const dataOffset = v.getUint16(glyphOffset + 2);
    const sharedStart = glyphOffset + dataOffset;
    const sharedPoints = gvar.subarray(sharedStart, sharedStart + 84);
    // Point set for 80 points: count (1) + word header (1) + gap 260 (2) + byte header (1) + 79 gaps (79) = 84 bytes.
    // The buggy encoder kept all 80 gaps as words: 1 + 1 + 160 = 162 bytes (78 bytes larger).
    assert.equal(sharedPoints[0], 80);
    assert.equal(sharedPoints[1], 0x80); // 1-entry word run
    assert.equal((sharedPoints[2] << 8) | sharedPoints[3], 260);
    assert.equal(sharedPoints[4], 78); // 79-entry byte run (count - 1)
    assert.equal(sharedPoints[5], 1); // first byte-run gap
    assert.equal(sharedPoints[83], 1); // last byte-run gap
    // Immediately after the 84-byte shared point list come the packed deltas for tuple 0 (not more word gaps).
    // 80 x-deltas of 10 => [0x3f, 10*64, 0x0f, 10*16]; 80 y-deltas of 0 => [0xbf, 0x8f].
    assert.equal(gvar[sharedStart + 84], 0x3f);
    assert.equal(gvar[sharedStart + 85], 10);

    // A single isolated byte gap between two word gaps stays in one 3-word run (7 bytes vs 8 bytes).
    const isolated = [300, 305, 605];
    const isolatedDeltas = new Array<number>(620 * 2).fill(5);
    const gvarIso = encodeGvar([[{ support, deltas: isolatedDeltas, points: isolated }]], ["wght"]);
    const vi = new DataView(gvarIso.buffer, gvarIso.byteOffset, gvarIso.byteLength);
    const isoGlyphOffset = vi.getUint32(16) + vi.getUint32(20);
    const isoDataOffset = vi.getUint16(isoGlyphOffset + 2);
    const isoStart = isoGlyphOffset + isoDataOffset;
    assert.deepEqual(Array.from(gvarIso.subarray(isoStart, isoStart + 8)), [3, 0x82, 0x01, 0x2c, 0x00, 0x05, 0x01, 0x2c]);
  });

  it("re-evaluates delta run encoding after MAX_RUN (64)", () => {
    // 64 ones followed by one zero in x-deltas; y-deltas all zero.
    const x1 = [...new Array<number>(64).fill(1), 0];
    const d1 = x1.flatMap((x) => [x, 0]);
    const gvar1 = encodeGvar([[{ support, deltas: d1, points: null }]], ["wght"]);
    const b1 = firstTupleBody(gvar1);
    // Expected: [0x3f, 1*64, 0x80 (1-zero run), 0x80|63 (64 zeros), 0x80 (1 zero)] = 65 + 1 + 2 = 68 bytes.
    assert.equal(b1.bodyLen, 68);
    assert.equal(b1.data[0], 0x3f);
    assert.equal(b1.data[65], 0x80);

    // 64 word-sized deltas (300) followed by one byte-sized delta (5) in x-deltas; y-deltas all zero.
    const x2 = [...new Array<number>(64).fill(300), 5];
    const d2 = x2.flatMap((x) => [x, 0]);
    const gvar2 = encodeGvar([[{ support, deltas: d2, points: null }]], ["wght"]);
    const b2 = firstTupleBody(gvar2);
    // Expected: [0x7f, 300*64 (128 bytes), 0x00, 0x05 (byte run), 0xbf, 0x80] = 129 + 2 + 2 = 133 bytes.
    assert.equal(b2.bodyLen, 133);
    assert.equal(b2.data[0], 0x7f);
    assert.equal(b2.data[129], 0x00);
    assert.equal(b2.data[130], 0x05);
  });

  it("round-trips a >255-point glyph through fontTools with IUP optimization", needsFontTools, () => {
    const p = variableProject(7);
    const n = 280;
    const makeNodes = (scale: number, tailShift: number) => {
      const nodes = [];
      for (let i = 0; i < n; i++) {
        // Long bottom edge (points 0..269) scales linearly so every point has a
        // non-zero delta that IUP can drop, leaving a >255 gap followed by a
        // cluster of kept points with small gaps.
        let x: number;
        let y: number;
        if (i < 270) {
          x = Math.round(i * 2 * (1 + scale));
          y = 0;
        } else {
          const k = i - 270;
          x = Math.round((540 - k * 54) * (1 + scale)) + (k % 2 === 0 ? tailShift : 0);
          y = Math.round((k < 5 ? k * 80 : (10 - k) * 80) * (1 + scale));
        }
        nodes.push({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 as const });
      }
      return nodes;
    };
    const baseContours = [{ closed: true, nodes: makeNodes(0, 0) }];
    const layers = Object.fromEntries(
      p.masters.slice(1).map((m) => {
        const scale = (m.location.wght - 400) / 1000;
        const tailShift = m.location.wght > 400 ? 25 : m.location.wght < 400 ? -15 : 0;
        return [m.id, { advanceWidth: 500, anchors: [], contours: [{ closed: true, nodes: makeNodes(scale, tailShift) }] }];
      })
    );
    p.glyphs.highpts = {
      name: "highpts",
      unicode: 0x007a,
      status: "draft",
      advanceWidth: 500,
      contours: baseContours,
      components: [],
      anchors: [],
      layers,
    };

    const { bytes } = compileVariableTTF(p, { optimizeDeltas: true });
    assert.deepEqual(validateFont(bytes).errors, []);

    const dir = mkdtempSync(join(tmpdir(), "ductus-gvar-pack-"));
    try {
      const vfPath = join(dir, "vf.ttf");
      const staticPath = join(dir, "bold.ttf");
      writeFileSync(vfPath, bytes);
      writeFileSync(staticPath, compileTTF(staticMaster(p, "black")).bytes);
      const script = `
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
vf = TTFont(sys.argv[1])
vars = vf["gvar"].variations["highpts"]
assert len(vars) > 0
assert any(None in v.coordinates for v in vars)
inst = instantiateVariableFont(vf, {"wght": 900, "wdth": 100})
static = TTFont(sys.argv[2])
gi = list(inst["glyf"]["highpts"].getCoordinates(inst["glyf"])[0])
gs = list(static["glyf"]["highpts"].getCoordinates(static["glyf"])[0])
assert max(max(abs(a[0] - b[0]), abs(a[1] - b[1])) for a, b in zip(gi, gs)) <= 1, (len(gi), len(gs))
print("HIGHPTS_OK")
`;
      const out = execFileSync("python3", ["-c", script, vfPath, staticPath], { encoding: "utf8" });
      assert.match(out, /HIGHPTS_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
