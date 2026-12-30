// Subsetting: closure over components and GSUB, pruning of kerning, marks
// and feature rules, in every output format. fontTools reads the fonts back.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import type { FontProject, GlyphAnchor } from "@ductus/shared";
import { compileFeaLayout, compileOTF, compileTTF, compileVariableTTF, encodeWoff2, readFont, subsetProject } from "../index.js";
import { FEA, glyph, needsFontTools, needsWoff2Reader, project, rect, sampleProject, variableProject } from "./helpers.js";

const anchor = (name: string, x: number, y: number): GlyphAnchor => ({ name, x, y });
const cps = (text: string) => [...text].map((c) => c.codePointAt(0)!);

/** sampleProject plus an `f_l` ligature, kerning classes and mark glyphs. */
function fullProject(): FontProject {
  const p = sampleProject();
  p.glyphs["f_l"] = glyph("f_l", null, [rect(0, 0, 300, 750)]);
  p.glyphs["a"] = { ...p.glyphs["a"], anchors: [anchor("top", 200, 520), anchor("bottom", 200, 0)] };
  p.glyphs["b"] = { ...p.glyphs["b"], anchors: [anchor("top", 205, 720)] };
  p.glyphs["acutecomb"] = glyph("acutecomb", 0x301, [rect(-100, 550, 50, 700)], {
    advanceWidth: 0,
    anchors: [anchor("_top", -20, 540), anchor("top", -10, 720)],
  });
  p.glyphs["dotbelowcomb"] = glyph("dotbelowcomb", 0x323, [rect(-60, -150, 20, -60)], { advanceWidth: 0, anchors: [anchor("_bottom", -20, -10)] });
  p.kerningClasses = { left: { "@MMK_L_A": ["A", "Adieresis"] }, right: { "@MMK_R_V": ["V", "O"] } };
  p.kerning = [
    { left: "A", right: "V", value: -60 },
    { left: "@MMK_L_A", right: "@MMK_R_V", value: -30 },
    { left: "f", right: "l", value: 15 },
  ];
  return p;
}
const FULL_FEA = FEA.replace("sub f i by fi;", "sub f i by fi;\n  sub f l by f_l;");

interface Dump {
  order: string[];
  cmap: Record<string, string>;
  gsub: [string[], string[]][];
  pairs: [string, string, number][];
  marks: { type: number; marks: string[]; bases: string[] }[];
  emptyLookups: number;
  emptyClasses: number;
}

/** fontTools' view: glyph order, cmap, every GSUB mapping, GPOS pairs and attachment coverages. */
const ORACLE = `
import json, sys
from fontTools.ttLib import TTFont
f = TTFont(sys.argv[1])
for tag in f.keys():
    f[tag]  # decompile everything
order = f.getGlyphOrder()
out = {"order": order, "cmap": {str(k): v for k, v in f.getBestCmap().items()}, "gsub": [], "pairs": [], "marks": [], "emptyLookups": 0, "emptyClasses": 0}
def subtables(lookup):
    for st in lookup.SubTable:
        yield (st.ExtSubTable, st.ExtensionLookupType) if lookup.LookupType in (7, 9) else (st, lookup.LookupType)
if "GSUB" in f:
    for lk in f["GSUB"].table.LookupList.Lookup:
        if not lk.SubTable: out["emptyLookups"] += 1
        for st, t in subtables(lk):
            if t == 1:
                if not st.mapping: out["emptyLookups"] += 1
                out["gsub"] += [[[a], [b]] for a, b in st.mapping.items()]
            elif t == 2: out["gsub"] += [[[a], list(b)] for a, b in st.mapping.items()]
            elif t == 3: out["gsub"] += [[[a], [x]] for a, alts in st.alternates.items() for x in alts]
            elif t == 4:
                if not st.ligatures: out["emptyLookups"] += 1
                out["gsub"] += [[[first] + l.Component, [l.LigGlyph]] for first, ls in st.ligatures.items() for l in ls]
if "GPOS" in f:
    for lk in f["GPOS"].table.LookupList.Lookup:
        if not lk.SubTable: out["emptyLookups"] += 1
        for st, t in subtables(lk):
            if t == 2 and st.Format == 1:
                cov = st.Coverage.glyphs
                if not cov: out["emptyLookups"] += 1
                for g, ps in zip(cov, st.PairSet):
                    for r in ps.PairValueRecord:
                        out["pairs"].append([g, r.SecondGlyph, getattr(r.Value1, "XAdvance", 0) or 0])
            elif t == 2 and st.Format == 2:
                cov = st.Coverage.glyphs
                if not cov: out["emptyLookups"] += 1
                c1 = st.ClassDef1.classDefs; c2 = st.ClassDef2.classDefs
                for g in cov:
                    for r in order:
                        if r not in c2: continue
                        v = st.Class1Record[c1.get(g, 0)].Class2Record[c2[r]].Value1
                        x = getattr(v, "XAdvance", 0) or 0
                        if x: out["pairs"].append([g, r, x])
                used = set(c2.values())
                if any(k not in used for k in range(1, st.Class2Count)): out["emptyClasses"] += 1
            elif t in (4, 6):
                m = (st.MarkCoverage if t == 4 else st.Mark1Coverage).glyphs
                b = (st.BaseCoverage if t == 4 else st.Mark2Coverage).glyphs
                if not m or not b: out["emptyLookups"] += 1
                out["marks"].append({"type": t, "marks": m, "bases": b})
print(json.dumps(out))
`;

function dump(bytes: Uint8Array, ext = "ttf"): Dump {
  const dir = mkdtempSync(join(tmpdir(), "ductus-subset-"));
  try {
    const path = join(dir, `font.${ext}`);
    writeFileSync(path, bytes);
    return JSON.parse(execFileSync("python3", ["-c", ORACLE, path], { encoding: "utf8" })) as Dump;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const brotli = (data: Uint8Array) =>
  brotliCompressSync(data, { params: { [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_FONT } });

/** Every glyph a GSUB or GPOS entry names is in the font, and cmap points only into it. */
function assertConsistent(d: Dump) {
  const order = new Set(d.order);
  for (const [i, o] of d.gsub) for (const g of [...i, ...o]) assert.ok(order.has(g), `GSUB names ${g}`);
  for (const [l, r] of d.pairs) assert.ok(order.has(l) && order.has(r));
  for (const g of Object.values(d.cmap)) assert.ok(order.has(g));
  assert.equal(d.emptyLookups, 0, "no empty lookups or coverages");
  assert.equal(d.emptyClasses, 0, "no empty classes");
}

describe("subsetProject", () => {
  it("keeps .notdef, space, requested glyphs and their components in source order", () => {
    const p = fullProject();
    const s = subsetProject(p, { codepoints: [0xc4] }, FULL_FEA);
    // i.loclTRK comes from GSUB (locl) on the component i.
    assert.deepEqual(s.report.glyphs, [".notdef", "space", "A", "i", "i.loclTRK", "Adieresis"]);
    assert.deepEqual(s.report.addedByClosure, ["A", "i", "i.loclTRK"]);
    assert.deepEqual(Object.keys(s.project.glyphs).sort(), ["A", "Adieresis", "i", "i.loclTRK"]);
    // Components keep no code point that was not asked for, as in fontTools' subsetter.
    assert.equal(s.project.glyphs["A"].unicode, null);
    assert.equal(s.project.glyphs["Adieresis"].unicode, 0xc4);
    const noFea = subsetProject(p, { codepoints: [0xc4], glyphs: ["A"] });
    assert.deepEqual(noFea.report.glyphs, [".notdef", "space", "A", "i", "Adieresis"]);
    assert.equal(noFea.project.glyphs["A"].unicode, 0x41, "a glyph asked for by name keeps its code point");
  });

  it("follows GSUB to a fixed point, ligatures only when every component is kept", () => {
    const p = fullProject();
    const fi = subsetProject(p, { codepoints: cps("fi") }, FULL_FEA).report.glyphs;
    assert.ok(fi.includes("fi") && fi.includes("f_f_i") && fi.includes("i.loclTRK"));
    assert.ok(!fi.includes("f_l"), "f_l needs l");
    // a -> b (calt), then a -> a.sc and b -> b.sc (smcp): two rounds.
    const a = subsetProject(p, { codepoints: cps("a") }, FULL_FEA).report.glyphs;
    assert.deepEqual(a, [".notdef", "space", "a", "a.sc", "b", "b.sc"]);
    const plain = subsetProject(p, { codepoints: cps("a"), keepFeatures: false }, FULL_FEA);
    assert.deepEqual(plain.report.glyphs, [".notdef", "space", "a"]);
    assert.equal(plain.features, undefined);
  });

  it("prunes kerning classes and pairs to the kept glyphs", () => {
    const s = subsetProject(fullProject(), { codepoints: cps("AO") }, FULL_FEA);
    assert.deepEqual(s.project.kerningClasses, { left: { "@MMK_L_A": ["A"] }, right: { "@MMK_R_V": ["O"] } });
    assert.deepEqual(s.project.kerning, [{ left: "@MMK_L_A", right: "@MMK_R_V", value: -30 }]);
  });

  it("reports unknown glyphs and unmapped code points, and throws when nothing is left", () => {
    const s = subsetProject(fullProject(), { codepoints: [0x41, 0x4e2d], glyphs: ["nope", "b.sc"] }, FULL_FEA);
    assert.deepEqual(s.report.unmappedCodepoints, [0x4e2d]);
    assert.deepEqual(s.report.unknownGlyphs, ["nope"]);
    assert.equal(s.warnings.length, 2);
    assert.ok(s.warnings[0].includes("U+4E2D"));
    assert.deepEqual(s.report.glyphs, [".notdef", "space", "A", "b.sc"]);
    assert.throws(() => subsetProject(fullProject(), { codepoints: [0x4e2d], glyphs: ["nope"] }), /none of the requested/);
    // Asking for nothing is not an error: the font keeps .notdef and space.
    assert.deepEqual(subsetProject(fullProject(), {}).report.glyphs, [".notdef", "space"]);
  });
});

describe("subset compile", () => {
  it("passes the subset report and warnings through compileTTF", () => {
    const { report } = compileTTF(fullProject(), { features: FULL_FEA, subset: { codepoints: cps("Az") } });
    assert.equal(report.glyphCount, 3);
    assert.deepEqual(report.subset?.unmappedCodepoints, [0x7a]);
    assert.ok(report.warnings.some((w) => w.includes("U+007A")));
    assert.ok(!report.warnings.some((w) => w.includes("not in the font")), "pruned rules are not warned about");
  });

  it("compiles TTF, OTF and WOFF2 that fontTools reads back consistently", needsWoff2Reader, () => {
    const p = fullProject();
    const subset = { codepoints: cps("Afi") };
    const ttf = compileTTF(p, { features: FULL_FEA, subset });
    const otf = compileOTF(p, { features: FULL_FEA, subset });
    const woff2 = encodeWoff2(ttf.bytes, brotli);
    const expected = ttf.report.subset!.glyphs;
    for (const [bytes, ext] of [[ttf.bytes, "ttf"], [otf.bytes, "otf"], [woff2, "woff2"]] as const) {
      const d = dump(bytes, ext);
      assert.deepEqual(d.order, expected, ext);
      assert.deepEqual(Object.keys(d.cmap).map(Number).sort((x, y) => x - y), [0x20, 0x41, 0x66, 0x69], ext);
      assertConsistent(d);
      const ligs = d.gsub.filter(([i]) => i.length > 1).map(([i, o]) => `${i.join(" ")}>${o[0]}`).sort();
      assert.deepEqual(ligs, ["f f i>f_f_i", "f i>fi"], ext);
      assert.ok(d.gsub.some(([i, o]) => i[0] === "i" && o[0] === "i.loclTRK"), ext);
      assert.ok(!d.pairs.some(([, r]) => r === "V"), ext);
    }
    assert.deepEqual(otf.report.subset, ttf.report.subset);
  });

  it("keeps class kerning for the kept glyphs and drops kerning to removed ones", needsFontTools, () => {
    const p = fullProject();
    const d = dump(compileTTF(p, { features: FULL_FEA, subset: { codepoints: cps("AOV") } }).bytes);
    assertConsistent(d);
    const pairs = d.pairs.map(([l, r, v]) => `${l} ${r} ${v}`).sort();
    // A V keeps its glyph pair; the class pair below it stays, shadowed by it.
    assert.deepEqual(pairs, ["A O -30", "A V -30", "A V -60"]);
    const onlyA = dump(compileTTF(p, { features: FULL_FEA, subset: { codepoints: cps("AO"), glyphs: ["f"] } }).bytes);
    assertConsistent(onlyA);
    assert.deepEqual(onlyA.pairs.map(([l, r, v]) => `${l} ${r} ${v}`), ["A O -30"]);
    // No right side left: no kerning lookup at all, and still a valid font.
    const none = dump(compileTTF(p, { features: FULL_FEA, subset: { codepoints: cps("A") } }).bytes);
    assertConsistent(none);
    assert.deepEqual(none.pairs, []);
  });

  it("prunes mark attachment to kept marks and bases without empty lookups", needsFontTools, () => {
    const p = fullProject();
    const withMark = dump(compileTTF(p, { subset: { codepoints: [0x61, 0x301], keepFeatures: false } }).bytes);
    assertConsistent(withMark);
    const mark = withMark.marks.filter((m) => m.type === 4);
    assert.deepEqual(mark.map((m) => [m.marks, m.bases]), [[["acutecomb"], ["a"]]]);
    assert.ok(!withMark.order.includes("dotbelowcomb"));
    const mkmk = withMark.marks.filter((m) => m.type === 6);
    assert.deepEqual(mkmk.map((m) => [m.marks, m.bases]), [[["acutecomb"], ["acutecomb"]]]);
    // Bases without any mark: no mark lookups at all.
    const noMark = dump(compileTTF(p, { subset: { codepoints: [0x61], keepFeatures: false } }).bytes);
    assertConsistent(noMark);
    assert.deepEqual(noMark.marks, []);
  });

  it("prunes glyph classes in feature code pair by pair", needsFontTools, () => {
    const p = project([
      glyph(".notdef", null, [rect(50, 0, 450, 700)]),
      glyph("a", 0x61, [rect(0, 0, 400, 500)]),
      glyph("b", 0x62, [rect(0, 0, 400, 500)]),
      glyph("c", 0x63, [rect(0, 0, 400, 500)]),
      glyph("a.sc", null, [rect(0, 0, 400, 400)]),
      glyph("b.sc", null, [rect(0, 0, 400, 400)]),
      glyph("c.sc", null, [rect(0, 0, 400, 400)]),
      glyph("c.alt", null, [rect(0, 0, 400, 450)]),
    ]);
    const fea = `
@LC = [a b c];
@SC = [a.sc b.sc c.sc];
feature smcp { sub @LC by @SC; } smcp;
feature salt { sub c from [c.alt c.sc]; } salt;
feature kern { pos @LC @LC -10; pos b c 5; } kern;
`;
    const { bytes, report } = compileTTF(p, { features: fea, includeKerning: false, subset: { codepoints: cps("ac") } });
    assert.deepEqual(report.subset?.glyphs, [".notdef", "space", "a", "c", "a.sc", "c.sc", "c.alt"]);
    assert.deepEqual(report.warnings, []);
    const d = dump(bytes);
    assertConsistent(d);
    const singles = d.gsub.map(([i, o]) => `${i[0]}>${o[0]}`).sort();
    assert.deepEqual(singles, ["a>a.sc", "c>c.alt", "c>c.sc", "c>c.sc"]);
    assert.deepEqual(d.pairs.map(([l, r, v]) => `${l} ${r} ${v}`).sort(), ["a a -10", "a c -10", "c a -10", "c c -10"]);
  });

  it("prunes feature code quietly: ligatures, contexts and mark filtering sets", () => {
    const ids = new Map(["a", "b", "f", "i", "fi", "acute"].map((n, i) => [n, i] as [string, number]));
    const fea = `
@MARKS = [acute grave];
feature liga { sub f [i l] by fi; sub f l by f_l; } liga;
feature calt { sub [a c]' b by b; sub c' b by a; } calt;
feature test { lookupflag UseMarkFilteringSet [grave]; sub a by b; } test;
`;
    const layout = compileFeaLayout(fea, ids, { omitGlyphs: ["c", "l", "f_l", "grave"] });
    assert.deepEqual(layout.unsupported, []);
    assert.deepEqual(layout.warnings, []);
    const subs = layout.substitutions.map((s) => `${s.input.join(",")}>${s.output.join(",")}`).sort();
    // f i -> fi (2,3 -> 4); a -> b inline from calt and from test (0 -> 1).
    assert.deepEqual(subs, ["0>1", "0>1", "2,3>4"]);
    // Without the subset the same source warns about the glyphs it does not know.
    assert.ok(compileFeaLayout(fea, ids).warnings.length > 0);
  });

  it("keeps each mark's own anchor when others of its class are left out", () => {
    const ids = new Map(["a", "acute", "tilde"].map((n, i) => [n, i] as [string, number]));
    const marks = ["grave", "acute", "dot", "tilde"].map((name, i) => [name, `markClass ${name} <anchor ${i * 10} ${500 + i}> @TOP;`] as const);
    const attach = "feature mark { pos base a <anchor 200 700> mark @TOP; } mark;";
    const source = (names: string[]) => `${marks.flatMap(([name, code]) => (names.includes(name) ? code : [])).join("\n")}\n${attach}`;
    const subset = compileFeaLayout(source(["grave", "acute", "dot", "tilde"]), ids, { omitGlyphs: ["grave", "dot"], positioningFromData: [] });
    const direct = compileFeaLayout(source(["acute", "tilde"]), ids, { positioningFromData: [] });
    assert.equal(direct.gposLookups, 1);
    assert.deepEqual(subset.warnings, []);
    assert.deepEqual(subset.gpos.encode((index) => index), direct.gpos.encode((index) => index));
  });

  it("finds a character by any of the code points of the space glyph", () => {
    const p = project([glyph("space", 0x20, [], { unicodes: [0xa0] }), glyph("A", 0x41, [rect(0, 0, 500, 700)])]);
    assert.deepEqual(compileTTF(p, { subset: { codepoints: [0xa0] } }).report.subset?.glyphs, [".notdef", "space"]);
  });

  it("keeps smart part extremes and prunes per-master kerning", () => {
    const p = project([
      glyph("A", 0x41, [], { components: [{ baseGlyph: "_part.arch", xOffset: 0, yOffset: 0, smart: { Width: 0.5 } }] }),
      glyph("B", 0x42, [rect(0, 0, 500, 700)]),
      glyph("_part.arch", null, [rect(0, 0, 100, 100)]),
      glyph("_part.arch.Width", null, [rect(0, 0, 200, 100)]),
    ]);
    p.masters = [
      { id: "r", name: "Regular", location: {}, metrics: p.metrics, kerning: [{ left: "A", right: "B", value: -30 }] },
    ];
    const result = subsetProject(p, { codepoints: [0x41] });
    assert.ok(result.project.glyphs["_part.arch.Width"]);
    assert.deepEqual(result.project.masters[0].kerning, []);
  });

  it("compiles a subset variable TTF that fontTools reads back", needsWoff2Reader, () => {
    const p = variableProject(7);
    const { bytes, report } = compileVariableTTF(p, { subset: { codepoints: [0x41] } });
    assert.deepEqual(report.subset?.glyphs, [".notdef", "space", "g0", "comp"].filter((n) => report.subset!.glyphs.includes(n)));
    assert.ok(report.subset!.glyphs.includes("comp") && report.subset!.glyphs.includes("g0"));
    const d = dump(bytes);
    assert.deepEqual(d.order, report.subset!.glyphs);
    assertConsistent(d);
    assert.deepEqual(Object.keys(d.cmap).map(Number).sort((x, y) => x - y), [0x20, 0x41]);
    const woff2 = dump(encodeWoff2(bytes, brotli), "woff2");
    assert.deepEqual(woff2.order, d.order);
  });

  it("keeps the forms that are named after a sequence, and no sequence of a character that is not there", () => {
    const p = project([glyph("uni845B", 0x845b, [rect(0, 0, 900, 700)]), glyph("uni845B_uE0101", null, [rect(0, 0, 800, 700)]), glyph("uni4E00", 0x4e00, [rect(0, 0, 900, 100)])]);
    p.kerning = [];
    p.variationSequences = [{ base: 0x845b, selector: 0xe0100 }, { base: 0x5555, selector: 0xe0100 }];
    const { bytes } = compileTTF(p, { subset: { codepoints: [0x845b] } });
    const back = readFont(bytes).project;
    assert.deepEqual(back.glyphOrder, [".notdef", "space", "uni845B", "uni845B_uE0101"]);
    assert.deepEqual(back.variationSequences, [{ base: 0x845b, selector: 0xe0100 }, { base: 0x845b, selector: 0xe0101, glyph: "uni845B_uE0101" }]);
    const whole = compileTTF(p);
    assert.ok(!readFont(whole.bytes).project.variationSequences?.some(({ base }) => base === 0x5555));
    assert.ok(whole.report.warnings.some((warning) => warning.includes("U+5555")));
  });

  it("keeps variation sequence targets when their base character is kept", () => {
    const p = project([
      glyph("uni845B", 0x845b, [rect(0, 0, 500, 700)]),
      glyph("uni845B.v1", null, [rect(0, 0, 520, 720)]),
      glyph("other", 0x4e00, [rect(0, 0, 500, 700)]),
      glyph("other.v1", null, [rect(0, 0, 500, 700)]),
    ]);
    p.variationSequences = [
      { base: 0x845b, selector: 0xe0100 },
      { base: 0x845b, selector: 0xe0101, glyph: "uni845B.v1" },
      { base: 0x4e00, selector: 0xe0101, glyph: "other.v1" },
    ];
    const sub = subsetProject(p, { codepoints: [0x845b] });
    assert.ok(sub.project.glyphs["uni845B.v1"]);
    assert.equal(sub.project.glyphs["other.v1"], undefined);
    assert.deepEqual(sub.project.variationSequences, [
      { base: 0x845b, selector: 0xe0100 },
      { base: 0x845b, selector: 0xe0101, glyph: "uni845B.v1" },
    ]);
  });
});
