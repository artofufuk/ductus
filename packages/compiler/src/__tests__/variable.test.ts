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
import { glyph, needsFontTools, needsHarfBuzz, project, rect, variableProject } from "./helpers.js";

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

  it("writes STAT v1.2 with defaults, style linking, format 4, name ID 25, and unique fvar PostScript names", () => {
    const p = variableProject(7);
    p.familyName = "My Test-Font!";
    p.styleName = "Regular";
    p.instances = [
      { name: "Regular", location: { wght: 400, wdth: 100 } },
      { name: "Medium", location: { wght: 500, wdth: 100 } },
      { name: "Bold", location: { wght: 700, wdth: 100 } },
      { name: "Condensed", location: { wght: 400, wdth: 75 } },
      { name: "Condensed Bold", location: { wght: 700, wdth: 75 } },
      { name: "Hairline Display", location: { wght: 100, wdth: 75 } },
      { name: "Custom", postscriptName: "Explicit-PS", location: { wght: 600, wdth: 85 } },
    ];
    const { bytes, report } = compileVariableTTF(p);
    assert.deepEqual([report.validation?.ok, report.validation?.errors ?? []], [true, []]);
    const tables = new Map(readSfntTables(bytes).tables.map((t) => [t.tag, t.data]));
    const nameData = tables.get("name")!;
    const nv = new DataView(nameData.buffer, nameData.byteOffset, nameData.byteLength);
    const nameCount = nv.getUint16(2);
    const storage = nv.getUint16(4);
    const decoded = new Map<number, string>();
    for (let i = 0; i < nameCount; i++) {
      const rec = 6 + i * 12;
      const id = nv.getUint16(rec + 6);
      assert.ok(!decoded.has(id), `duplicate nameID ${id}`);
      const len = nv.getUint16(rec + 8);
      const off = nv.getUint16(rec + 10);
      let s = "";
      for (let c = 0; c < len; c += 2) s += String.fromCharCode(nv.getUint16(storage + off + c));
      decoded.set(id, s);
    }
    assert.equal(decoded.get(25), "MyTestFont");

    const fvarData = tables.get("fvar")!;
    const fv = new DataView(fvarData.buffer, fvarData.byteOffset, fvarData.byteLength);
    const axesAt = fv.getUint16(4);
    const axisCount = fv.getUint16(8);
    const instCount = fv.getUint16(12);
    const instSize = fv.getUint16(14);
    const psNames = new Set<string>();
    for (let i = 0; i < instCount; i++) {
      const psId = fv.getUint16(axesAt + axisCount * 20 + i * instSize + 4 + axisCount * 4);
      assert.ok(psId >= 256 && psId !== 0xffff, `instance ${i} missing PostScript nameID`);
      const ps = decoded.get(psId)!;
      assert.ok(ps.length <= 63 && /^[A-Za-z0-9_-]+$/.test(ps), ps);
      assert.ok(!psNames.has(ps), `duplicate PS name ${ps}`);
      psNames.add(ps);
    }
    assert.ok(psNames.has("Explicit-PS"));

    const statData = tables.get("STAT")!;
    const sv = new DataView(statData.buffer, statData.byteOffset, statData.byteLength);
    assert.equal(sv.getUint16(0), 1);
    assert.equal(sv.getUint16(2), 2); // version 1.2
    const valCount = sv.getUint16(12);
    const offsetsAt = sv.getUint32(14);
    const values: { format: number; axis?: number; val?: number; linked?: number; flags: number; name: string }[] = [];
    for (let i = 0; i < valCount; i++) {
      const at = offsetsAt + sv.getUint16(offsetsAt + i * 2);
      const format = sv.getUint16(at);
      if (format === 1) values.push({ format, axis: sv.getUint16(at + 2), flags: sv.getUint16(at + 4), name: decoded.get(sv.getUint16(at + 6))!, val: sv.getInt32(at + 8) / 65536 });
      else if (format === 3) values.push({ format, axis: sv.getUint16(at + 2), flags: sv.getUint16(at + 4), name: decoded.get(sv.getUint16(at + 6))!, val: sv.getInt32(at + 8) / 65536, linked: sv.getInt32(at + 12) / 65536 });
      else if (format === 4) values.push({ format, flags: sv.getUint16(at + 4), name: decoded.get(sv.getUint16(at + 6))! });
    }
    assert.ok(values.some((v) => v.format === 3 && v.val === 400 && v.linked === 700 && (v.flags & 2) !== 0));
    assert.ok(values.some((v) => v.format === 1 && v.axis === 0 && v.val === 100 && v.name === "Normal" && (v.flags & 2) !== 0));
    assert.ok(values.some((v) => v.format === 4 && v.name === "Hairline Display"));
  });

  it("gives the styles the names that a program puts together from STAT", needsFontTools, () => {
    const styles: [string, number, number][] = [["Light", 300, 100], ["Regular", 400, 100], ["Bold", 700, 100], ["Condensed", 300, 75], ["Condensed Bold", 700, 75]];
    const p = project([glyph("A", 0x41, [rect(0, 0, 400, 500)], { layers: Object.fromEntries(["bold", "narrow"].map((id) => [id, { advanceWidth: 520, contours: [rect(0, 0, 420, 500)], anchors: [] }])) })]);
    p.kerning = [];
    // A family that is called as one of its axes, and a default style that is not the Regular
    p.familyName = "Weight";
    p.styleName = "Light";
    p.axes = [{ tag: "wght", name: "Weight", min: 300, default: 300, max: 700 }, { tag: "wdth", name: "Width", min: 75, default: 100, max: 100 }];
    p.masters = [["light", 300, 100], ["bold", 700, 100], ["narrow", 300, 75]].map(([id, wght, wdth]) => ({ id: id as string, name: id as string, location: { wght: wght as number, wdth: wdth as number }, metrics: p.metrics }));
    p.instances = styles.map(([name, wght, wdth]) => ({ name, location: { wght, wdth } }));
    const dir = mkdtempSync(join(tmpdir(), "ductus-stat-"));
    try {
      writeFileSync(join(dir, "font.ttf"), compileVariableTTF(p).bytes);
      const script = `
import sys, json
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
font = TTFont(sys.argv[1])
ids = [axis.axisNameID for axis in font["fvar"].axes] + [axis.AxisNameID for axis in font["STAT"].table.DesignAxisRecord.Axis]
names = []
for style in font["fvar"].instances:
    name = instancer.instantiateVariableFont(TTFont(sys.argv[1]), style.coordinates, updateFontNames=True)["name"]
    names.append(name.getDebugName(17) or name.getDebugName(2))
print(json.dumps([min(ids), names]))`;
      const [lowest, names] = JSON.parse(execFileSync("python3", ["-c", script, join(dir, "font.ttf")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })) as [number, string[]];
      assert.ok(lowest > 255, `axis name ${lowest}`);
      assert.deepEqual(names, ["Light", "Regular", "Bold", "Condensed Light", "Condensed Bold"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("adds a STAT-only ital axis for italic variable fonts", () => {
    const p = variableProject(8);
    p.styleName = "Italic";
    p.metrics = { ...p.metrics, italicAngle: -12 };
    p.masters = p.masters.map((m) => ({ ...m, metrics: { ...m.metrics, italicAngle: -12 } }));
    const { bytes, report } = compileVariableTTF(p);
    assert.equal(report.validation?.ok, true);
    const stat = readSfntTables(bytes).tables.find((t) => t.tag === "STAT")!.data;
    const sv = new DataView(stat.buffer, stat.byteOffset, stat.byteLength);
    const axisCount = sv.getUint16(6);
    assert.equal(axisCount, p.axes.length + 1);
    const lastAxis = sv.getUint32(8) + (axisCount - 1) * 8;
    const tag = String.fromCharCode(stat[lastAxis], stat[lastAxis + 1], stat[lastAxis + 2], stat[lastAxis + 3]);
    assert.equal(tag, "ital");
  });

  it("enumerates project glyphs a constant number of times when autohinting variable TTFs", () => {
    const countEnumerations = (glyphCount: number): number => {
      const base = variableProject(12);
      const glyphs: Record<string, (typeof base.glyphs)[string]> = {};
      const m1 = base.masters[1].id;
      const m2 = base.masters[2].id;
      for (let i = 0; i < glyphCount; i++) {
        const name = `g${i}`;
        glyphs[name] = {
          ...glyph(name, 0x41 + i, [rect(20, 0, 420, 700)]),
          layers: {
            [m1]: { advanceWidth: 460, contours: [rect(30, 0, 410, 700)], anchors: [], components: [] },
            [m2]: { advanceWidth: 560, contours: [rect(10, 0, 500, 700)], anchors: [], components: [] },
          },
        };
      }
      let enumerations = 0;
      const tracked = new Proxy(glyphs, {
        ownKeys(target) {
          enumerations++;
          return Reflect.ownKeys(target);
        },
      });
      const result = compileVariableTTF({ ...base, glyphs: tracked }, { autohint: true });
      assert.equal(result.report.validation?.ok, true);
      return enumerations;
    };

    const small = countEnumerations(50);
    const large = countEnumerations(200);
    assert.equal(large, small, `expected constant glyph enumerations regardless of N, got ${small} (50) vs ${large} (200)`);
    assert.ok(large <= 20, `unexpectedly high glyph enumeration count: ${large}`);
  });
});
