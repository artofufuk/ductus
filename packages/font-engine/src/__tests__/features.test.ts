/** Generated feature code, compiled with fontTools feaLib. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { generateFeatures, instantiateProject, setUnitsPerEm } from "../index.js";
import { evaluateFeatureScalars } from "../interpolation/instance.js";
import { makeBaseProject, makeGlyph, needsFontTools, rectCCW } from "./helpers.js";

const execFileAsync = promisify(execFile);

describe("generateFeatures single substitutions", () => {
  it("substitutes a glyph at most once per lookup and prefers an explicit .c2sc glyph", () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      A: makeGlyph("A", 0x41, 600, box),
      B: makeGlyph("B", 0x42, 600, box),
      a: makeGlyph("a", 0x61, 500, box),
      b: makeGlyph("b", 0x62, 500, box),
      "a.sc": makeGlyph("a.sc", null, 500, box),
      "a.smcp": makeGlyph("a.smcp", null, 500, box),
      "b.sc": makeGlyph("b.sc", null, 500, box),
      "A.c2sc": makeGlyph("A.c2sc", null, 500, box)
    });
    const fea = generateFeatures(project);

    const c2sc = /feature c2sc \{([\s\S]*?)\} c2sc;/.exec(fea);
    assert.ok(c2sc, fea);
    assert.match(c2sc[1], /sub A by A\.c2sc;/);
    assert.doesNotMatch(c2sc[1], /sub A by a\./);
    assert.match(c2sc[1], /sub B by b\.sc;/);

    // Within one feature and one script or language section, no glyph is the
    // input of two single substitutions (feaLib rejects such a file).
    for (const block of fea.matchAll(/feature (\w+) \{([\s\S]*?)\} \1;/g)) {
      let seen = new Set<string>();
      for (const raw of block[2].split("\n")) {
        const line = raw.trim();
        if (/^(script|language) /.test(line)) seen = new Set<string>();
        const m = /^sub (\S+) by \S+;$/.exec(line);
        if (!m) continue;
        assert.ok(!seen.has(m[1]), `${block[1]}: ${m[1]} substituted twice`);
        seen.add(m[1]);
      }
    }
  });
});

describe("OpenType FEA generation + fontTools.feaLib validation", () => {
  it("generates complete FEA that compiles cleanly with fontTools.feaLib", needsFontTools, async () => {
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, [rectCCW(50, 0, 450, 700)]),
      space: makeGlyph("space", 0x20, 250, []),
      A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)], {
        anchors: [{ name: "top", x: 300, y: 720 }]
      }),
      V: makeGlyph("V", 0x56, 600, [rectCCW(50, 0, 550, 700)]),
      f: makeGlyph("f", 0x66, 350, [rectCCW(40, 0, 310, 700)]),
      i: makeGlyph("i", 0x69, 250, [rectCCW(60, 0, 190, 500)]),
      "i.loclTRK": makeGlyph("i.loclTRK", null, 250, [rectCCW(60, 0, 190, 500)]),
      fi: makeGlyph("fi", 0xfb01, 550, [rectCCW(40, 0, 510, 700)]),
      a: makeGlyph("a", 0x61, 500, [rectCCW(40, 0, 460, 500)]),
      "a.smcp": makeGlyph("a.smcp", null, 520, [rectCCW(40, 0, 480, 540)]),
      "a.ss01": makeGlyph("a.ss01", null, 500, [rectCCW(40, 0, 460, 500)]),
      zero: makeGlyph("zero", 0x30, 550, [rectCCW(50, 0, 500, 700)]),
      "zero.zero": makeGlyph("zero.zero", null, 550, [rectCCW(50, 0, 500, 700)]),
      acutecomb: makeGlyph("acutecomb", 0x0301, 0, [rectCCW(0, 740, 120, 840)], {
        anchors: [{ name: "_top", x: 60, y: 720 }]
      })
    });

    project.kerningClasses = {
      left: { "@MMK_L_A": ["A"] },
      right: { "@MMK_R_V": ["V"] }
    };
    project.kerning = [
      { left: "@MMK_L_A", right: "@MMK_R_V", value: -60 },
      { left: "A", right: "V", value: -75 }
    ];
    project.features = [
      {
        tag: "salt",
        title: "Stylistic Alternates",
        enabled: true,
        autoGenerate: false,
        code: "sub a by a.ss01;"
      }
    ];

    const fea = generateFeatures(project);
    assert.ok(fea.includes("languagesystem latn TRK;"));
    assert.ok(fea.includes("feature locl {"));
    assert.ok(fea.includes("feature liga {"));
    assert.ok(fea.includes("feature smcp {"));
    assert.ok(fea.includes("feature ss01 {"));
    assert.ok(fea.includes("feature zero {"));
    assert.ok(fea.includes("feature mark {"));
    assert.ok(fea.includes("feature kern {"));
    assert.ok(fea.includes("feature salt {"));

    const glyphNames = Object.keys(project.glyphs);
    const pyCheck = `
import sys, json
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

glyphs = json.loads(sys.argv[1])
fea_text = sys.argv[2]
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder(glyphs)
fb.setupCharacterMap({})
fb.setupGlyf({g: TTGlyphPen(None).glyph() for g in glyphs})
fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
fb.setupHorizontalHeader(ascent=800, descent=-200)
fb.setupNameTable({"familyName": "T", "styleName": "R"})
fb.setupOS2()
fb.setupPost()
fb.setupMaxp()
addOpenTypeFeaturesFromString(fb.font, fea_text)
assert "GSUB" in fb.font
assert "GPOS" in fb.font
print("FEA_OK")
`;
    const { stdout } = await execFileAsync("python3", [
      "-c",
      pyCheck,
      JSON.stringify(glyphNames),
      fea
    ]);
    assert.ok(stdout.includes("FEA_OK"));
  });

  it("emits pos ligature rules for numbered ligature anchors with null placeholders", () => {
    const project = makeBaseProject({
      acutecomb: { ...makeGlyph("acutecomb", 0x0301, 0, []), anchors: [{ name: "_top", x: 0, y: 500 }] },
      f_i: { ...makeGlyph("f_i", null, 400, []), anchors: [{ name: "top_1", x: 100, y: 710 }, { name: "top_2", x: 300, y: 710 }] },
      "lam_alef-ar": { ...makeGlyph("lam_alef-ar", null, 500, []), anchors: [{ name: "top_2", x: 380, y: 720 }] },
    });
    const fea = generateFeatures(project);
    assert.ok(fea.includes("pos ligature f_i <anchor 100 710> mark @MC_top ligComponent <anchor 300 710> mark @MC_top;"), fea);
    assert.ok(fea.includes("pos ligature lam_alef-ar <anchor NULL> ligComponent <anchor 380 720> mark @MC_top;"), fea);
  });

  it("generates Arabic and Syriac joining, rlig, and curs features without affecting Latin", () => {
    const project = makeBaseProject({
      a: makeGlyph("a", 0x61, 500, []),
      "a.fina": makeGlyph("a.fina", null, 500, []),
      "beh-ar": { ...makeGlyph("beh-ar", 0x0628, 600, []), anchors: [{ name: "entry", x: 550, y: 50 }, { name: "exit", x: 50, y: 0 }] },
      "beh-ar.isol": makeGlyph("beh-ar.isol", null, 600, []),
      "beh-ar.init": makeGlyph("beh-ar.init", null, 500, []),
      "beh-ar.medi": makeGlyph("beh-ar.medi", null, 400, []),
      "beh-ar.fina": makeGlyph("beh-ar.fina", null, 550, []),
      "lam-ar": makeGlyph("lam-ar", 0x0644, 500, []),
      "lam-ar.init": makeGlyph("lam-ar.init", null, 400, []),
      "lam-ar.medi": makeGlyph("lam-ar.medi", null, 400, []),
      "alef-ar": makeGlyph("alef-ar", 0x0627, 300, []),
      "alef-ar.fina": makeGlyph("alef-ar.fina", null, 300, []),
      "lam_alef-ar": makeGlyph("lam_alef-ar", null, 600, []),
      "lam_alef-ar.fina": makeGlyph("lam_alef-ar.fina", null, 600, []),
      "uni0633": makeGlyph("uni0633", 0x0633, 700, []),
      "uni0633.init": makeGlyph("uni0633.init", null, 600, []),
      "alaph-syr": makeGlyph("alaph-syr", 0x0710, 400, []),
      "alaph-syr.fin2": makeGlyph("alaph-syr.fin2", null, 400, []),
      "alaph-syr.fin3": makeGlyph("alaph-syr.fin3", null, 400, []),
      "alaph-syr.med2": makeGlyph("alaph-syr.med2", null, 400, []),
    });
    const fea = generateFeatures(project);
    assert.ok(fea.includes("languagesystem arab dflt;"), fea);
    assert.ok(fea.includes("languagesystem syrc dflt;"), fea);
    assert.ok(fea.includes("sub beh-ar by beh-ar.isol;"), fea);
    assert.ok(fea.includes("sub beh-ar by beh-ar.init;"), fea);
    assert.ok(fea.includes("sub beh-ar by beh-ar.medi;"), fea);
    assert.ok(fea.includes("sub beh-ar by beh-ar.fina;"), fea);
    assert.ok(fea.includes("sub uni0633 by uni0633.init;"), fea);
    assert.ok(!fea.includes("sub a by a.fina;"), "Latin a.fina must not join fina");
    assert.ok(fea.includes("sub alaph-syr by alaph-syr.fin2;"), fea);
    assert.ok(fea.includes("sub alaph-syr by alaph-syr.fin3;"), fea);
    assert.ok(fea.includes("sub alaph-syr by alaph-syr.med2;"), fea);
    assert.ok(fea.includes("sub lam-ar.init alef-ar.fina by lam_alef-ar;"), fea);
    assert.ok(fea.includes("sub lam-ar.medi alef-ar.fina by lam_alef-ar.fina;"), fea);
    assert.ok(fea.includes("lookupflag RightToLeft IgnoreMarks;"), fea);
    assert.ok(fea.includes("pos cursive beh-ar <anchor 550 50> <anchor 50 0>;"), fea);

    // Verify OpenType shaping feature order: isol < fina < medi < init < rlig.
    const idx = (tag: string) => fea.indexOf(`feature ${tag} {`);
    assert.ok(idx("isol") > 0 && idx("isol") < idx("fina") && idx("fina") < idx("medi") && idx("medi") < idx("init") && idx("init") < idx("rlig"), fea);
  });

  it("generates multi-axis conditional forms and matches static instances", () => {
    const project = makeBaseProject({
      A: makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 500, 700)]),
      "A.wght600": makeGlyph("A.wght600", null, 650, [rectCCW(0, 0, 550, 700)]),
      "A.wght600.wdth120": makeGlyph("A.wght600.wdth120", null, 720, [rectCCW(0, 0, 620, 700)]),
      a: makeGlyph("a", 0x61, 500, [rectCCW(0, 0, 400, 500)]),
      "a.wdth120": makeGlyph("a.wdth120", null, 600, [rectCCW(0, 0, 500, 500)]),
    });
    project.axes = [
      { tag: "wght", name: "Weight", min: 400, default: 400, max: 800 },
      { tag: "wdth", name: "Width", min: 100, default: 100, max: 150 },
    ];
    project.masters = [
      { id: "r", name: "Regular", location: { wght: 400, wdth: 100 }, metrics: project.metrics },
      { id: "b", name: "Bold", location: { wght: 800, wdth: 100 }, metrics: project.metrics },
    ];
    const fea = generateFeatures(project);
    assert.ok(fea.includes("conditionset from_wdth_120_wght_600 {"), fea);
    assert.ok(fea.includes("sub A by A.wght600.wdth120;"), fea);
    assert.ok(fea.includes("sub A by A.wght600;"), fea);
    assert.ok(fea.includes("sub a by a.wdth120;"), fea);

    // Static instance parity across the 2-axis grid.
    const inst = (wght: number, wdth: number) => instantiateProject(project, { wght, wdth });
    assert.equal(inst(400, 100).glyphs.A.advanceWidth, 600);
    assert.equal(inst(400, 100).glyphs.a.advanceWidth, 500);
    assert.equal(inst(700, 100).glyphs.A.advanceWidth, 650);
    assert.equal(inst(700, 100).glyphs.a.advanceWidth, 500);
    assert.equal(inst(400, 150).glyphs.A.advanceWidth, 600);
    assert.equal(inst(400, 150).glyphs.a.advanceWidth, 600);
    assert.equal(inst(700, 150).glyphs.A.advanceWidth, 720);
    assert.equal(inst(700, 150).glyphs.a.advanceWidth, 600);
  });

  it("gives a static instance what the variable font shows, in composites and kerning too", () => {
    const letters = (extra: Record<string, ReturnType<typeof makeGlyph>> = {}) => {
      const project = makeBaseProject({
        A: makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 500, 700)]),
        "A.wght600": makeGlyph("A.wght600", null, 650, [rectCCW(0, 0, 550, 700)]),
        Aacute: { ...makeGlyph("Aacute", 0xc1, 600, []), components: [{ baseGlyph: "A", xOffset: 0, yOffset: 0 }] },
        V: makeGlyph("V", 0x56, 600, [rectCCW(0, 0, 500, 700)]),
        ...extra,
      });
      project.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 800 }];
      project.masters = [400, 800].map((wght) => ({ id: `m${wght}`, name: `${wght}`, location: { wght }, metrics: project.metrics }));
      project.kerning = [{ left: "A", right: "V", value: -50 }, { left: "A.wght600", right: "V", value: -90 }, { left: "V", right: "@A", value: -30 }];
      project.kerningClasses = { left: {}, right: { "@A": ["A"] } };
      return project;
    };
    const bold = instantiateProject(letters(), { wght: 700 });
    assert.equal(bold.glyphs.A.advanceWidth, 650);
    const [part] = bold.glyphs.Aacute.components;
    assert.equal(bold.glyphs[part.baseGlyph].advanceWidth, 600, "the variable font draws Aacute with the A that it names");
    assert.equal(bold.kerning.find(({ left, right }) => left === "A" && right === "V")?.value, -90);
    assert.deepEqual(bold.kerningClasses.right["@A"], ["A.wght600"]);

    // Not where the variable font has no such rule
    const switchedOff = letters();
    switchedOff.features = [{ tag: "rvrn", title: "", enabled: false, autoGenerate: true, code: "" }];
    assert.equal(instantiateProject(switchedOff, { wght: 700 }).glyphs.A.advanceWidth, 600);
    const heldBack = letters();
    heldBack.glyphs["A.wght600"].export = false;
    assert.equal(instantiateProject(heldBack, { wght: 700 }).glyphs.A.advanceWidth, 600);

    // A form of a letter that has a dot in its name itself
    const small = letters({ "a.sc": makeGlyph("a.sc", null, 400, [rectCCW(0, 0, 300, 500)]), "a.sc.wght600": makeGlyph("a.sc.wght600", null, 450, [rectCCW(0, 0, 350, 500)]) });
    assert.match(generateFeatures(small), /sub a\.sc by a\.sc\.wght600;/);
    assert.equal(instantiateProject(small, { wght: 700 }).glyphs["a.sc"].advanceWidth, 450);
  });

  it("writes the kerning from top to bottom with its classes, exceptions first", () => {
    const tall = (name: string, unicode: number) => makeGlyph(name, unicode, 1000, [rectCCW(100, 0, 900, 800)]);
    const project = makeBaseProject({ one: tall("one", 0x4e00), two: tall("two", 0x4e8c), three: tall("three", 0x4e09) });
    project.verticalKerning = [{ left: "@MMK_L_flat", right: "two", value: -50 }, { left: "one", right: "two", value: -10, exception: true }];
    project.verticalKerningClasses = { left: { "@MMK_L_flat": ["one", "three"] }, right: {} };
    assert.match(generateFeatures(project), /@V_MMK_L_flat = \[one three\];[\s\S]*feature vkrn \{\n {2}pos one two <0 0 0 -10>;\n {2}enum pos @V_MMK_L_flat two <0 0 0 -50>;\n\} vkrn;/);
  });

  it("evaluates variable positioning scalars in static instances and scales only values on UPM change", () => {
    const project = makeBaseProject({ A: makeGlyph("A", 0x41, 500, [rectCCW(0, 0, 400, 700)]) });
    project.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    project.masters = [
      { id: "m400", name: "Regular", location: { wght: 400 }, metrics: project.metrics },
      { id: "m700", name: "Bold", location: { wght: 700 }, metrics: project.metrics },
    ];
    project.features = [
      { tag: "cpsp", title: "cpsp", enabled: true, autoGenerate: false, code: "pos A <(wght=400:5 wght=700:20) 0 (wght=400:10 wght=700:40) 0>;" },
    ];
    const mid = instantiateProject(project, { wght: 550 });
    assert.equal(mid.features.find((f) => f.tag === "cpsp")?.code, "pos A <13 0 25 0>;");
    const scaled = setUnitsPerEm(project, 2000);
    assert.equal(scaled.features.find((f) => f.tag === "cpsp")?.code, "pos A <(wght=400:10 wght=700:40) 0 (wght=400:20 wght=700:80) 0>;");
  });

  it("evaluates conditionset and variation blocks in static instances and keeps conditionset bounds unscaled on UPM change", () => {
    const project = makeBaseProject({
      A: makeGlyph("A", 0x41, 500, [rectCCW(0, 0, 400, 700)]),
      "A.alt": makeGlyph("A.alt", null, 500, [rectCCW(0, 0, 420, 700)]),
      "A.heavy": makeGlyph("A.heavy", null, 500, [rectCCW(0, 0, 450, 700)]),
      B: makeGlyph("B", 0x42, 500, [rectCCW(0, 0, 400, 700)]),
      "B.alt": makeGlyph("B.alt", null, 500, [rectCCW(0, 0, 430, 700)]),
    });
    project.axes = [
      { tag: "wght", name: "Weight", min: 400, default: 400, max: 900 },
      { tag: "wdth", name: "Width", min: 75, default: 100, max: 125 },
    ];
    project.masters = [
      { id: "m0", name: "Regular", location: { wght: 400, wdth: 100 }, metrics: project.metrics },
      { id: "m1", name: "Black", location: { wght: 900, wdth: 100 }, metrics: project.metrics },
    ];
    project.rawFeaHeader = [
      "conditionset heavy { wght 600 900; } heavy;",
      "conditionset wide_heavy { wght 700 900; wdth 110 125; } wide_heavy;",
      "variation rclt heavy { sub A by A.heavy; } rclt;",
      "variation rclt wide_heavy { sub A by A.alt; } rclt;",
      "variation rvrn heavy { sub A' B by B.alt; } rvrn;",
    ].join("\n");
    const light = instantiateProject(project, { wght: 450, wdth: 100 });
    assert.equal(light.features.find((f) => f.tag === "rclt"), undefined);
    assert.equal(light.rawFeaHeader, undefined);
    const heavy = instantiateProject(project, { wght: 750, wdth: 115 });
    // First matching variation block wins for overlapping rclt conditions.
    assert.match(heavy.rawFeaHeader ?? "", /feature rclt \{\nsub A by A\.heavy;\n\} rclt;/);
    // rvrn maps to ccmp for static fonts, preserving contextual rules.
    assert.match(heavy.rawFeaHeader ?? "", /feature ccmp \{\nsub A' B by B\.alt;\n\} ccmp;/);
    assert.equal(heavy.features.some((f) => f.tag === "ccmp"), false); // what is made from glyph names stays
    project.features = [{ tag: "ccmp", title: "ccmp", enabled: true, autoGenerate: false, code: "sub B by A;" }];
    assert.equal(instantiateProject(project, { wght: 750, wdth: 115 }).features[0].code, "sub B by A;\nsub A' B by B.alt;");
    project.features = [];
    // setUnitsPerEm must not scale conditionset bounds.
    const scaled = setUnitsPerEm(project, 2000);
    assert.ok(scaled.rawFeaHeader?.includes("wght 600 900;"));
    assert.ok(scaled.rawFeaHeader?.includes("wdth 110 125;"));
  });

  it("orders manual ccmp and calt around joining features, detects NKo/Adlam/Rohg/Mong, and marks extended RTL cursive glyphs", () => {
    const box = [rectCCW(0, 0, 400, 600)];
    const project = makeBaseProject({
      a: makeGlyph("a", 0x61, 400, box),
      "a.fina": makeGlyph("a.fina", null, 400, box),
      "uni0628": makeGlyph("uni0628", 0x0628, 400, box),
      "uni0628.init": makeGlyph("uni0628.init", null, 400, box),
      "uni0628.medi": makeGlyph("uni0628.medi", null, 400, box),
      "uni0628.fina": makeGlyph("uni0628.fina", null, 400, box),
      "alef-nko": makeGlyph("alef-nko", null, 400, box),
      "adlm-adlm": makeGlyph("adlm-adlm", null, 400, box),
      "a-rohg": makeGlyph("a-rohg", null, 400, box),
      "a-mong": makeGlyph("a-mong", null, 400, box),
      "u1E900": makeGlyph("u1E900", null, 400, box, { anchors: [{ name: "entry", x: 400, y: 0 }, { name: "exit", x: 0, y: 50 }] }),
      fi: makeGlyph("fi", null, 500, box),
      f: makeGlyph("f", 0x66, 300, box),
      i: makeGlyph("i", 0x69, 250, box),
    });
    project.features = [
      { tag: "ccmp", title: "ccmp", enabled: true, autoGenerate: false, code: "sub a by a;" },
      { tag: "calt", title: "calt", enabled: true, autoGenerate: false, code: "sub a by a;" },
    ];
    const fea = generateFeatures(project);
    assert.match(fea, /languagesystem nko dflt;/);
    assert.match(fea, /languagesystem adlm dflt;/);
    assert.match(fea, /languagesystem rohg dflt;/);
    assert.match(fea, /languagesystem mong dflt;/);
    assert.match(fea, /lookupflag RightToLeft IgnoreMarks;[\s\S]*pos cursive u1E900/);
    assert.doesNotMatch(fea, /sub a by a\.fina;/);
    const idx = (tag: string) => fea.indexOf(`feature ${tag} {`);
    assert.ok(idx("ccmp") < idx("fina") && idx("fina") < idx("medi") && idx("medi") < idx("init") && idx("init") < idx("calt") && idx("calt") < idx("liga"));
  });

  it("generates ccmp for soft-dotted letters, precomposed decompositions, preserved-dot languages, and .case marks", () => {
    const box = [rectCCW(0, 0, 400, 600)];
    const project = makeBaseProject({
      A: makeGlyph("A", 0x41, 500, box, { anchors: [{ name: "top", x: 250, y: 700 }] }),
      i: makeGlyph("i", 0x69, 250, box, { anchors: [{ name: "top", x: 125, y: 520 }, { name: "bottom", x: 125, y: 0 }] }),
      j: makeGlyph("j", 0x6a, 250, box, { anchors: [{ name: "top", x: 125, y: 520 }] }),
      dotlessi: makeGlyph("dotlessi", 0x0131, 250, box, { anchors: [{ name: "top", x: 125, y: 520 }] }),
      dotlessj: makeGlyph("dotlessj", 0x0237, 250, box, { anchors: [{ name: "top", x: 125, y: 520 }] }),
      idotbelow: makeGlyph("idotbelow", 0x1ecb, 250, box, { anchors: [{ name: "top", x: 125, y: 520 }] }),
      acutecomb: makeGlyph("acutecomb", 0x0301, 0, box, { category: "mark", anchors: [{ name: "_top", x: 0, y: 520 }] }),
      "acutecomb.case": makeGlyph("acutecomb.case", null, 0, box, { category: "mark", anchors: [{ name: "_top", x: 0, y: 700 }] }),
      dotbelowcomb: makeGlyph("dotbelowcomb", 0x0323, 0, box, { category: "mark", anchors: [{ name: "_bottom", x: 0, y: 0 }] }),
    });
    const fea = generateFeatures(project);
    assert.match(fea, /feature ccmp \{/);
    assert.match(fea, /UseMarkFilteringSet \[acutecomb acutecomb\.case\]/);
    assert.match(fea, /sub i' \[acutecomb acutecomb\.case\] by dotlessi;/);
    assert.match(fea, /sub j' \[acutecomb acutecomb\.case\] by dotlessj;/);
    assert.match(fea, /sub idotbelow' \[acutecomb acutecomb\.case\] by dotlessi dotbelowcomb;/);
    for (const lang of ["TRK", "AZE", "CRT", "KAZ", "TAT", "LTH"]) {
      assert.match(fea, new RegExp(`language ${lang} exclude_dflt;`));
    }
    assert.match(fea, /sub \[A acutecomb\.case\] \[acutecomb\]' by \[acutecomb\.case\];/);
    // Disabled ccmp must not be emitted.
    project.features = [{ tag: "ccmp", title: "ccmp", enabled: false, autoGenerate: true, code: "" }];
    assert.doesNotMatch(generateFeatures(project), /feature ccmp \{/);
  });

  it("keeps the order of hand-written code, the classes that it names, and its own languages", () => {
    const box = [rectCCW(0, 0, 400, 600)];
    const top = [{ name: "top", x: 125, y: 520 }];
    const project = makeBaseProject({
      i: makeGlyph("i", 0x69, 250, box, { anchors: top }),
      dotlessi: makeGlyph("dotlessi", 0x131, 250, box, { anchors: top }),
      acutecomb: makeGlyph("acutecomb", 0x301, 0, box, { category: "mark", anchors: [{ name: "_top", x: 0, y: 520 }] }),
    });
    project.kerning = [{ left: "@MMK_L_i", right: "i", value: -20 }];
    project.kerningClasses = { left: { "@MMK_L_i": ["i", "dotlessi"], "@MMK_L_x": ["i"] }, right: {} };
    const manual = (tag: string, code: string) => ({ tag, title: tag, enabled: true, autoGenerate: false, code });
    project.features = [manual("smcp", "sub i by dotlessi;"), manual("calt", "sub i' i by dotlessi;"), manual("kern", "pos @MMK_L_i i -33;"), manual("ss01", "sub i by dotlessi;")];
    const fea = generateFeatures(project, { omitGeneratedPositioning: true });
    const order = ["ccmp", "smcp", "calt", "kern", "ss01"].map((tag) => fea.indexOf(`feature ${tag} {`));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.match(fea, /^@MMK_L_i = \[i dotlessi\];$/m);
    assert.doesNotMatch(fea, /@MMK_L_x/);
    // The dot stays in Turkish, which the font has to name for that, and has at least one rule
    assert.match(fea, /languagesystem latn TRK;/);
    assert.match(fea, /language TRK exclude_dflt;\n\s*sub dotlessi by dotlessi;/);
    project.features.push(manual("locl", "script latn; language ROM; sub i by dotlessi;"));
    assert.doesNotMatch(generateFeatures(project), /languagesystem latn TRK;|language TRK/);
  });

  it("reads the values of a variable position with spaces anywhere, and quickly when they have no end", () => {
    const axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    assert.equal(evaluateFeatureScalars("pos a ( wght = 400 : 5\n wght=700 :20 );", axes, { wght: 550 }), "pos a 13;");
    assert.equal(evaluateFeatureScalars("sub a by b; # (see: x)", axes, { wght: 550 }), "sub a by b; # (see: x)");
    const start = performance.now();
    evaluateFeatureScalars(`(${"wght=1:111a=1:1".repeat(20000)}!)`, axes, {});
    assert.ok(performance.now() - start < 2000);
  });

  it("generates palt, vpal, halt, and vhal rules for kana and full-width punctuation", () => {
    const project = makeBaseProject({
      uni3042: makeGlyph("uni3042", 0x3042, 1000, [rectCCW(150, 100, 850, 750)], { advanceHeight: 1000, verticalOrigin: 850 }),
      "uni300C.vert": makeGlyph("uni300C.vert", null, 1000, [rectCCW(100, -150, 500, 300)], { advanceHeight: 1000, verticalOrigin: 850 }),
      uniFF01: makeGlyph("uniFF01", 0xff01, 1000, [rectCCW(450, 0, 550, 800)], { advanceHeight: 1000, verticalOrigin: 850 }),
      uni300C: makeGlyph("uni300C", 0x300c, 1000, [rectCCW(500, 400, 900, 800)], { advanceHeight: 1000, verticalOrigin: 850 }),
    });
    project.verticalText = true;
    const fea = generateFeatures(project);
    assert.match(fea, /feature palt \{/);
    assert.match(fea, /feature vpal \{/);
    assert.match(fea, /feature halt \{/);
    assert.match(fea, /feature vhal \{/);
    assert.match(fea, /pos uni300C <-500 0 -500 0>;/);
    assert.doesNotMatch(fea, /pos uniFF01/); // a mark of its own, which half a square would cut
    assert.match(fea, /pos uni300C\.vert <0 500 0 -500>;/);
  });
});
