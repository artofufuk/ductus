// Variable TrueType fonts: fvar, gvar, HVAR and STAT from the project's
// masters, checked against fontTools varLib and HarfBuzz.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FontProject, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import { compileTTF, compileVariableTTF, IncompatibleMastersError, readSfntTables, VariationModel } from "../index.js";
import { ellipse, glyph, needsFontTools, project, rect, rng } from "./helpers.js";

function reversed(c: GlyphContour): GlyphContour {
  return { ...c, nodes: c.nodes.slice().reverse().map((n) => ({ ...n, inX: n.outX, inY: n.outY, outX: n.inX, outY: n.inY })) };
}

/** A two-axis project: masters at both ends of wght, the low end of wdth, a corner and an intermediate. */
function variableProject(seed: number): FontProject {
  const r = rng(seed);
  const p = project([]);
  p.axes = [
    { tag: "wght", name: "Weight", min: 100, default: 400, max: 900 },
    { tag: "wdth", name: "Width", min: 75, default: 100, max: 100 },
  ];
  const metrics = p.metrics;
  p.masters = [
    { id: "regular", name: "Regular", location: { wght: 400, wdth: 100 }, metrics },
    { id: "thin", name: "Thin", location: { wght: 100, wdth: 100 }, metrics },
    { id: "black", name: "Black", location: { wght: 900, wdth: 100 }, metrics },
    { id: "semibold", name: "SemiBold", location: { wght: 600, wdth: 100 }, metrics },
    { id: "cond", name: "Condensed", location: { wght: 400, wdth: 75 }, metrics },
    { id: "condblack", name: "Condensed Black", location: { wght: 900, wdth: 75 }, metrics },
  ];
  p.instances = [
    { name: "Thin", location: { wght: 100 } },
    { name: "Regular", location: { wght: 400 } },
    { name: "Black", location: { wght: 900 } },
    { name: "Condensed", location: { wdth: 75 } },
    { name: "Condensed Black", location: { wght: 900, wdth: 75 } },
  ];
  const jitter = (v: number, k: number) => v + Math.round((r() - 0.5) * k);
  const glyphs: GlyphData[] = [];
  for (let n = 0; n < 12; n++) {
    const shape = (k: number): GlyphLayer => ({
      advanceWidth: jitter(500 + n * 10, 2 * k),
      anchors: [],
      contours: [
        ellipse(jitter(250, k), jitter(300, k), jitter(200, k), jitter(280, k)),
        reversed(ellipse(jitter(250, k), jitter(300, k), jitter(110, k), jitter(180, k))),
        rect(jitter(40, k), jitter(-100, k), jitter(120, k), jitter(0, k)),
      ],
    });
    const def = shape(0);
    const layers: Record<string, GlyphLayer> = {};
    for (const m of p.masters.slice(1)) layers[m.id] = shape(80);
    glyphs.push(glyph(`g${n}`, 0x61 + n, def.contours, { advanceWidth: def.advanceWidth, layers }));
  }
  // A composite whose component offsets vary, and one whose advance alone varies.
  const compLayers: Record<string, GlyphLayer> = {};
  for (const m of p.masters.slice(1)) {
    compLayers[m.id] = { advanceWidth: jitter(700, 100), anchors: [], contours: [], components: [{ baseGlyph: "g0", xOffset: jitter(0, 60), yOffset: jitter(200, 60) }] };
  }
  glyphs.push(glyph("comp", 0x41, [], { advanceWidth: 700, components: [{ baseGlyph: "g0", xOffset: 0, yOffset: 200 }], layers: compLayers }));
  const spaceLayers: Record<string, GlyphLayer> = {};
  for (const m of p.masters.slice(1)) spaceLayers[m.id] = { advanceWidth: jitter(250, 100), anchors: [], contours: [] };
  glyphs.push(glyph("space", 0x20, [], { advanceWidth: 250, layers: spaceLayers }));
  p.glyphs = Object.fromEntries(glyphs.map((g) => [g.name, g]));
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
  it("writes fvar, gvar, HVAR and STAT, and names the axes and instances", () => {
    const { bytes, report } = compileVariableTTF(variableProject(1));
    assert.equal(report.axes, 2);
    assert.equal(report.masters, 6);
    assert.equal(report.instances, 5);
    assert.equal(report.variedGlyphs, 14);
    const tags = readSfntTables(bytes).tables.map((t) => t.tag);
    for (const tag of ["fvar", "gvar", "HVAR", "STAT", "glyf", "name"]) assert.ok(tags.includes(tag), tag);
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
    assert.equal(report.variedGlyphs, 14);
  });

  it("reproduces each master's outlines at its location", needsFontTools, () => {
    const p = variableProject(21);
    const dir = mkdtempSync(join(tmpdir(), "ductus-vf-masters-"));
    try {
      writeFileSync(join(dir, "vf.ttf"), compileVariableTTF(p).bytes);
      // Each master on its own, compiled as a static font.
      for (const m of p.masters) {
        const single: FontProject = {
          ...p,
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

  it("writes the deltas fontTools varLib writes for the same masters", needsFontTools, () => {
    const dir = mkdtempSync(join(tmpdir(), "ductus-vf-"));
    try {
      for (const seed of [11, 12, 13]) {
        const p = variableProject(seed);
        if (seed === 13) delete p.glyphs.g5.layers!.semibold; // sparse: varLib leaves the master out too
        writeFileSync(join(dir, `vf${seed}.ttf`), compileVariableTTF(p).bytes);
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
    # Masters as fontTools sees them: our font instanced at each master location.
    doc = DesignSpaceDocument()
    for tag, name, lo, df, hi in (("wght", "Weight", 100, 400, 900), ("wdth", "Width", 75, 100, 100)):
        a = AxisDescriptor(); a.tag = tag; a.name = name; a.minimum = lo; a.default = df; a.maximum = hi
        doc.addAxis(a)
    for i, (w, wd) in enumerate(MASTERS):
        inst = instantiateVariableFont(TTFont(path), {"wght": w, "wdth": wd})
        if seed == 13 and (w, wd) == (600, 100):
            inst["glyf"]["g5"].numberOfContours = 0  # empty: varLib treats it as missing
            inst["glyf"]["g5"].coordinates = []
            inst["glyf"]["g5"].endPtsOfContours = []
            inst["glyf"]["g5"].flags = []
        mp = os.path.join(d, "m%d_%d.ttf" % (seed, i))
        inst.save(mp)
        s = SourceDescriptor(); s.path = mp; s.location = {"Weight": w, "Width": wd}
        doc.addSource(s)
    theirs, _, _ = build(doc, optimize=False)
    buf = io.BytesIO()
    theirs.save(buf)  # store region coordinates as F2Dot14, as ours are
    buf.seek(0)
    theirs = TTFont(buf)
    for g in ours.getGlyphOrder():
        a = ours["gvar"].variations.get(g, [])
        b = theirs["gvar"].variations.get(g, [])
        key = lambda v: sorted(v.axes.items())
        a = sorted(((key(v), list(v.coordinates)) for v in a))
        b = sorted(((key(v), list(v.coordinates)) for v in b))
        assert a == b, (seed, g, a, b)
    # Instances anywhere in the design space agree, outlines and advances.
    rnd = random.Random(seed)
    for _ in range(25):
        loc = {"wght": rnd.uniform(100, 900), "wdth": rnd.uniform(75, 100)}
        x = instantiateVariableFont(TTFont(path), loc)
        y = instantiateVariableFont(theirs, loc, inplace=False)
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
