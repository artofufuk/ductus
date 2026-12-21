// Variable TrueType fonts: fvar, gvar, HVAR, MVAR and STAT from the project's
// masters, checked against fontTools varLib and HarfBuzz.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FontProject } from "@ductus/shared";
import { compileTTF, compileVariableTTF, IncompatibleMastersError, readSfntTables, VariationModel } from "../index.js";
import { needsFontTools, variableProject } from "./helpers.js";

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
