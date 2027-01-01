/** Sources of the Glyphs app, and fonts opened by their path. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { FontProject } from "@ductus/shared";
import { checkCompatibility, contoursBounds, decomposeGlyph, generateFeatures, instantiateProject, parseDesignspace, parseGlyphs, parseGlyphsPackage, serializeGlyphs, serializeGlyphsWithNotes, serializeUfoSources, verticalKerningOfMaster } from "../index.js";
import { serializeMasterUfo } from "../ufo/font.js";
import { packed } from "../packed-glyph.js";
import { compileAllFormats, openFontFile } from "../node/index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

const VERSION_1 = `{
.appVersion = "1361";
customParameters = ( { name = Axes; value = ( { Name = Weight; Tag = wght; } ); } );
classes = ( { code = "A B"; name = Caps; } );
familyName = "Old \\"Sans\\"";
featurePrefixes = ( { code = "languagesystem DFLT dflt;\\nlanguagesystem cyrl dflt;"; name = Languagesystems; } );
features = ( { code = "sub A by B;"; name = ss01; }, { code = "sub B by A;"; disabled = 1; name = ss02; } );
fontMaster = (
{ ascender = 750; capHeight = 700; customParameters = ( { name = "Axis Location"; value = ( { Axis = Weight; Location = 400; } ); } ); descender = -250; id = M1; italicAngle = 9; weightValue = 80; xHeight = 480; },
{ ascender = 750; capHeight = 700; customParameters = ( { name = "Axis Location"; value = ( { Axis = Weight; Location = 900; } ); } ); descender = -250; id = M2; weight = Black; weightValue = 200; xHeight = 480; }
);
glyphs = (
{ glyphname = A; layers = (
{ anchors = ( { name = top; position = "{300, 700}"; } ); layerId = M1; paths = ( { closed = 1; nodes = ( "100 0 LINE", "100 700 LINE", "300 700 OFFCURVE", "500 500 OFFCURVE", "500 0 CURVE SMOOTH" ); } ); width = 600; },
{ anchors = ( { name = top; position = "{320, 700}"; } ); layerId = M2; paths = ( { closed = 1; nodes = ( "50 0 LINE", "50 700 LINE", "300 700 OFFCURVE", "600 500 OFFCURVE", "600 0 CURVE SMOOTH" ); } ); width = 650; },
{ associatedMasterId = M1; layerId = L3; name = "{140}"; paths = ( { closed = 1; nodes = ( "70 0 LINE", "70 700 LINE", "300 700 OFFCURVE", "540 500 OFFCURVE", "540 0 CURVE SMOOTH" ); } ); width = 620; }
); leftKerningGroup = A; rightKerningGroup = A; unicode = 0041; },
{ glyphname = acutecomb; layers = ( { anchors = ( { name = _top; position = "{0, 700}"; }, { name = top; position = "{10, 900}"; } ); layerId = M1; width = 0; }, { anchors = ( { name = _top; position = "{0, 700}"; }, { name = top; position = "{10, 900}"; } ); layerId = M2; width = 0; } ); unicode = 0301; },
{ glyphname = Aacute; layers = ( { components = ( { name = A; }, { name = acutecomb; transform = "{1, 0, 0, 1, 300, 0}"; } ); layerId = M1; width = 600; }, { components = ( { name = A; }, { name = acutecomb; transform = "{1, 0, 0, 1, 320, 0}"; } ); layerId = M2; width = 650; } ); leftMetricsKey = A; unicode = "00C1,1EA4"; },
{ export = 0; glyphname = B; layers = ( { components = ( { name = A; transform = "{0.8, 0.3, -0.2, 0.9, 5, 6}"; } ); layerId = M1; width = 500; } ); }
);
kerning = { M1 = { "@MMK_L_A" = { "@MMK_R_A" = -20; B = 15; }; }; M2 = { "@MMK_L_A" = { "@MMK_R_A" = -40; }; }; };
instances = ( { interpolationWeight = 140; name = Medium; } );
unitsPerEm = 1000; versionMajor = 3; versionMinor = 7;
}`;

const bounds = (project: FontProject, name: string, master?: string) => {
  const box = contoursBounds(decomposeGlyph(project, name, master))!;
  return [box.xMin, box.yMin, box.xMax, box.yMax].map(Math.round);
};

describe("Glyphs files", () => {
  it("reads version 1 with its axes, groups, intermediate layers and features", () => {
    const { project, warnings } = parseGlyphs(VERSION_1);
    assert.deepEqual(warnings, []);
    assert.deepEqual(project.masters.map(({ kerning }) => kerning?.map(({ value }) => value)), [undefined, [-40], undefined]);
    assert.deepEqual([project.familyName, project.versionMajor, project.versionMinor], ['Old "Sans"', 3, 7]);
    assert.deepEqual(project.axes.map(({ tag, min, default: def, max }) => [tag, min, def, max]), [["wght", 400, 400, 900]]);
    assert.deepEqual(project.masters.map(({ name, location }) => [name, location.wght]), [["Regular", 400], ["Black", 900], ["{140}", 650]]);
    assert.deepEqual(project.instances, [{ name: "Medium", location: { wght: 650 } }]);
    assert.equal(project.metrics.italicAngle, -9);
    const { A, Aacute, B } = project.glyphs;
    assert.deepEqual(A.contours[0].nodes.map(({ x, y }) => [x, y]), [[500, 0], [100, 0], [100, 700]]);
    assert.deepEqual([A.contours[0].nodes[2].degree, A.contours[0].nodes[2].outX, A.contours[0].nodes[0].inY, A.contours[0].nodes[0].smooth], [3, 300, 500, true]);
    assert.deepEqual([Aacute.unicode, Aacute.unicodes, Aacute.leftMetricsKey, B.export], [0xc1, [0x1ea4], "=A", false]);
    // A letter of components has the anchors of its parts, the top one from the mark that sits there
    assert.deepEqual(Aacute.anchors, [{ name: "top", x: 310, y: 900 }]);
    assert.deepEqual(project.kerningClasses, { left: { "@MMK_L_A": ["A"] }, right: { "@MMK_R_A": ["A"] } });
    assert.deepEqual(project.kerning.map(({ left, right, value }) => [left, right, value]), [["@MMK_L_A", "@MMK_R_A", -20], ["@MMK_L_A", "B", 15]]);
    const code = generateFeatures(project);
    assert.match(code, /languagesystem cyrl dflt;/);
    assert.match(code, /@Caps = \[A B\];/);
    assert.match(code, /feature ss01 \{\s+sub A by B;/);
    assert.doesNotMatch(code, /ss02/);
  });

  it("writes version 3, and reads the same font back from it", () => {
    const { project } = parseGlyphs(VERSION_1);
    const { project: again } = parseGlyphs(serializeGlyphs(project));
    const layerless = ({ glyphs }: FontProject) => Object.fromEntries(Object.entries(glyphs).map(([name, { layers: _, components, ...glyph }]) => [name, glyph]));
    assert.deepEqual(layerless(again), layerless(project));
    for (const name of ["A", "Aacute", "B"]) assert.deepEqual(bounds(again, name), bounds(project, name));
    assert.deepEqual(bounds(again, "A", again.masters[2].id), [70, 0, 540, 700]);
    assert.deepEqual(again.masters.map(({ location, kerning }) => [location, kerning]), project.masters.map(({ location, kerning }) => [location, kerning]));
    const { axes, kerning, kerningClasses, features, instances, metrics } = again;
    assert.deepEqual({ axes, kerning, kerningClasses, features, instances, metrics }, Object.fromEntries((["axes", "kerning", "kerningClasses", "features", "instances", "metrics"] as const).map((key) => [key, project[key]])));
  });

  it("reads an alternate layer as a letter that takes over from its weight on", () => {
    const layer = (id: string, width: number, more = "") => `{ layerId = ${id}; ${more} width = ${width}; paths = ( { closed = 1; nodes = ( "0 0 LINE", "${width} 0 LINE", "${width} 700 LINE" ); } ); }`;
    const { project, warnings } = parseGlyphs(`{
familyName = Alt; unitsPerEm = 1000;
fontMaster = ( { id = m1; weightValue = 100; }, { id = m2; weightValue = 200; weight = Bold; } );
glyphs = ( { glyphname = dollar; unicode = 0024; layers = ( ${layer("m1", 500)}, ${layer("m2", 600)},
  ${layer("x1", 510, 'associatedMasterId = m1; name = "Regular [150]";')}, ${layer("x2", 610, 'associatedMasterId = m2; name = "Bold [150]";')} ); } );
}`);
    const alternate = Object.keys(project.glyphs).find((name) => name !== "dollar")!;
    assert.match(alternate, /^dollar\.wght\d+$/);
    assert.deepEqual([project.glyphs[alternate].advanceWidth, project.glyphs[alternate].layers?.m2.advanceWidth], [510, 610]);
    assert.match(generateFeatures(project), new RegExp(`variation rvrn from_wght_\\d+ \\{\\s+sub dollar by ${alternate.replace(".", "\\.")};`));
    assert.deepEqual(warnings, []);
  });

  it("reads packages in the order that they give", () => {
    const glyph = (name: string) => `{ glyphname = ${name}; layers = ( { layerId = m; shapes = ( { closed = 1; nodes = ( (0,0,l), (10,0,ls), (10,10,o), (5,20,o), (0,10,c) ); } ); width = 100; } ); unicode = (65,913); }`;
    const { project } = parseGlyphsPackage(
      new Map([
        ["fontinfo.plist", '{ .formatVersion = 3; familyName = Pack; fontMaster = ( { id = m; metricValues = ( { pos = 720; } ); name = Regular; } ); metrics = ( { type = "cap height"; } ); unitsPerEm = 2000; }'],
        ["order.plist", "( b, a )"],
        ["glyphs/a.glyph", glyph("a")],
        ["glyphs/b.glyph", glyph("b")],
      ])
    );
    assert.deepEqual([project.glyphOrder, project.metrics.capHeight, project.metrics.unitsPerEm, project.glyphs.a.unicodes], [["b", "a"], 720, 2000, [913]]);
  });

  it("says where a file is damaged", () => {
    assert.throws(() => parseGlyphs("{\nfontMaster = (\n{ id = 1; }"), /Line 3: ',' or '\)' expected/);
    assert.throws(() => parseGlyphs("( a, b )"), /not a Glyphs file/);
    assert.throws(() => parseGlyphs('{ familyName = "abc\\'), /does not end/);
  });

  it("handles packed outlines in compatibility checks and UFO/Glyphs export, and escapes newlines", () => {
    const { project } = parseGlyphs(VERSION_1);
    const baseA = {
      ...project.glyphs.A,
      note: "first line\nsecond\tline\rthird",
      layers: Object.fromEntries(Object.entries(project.glyphs.A.layers ?? {}).map(([id, layer]) => [id, packed(layer)])),
    };
    project.glyphs.A = packed(baseA);
    assert.deepEqual(
      checkCompatibility(project, "A").filter((d) => d.severity === "error"),
      []
    );
    const incompatible = {
      ...project,
      glyphs: {
        ...project.glyphs,
        A: packed({
          ...baseA,
          layers: { M2: { ...baseA.layers!.M2, contours: [] } },
        }),
      },
    };
    assert.ok(checkCompatibility(incompatible, "A").some((d) => d.code === "MASTER_CONTOUR_MISMATCH"));

    const written = serializeGlyphs(project);
    assert.ok(written.includes('note = "first line\\nsecond\\tline\\rthird";'));
    const roundTripped = parseGlyphs(written).project;
    assert.equal(roundTripped.glyphs.A.note, "first line\nsecond\tline\rthird");
    assert.ok(roundTripped.glyphs.A.contours.length > 0);

    const ufo = serializeMasterUfo(project, project.masters[0], true);
    assert.match(ufo.get("glyphs/A_.glif") ?? "", /<contour>/);
  });
});

describe("fonts opened by their path", () => {
  const demo = () => {
    const project = makeBaseProject({
      A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)]),
      "A.ss01": makeGlyph("A.ss01", null, 640, [rectCCW(30, 0, 610, 700)]),
    });
    project.features = [{ tag: "calt", title: "Calt", enabled: true, autoGenerate: false, code: "sub A A' by A.ss01;" }];
    return project;
  };

  it("opens everything that it exports, with its features", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-open-"));
    const results = await compileAllFormats(demo(), directory, ["otf", "ttf", "woff2", "glyphs", "ufo"]);
    const ufo = (await fs.readdir(directory)).find((name) => name.endsWith(".ufo"))!;
    for (const file of [...results.map(({ outputPath }) => outputPath), path.join(directory, ufo)]) {
      const { project } = openFontFile(file);
      assert.deepEqual(bounds(project, "A.ss01"), [30, 0, 610, 700], file);
      const tags = project.features.filter(({ enabled }) => enabled).map(({ tag }) => tag);
      assert.ok(tags.includes("calt"), file);
      assert.match(generateFeatures(project), /feature ss01/, file);
    }
    const damaged = path.join(directory, "x.vfj");
    await fs.writeFile(damaged, "{}");
    assert.throws(() => openFontFile(damaged), /Export the font from FontLab as UFO, Glyphs or OpenType/);
    await fs.rm(directory, { recursive: true });
  });

  it("does not make features that a finished font does not have", async () => {
    const project = demo();
    project.features = [{ tag: "ss01", title: "", enabled: false, autoGenerate: true, code: "" }];
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-open-"));
    const [{ outputPath }] = await compileAllFormats(project, directory, ["ttf"]);
    assert.doesNotMatch(generateFeatures(openFontFile(outputPath).project), /ss01/);
    await fs.rm(directory, { recursive: true });
  });

  it("follows the map of an axis in both directions", () => {
    const project = demo();
    const { metrics } = project;
    project.axes = [{ tag: "wght", name: "Weight", min: 100, default: 400, max: 900, map: [[-1, -1], [0, 0], [0.6, 0.4], [1, 1]] }];
    project.masters = [100, 400, 700, 900].map((wght) => ({ id: `w${wght}`, name: `W${wght}`, location: { wght }, metrics }));
    for (const glyph of Object.values(project.glyphs)) glyph.layers = Object.fromEntries([100, 700, 900].map((wght) => [`w${wght}`, { ...glyph, layers: undefined }]));
    const files = serializeUfoSources(project);
    const ufos = new Map<string, Map<string, string>>();
    for (const [file, text] of files) {
      const [directory, ...rest] = file.split("/");
      if (rest.length > 0) ufos.set(directory, (ufos.get(directory) ?? new Map()).set(rest.join("/"), text));
    }
    const xml = [...files].find(([name]) => name.endsWith(".designspace"))![1];
    assert.match(xml, /<map input="700" output="600"\/>/);
    const read = parseDesignspace(xml, ufos).project;
    assert.deepEqual(read.axes, project.axes);
    assert.deepEqual(read.masters.map(({ location }) => location.wght), [100, 400, 700, 900]);
  });

  it("rejects deeply nested structures, malformed escapes, and unclosed comments quickly", () => {
    const nested = `${"{ a = ".repeat(5000)}1${"; }".repeat(5000)}`;
    assert.throws(() => parseGlyphs(nested), /nested too deep/);
    assert.throws(() => parseGlyphs('{ a = "\\u12"; }'), /invalid unicode escape/);
    assert.throws(() => parseGlyphs("/*/"), /expected|value|nested/i);
  });

  it("loses nothing of a font, field by field", () => {
    const box = [rectCCW(0, 0, 400, 700)];
    const base = makeBaseProject({
      A: { ...makeGlyph("A", 0x41, 500, box), category: "base", nudges: [{ size: 12, at: 700, by: 1 }], note: "round?", label: 2 },
      one: { ...makeGlyph("one", 0x31, 500, box), category: "base" },
      macroncomb: { ...makeGlyph("macroncomb", 0x304, 300, box), category: "base" },
      acutecomb: { ...makeGlyph("acutecomb", 0x301, 0, box), category: "mark", anchors: [{ name: "_top", x: 0, y: 500 }] },
      f_i: { ...makeGlyph("f_i", null, 600, box), category: "ligature" },
      _part: { ...makeGlyph("_part", null, 300, box), category: "component", export: false },
    });
    const layers = { b: { advanceWidth: 560, contours: box, anchors: [], components: [] } };
    const project: FontProject = {
      ...base,
      styleName: "Regular",
      glyphOrder: Object.keys(base.glyphs),
      glyphs: Object.fromEntries(Object.entries(base.glyphs).map(([name, own]) => [name, { ...own, layers: { b: { ...layers.b, anchors: own.anchors } } }])),
      axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700, localizedNames: { tr: "Kal\u0131nl\u0131k" } }],
      masters: [
        { id: "r", name: "Regular", location: { wght: 400 }, metrics: base.metrics },
        { id: "b", name: "Bold", location: { wght: 700 }, metrics: base.metrics },
      ],
      activeMasterId: "r",
      instances: [{ name: "Medium", location: { wght: 500 }, localizedNames: { tr: "Orta" } }],
      localizedNames: [
        { nameID: 1, language: "ja", value: "\u30c6\u30b9\u30c8" },
        { nameID: 2, language: "tr", value: "Normal" },
        { nameID: 16, language: "ja", value: "\u5927" },
        { nameID: 1, language: "gsw", value: "Tescht" },
      ],
      codePageRanges: [0, 4, 17, 29],
      unicodeRanges: [0, 1, 49],
    };
    const text = serializeGlyphs(project);
    // As Glyphs writes them: numbers of code pages, its own tags of languages, and no word for what it knows itself
    assert.match(text, /name = codePageRanges;\s*value = \(\s*1252,\s*1254,\s*932\s*\)/);
    assert.match(text, /language = JPN;/);
    assert.match(text, /language = TRK;/);
    assert.equal(text.match(/^category = Letter;/gm)?.length, 1); // the macron, which Glyphs would take for a mark
    const { project: back, warnings } = parseGlyphs(text);
    assert.deepEqual(warnings, []);
    const ids = new Map(back.masters.map(({ id }, i) => [id, project.masters[i].id]));
    const plain = (own: FontProject) => JSON.parse(JSON.stringify(own).replace(/"[^"]+"/g, (id) => (ids.has(id.slice(1, -1)) ? `"${ids.get(id.slice(1, -1))}"` : id))) as Record<string, unknown>;
    const [before, after] = [plain(project), plain(back)];
    // The ID is made from the names, characters are added to letters, and features that the file lacks are off
    for (const field of Object.keys(before).filter((key) => !["id", "glyphs", "features", "metrics", "masters", "familyName", "localizedNames"].includes(key))) assert.deepEqual(after[field], before[field], field);
    const inOrder = (names: FontProject["localizedNames"]) => names!.map((own) => JSON.stringify(own)).sort();
    assert.deepEqual(inOrder(back.localizedNames), inOrder(project.localizedNames));
    for (const [name, { status, ...own }] of Object.entries(project.glyphs)) {
      const read = back.glyphs[name];
      assert.equal(read.status, status);
      for (const field of ["unicode", "advanceWidth", "anchors", "category", "nudges", "note", "label", "export"] as const) assert.deepEqual(read[field], own[field], `${name} ${field}`);
    }
  });

  it("preserves sparse masters, missing layers, and font settings across Glyphs round-trips", () => {
    const base = makeBaseProject({
      A: { ...makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 100, 700)]), label: 3 },
      B: makeGlyph("B", 0x42, 600, [rectCCW(0, 0, 100, 700)]),
      C: makeGlyph("C", 0x43, 600, [rectCCW(0, 0, 100, 700)]),
      D: makeGlyph("D", 0x44, 600, [rectCCW(0, 0, 100, 700)]),
      E: makeGlyph("E", 0x45, 600, [rectCCW(0, 0, 100, 700)]),
    });
    const m = base.metrics;
    const project: FontProject = {
      ...base,
      postscriptName: "Custom-PS",
      note: "Font level note",
      panose: [2, 0, 5, 3, 0, 0, 0, 2, 0, 4],
      embedding: 4,
      weightClass: 500,
      widthClass: 6,
      axes: [{ tag: "wght", name: "Weight", min: 100, default: 400, max: 900, map: [[-1, -1], [0, 0], [0.5, 0.3], [1, 1]] }],
      masters: [
        { id: "r", name: "Regular", location: { wght: 400 }, metrics: { ...m, lines: { useTypo: false } }, hinting: { zones: [{ position: 700, overshoot: 12 }], horizontalStems: [80], verticalStems: [90] } },
        { id: "mid", name: "Mid", location: { wght: 550 }, metrics: m },
        { id: "b", name: "Bold", location: { wght: 700 }, metrics: m },
      ],
      kerningClasses: { left: { "@MMK_L_A": ["A"] }, right: { "@MMK_R_B": ["B"] } },
      kerning: [{ left: "@MMK_L_A", right: "@MMK_R_B", value: -40 }, { left: "A", right: "B", value: 0, exception: true }],
      glyphs: {
        ...base.glyphs,
        A: {
          ...base.glyphs.A,
          layers: {
            mid: { advanceWidth: 620, contours: [rectCCW(0, 0, 180, 700)], anchors: [], components: [] },
            b: { advanceWidth: 660, contours: [rectCCW(0, 0, 300, 700)], anchors: [], components: [] },
          },
        },
        B: {
          ...base.glyphs.B,
          layers: {
            b: { advanceWidth: 660, contours: [rectCCW(0, 0, 300, 700)], anchors: [], components: [] },
          },
        },
        D: {
          ...base.glyphs.D,
          layers: {
            b: { advanceWidth: 660, contours: [rectCCW(0, 0, 300, 700)], anchors: [], components: [] },
          },
        },
      },
    };
    const serialized = serializeGlyphs(project);
    const { project: back } = parseGlyphs(serialized);
    // All 3 masters preserved even though Mid draws < 50% of glyphs.
    assert.equal(back.masters.length, 3);
    assert.deepEqual(back.axes[0].min, 100);
    assert.deepEqual(back.axes[0].max, 900);
    assert.ok(back.axes[0].map && back.axes[0].map.length >= 3);
    const mid = back.masters.find((own) => own.name === "Mid")!;
    // D must NOT get a copied Regular drawing at Mid.
    assert.equal(back.glyphs.D.layers?.[mid.id], undefined);
    // Interpolated D at 5 places matches before and after round-trip (respecting avar map).
    for (const wght of [400, 475, 550, 625, 700]) {
      const beforeD = instantiateProject(project, { wght }).glyphs.D;
      const afterD = instantiateProject(back, { wght }).glyphs.D;
      const maxXOf = (g: typeof beforeD) => Math.max(...g.contours[0].nodes.map((n) => n.x));
      assert.ok(Math.abs(maxXOf(afterD) - maxXOf(beforeD)) <= 1, `wght=${wght}: ${maxXOf(afterD)} vs ${maxXOf(beforeD)}`);
    }
    // Settings round-trip.
    assert.equal(back.postscriptName, "Custom-PS");
    assert.equal(back.note, "Font level note");
    assert.deepEqual(back.panose, project.panose);
    assert.equal(back.embedding, 4);
    assert.equal(back.weightClass, 500);
    assert.equal(back.widthClass, 6);
    assert.equal(back.glyphs.A.label, 3);
    assert.equal(back.metrics.lines?.useTypo, false);
    assert.deepEqual(back.masters[0].hinting, project.masters[0].hinting);
    // Zero-value kerning exception preserved.
    assert.ok(back.kerning.some((pair) => pair.left === "A" && pair.right === "B" && pair.value === 0));
  });

  it("round-trips Unicode Variation Sequences custom parameter", () => {
    const p = makeBaseProject({
      uni845B: makeGlyph("uni845B", 0x845b, 500, [rectCCW(0, 0, 500, 700)]),
      "uni845B.v1": makeGlyph("uni845B.v1", null, 520, [rectCCW(0, 0, 520, 720)]),
    });
    p.variationSequences = [
      { base: 0x845b, selector: 0xe0100 },
      { base: 0x845b, selector: 0xe0101, glyph: "uni845B.v1" },
    ];
    const back = parseGlyphs(serializeGlyphs(p)).project;
    assert.deepEqual(back.variationSequences, p.variationSequences);
  });

  it("round-trips vertical kerning (kerningVertical)", () => {
    const p = makeBaseProject({
      uni4E00: makeGlyph("uni4E00", 0x4e00, 1000, [rectCCW(50, 200, 950, 300)]),
      uni4E8C: makeGlyph("uni4E8C", 0x4e8c, 1000, [rectCCW(50, 100, 950, 400)]),
    });
    p.verticalKerning = [{ left: "uni4E00", right: "uni4E8C", value: -60, exception: true }];
    const back = parseGlyphs(serializeGlyphs(p)).project;
    assert.deepEqual(back.verticalKerning, p.verticalKerning);
  });

  it("writes the kerning from top to bottom for every master, and the classes of the styles as Glyphs has them", () => {
    const tall = (name: string, unicode: number) => makeGlyph(name, unicode, 1000, [rectCCW(100, 0, 900, 800)], { layers: { bold: { advanceWidth: 1000, contours: [rectCCW(80, 0, 920, 800)], anchors: [], components: [] } } });
    const project = makeBaseProject({ one: tall("one", 0x4e00), two: tall("two", 0x4e8c) });
    project.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }, { tag: "wdth", name: "Width", min: 75, default: 100, max: 100 }];
    project.masters = [
      { id: "regular", name: "Regular", location: { wght: 400, wdth: 100 }, metrics: project.metrics },
      { id: "bold", name: "Bold", location: { wght: 700, wdth: 100 }, metrics: project.metrics },
    ];
    project.instances = [{ id: "i", name: "Condensed", location: { wght: 400, wdth: 75 } }] as unknown as typeof project.instances;
    project.verticalKerning = [{ left: "@MMK_L_flat", right: "@MMK_R_flat", value: -80 }];
    project.verticalKerningClasses = { left: { "@MMK_L_flat": ["one"] }, right: { "@MMK_R_flat": ["two"] } };
    project.embedding = 8;
    const source = serializeGlyphs(project);
    // Glyphs has the bits of fsType as a list, and the nine widths of OS/2, not percent
    assert.match(source, /name = fsType;\s*value = \(\s*3\s*\);/);
    assert.match(source, /widthClass = 3;/);
    const { project: back } = parseGlyphs(source);
    assert.equal(back.embedding, 8);
    assert.deepEqual(back.verticalKerningClasses, project.verticalKerningClasses);
    // Bold has no kerning of its own, which does not mean that it has none
    for (const { id } of back.masters) assert.deepEqual(verticalKerningOfMaster(back, id).map(({ left, right, value }) => ({ left, right, value })), project.verticalKerning);
  });

  it("preserves sparse masters, native Glyphs 3 stems and overshoots, disabled auto-gen features, status, vhea, and color contours", () => {
    const baseMetrics = {
      unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0,
      lines: { vhea: { ascender: 500, descender: -500, lineGap: 0 }, win: { ascent: 850, descent: 250, top: 920, bottom: -260 }, useTypo: false },
    };
    const project = makeBaseProject({
      A: makeGlyph("A", 0x41, 500, [{ ...rectCCW(0, 0, 400, 700), fill: "#ff0000" }], {
        status: "approved",
        label: 2,
        note: "check stroke",
        layers: {
          m550: { advanceWidth: 550, contours: [rectCCW(0, 0, 450, 700)], anchors: [], components: [] },
          m700: { advanceWidth: 650, contours: [rectCCW(0, 0, 500, 700)], anchors: [], components: [] },
        },
      }),
      B: makeGlyph("B", 0x42, 500, [rectCCW(0, 0, 400, 700)], {
        layers: { m700: { advanceWidth: 650, contours: [rectCCW(0, 0, 500, 700)], anchors: [], components: [] } },
      }),
      C: makeGlyph("C", 0x43, 500, [rectCCW(0, 0, 400, 700)]),
      D: makeGlyph("D", 0x44, 500, [rectCCW(0, 0, 400, 700)], {
        layers: { m700: { advanceWidth: 700, contours: [rectCCW(0, 0, 600, 700)], anchors: [], components: [] } },
      }),
      E: makeGlyph("E", 0x45, 500, [rectCCW(0, 0, 400, 700)]),
    });
    project.axes = [{ tag: "wght", name: "Weight", min: 300, default: 400, max: 700, map: [[-1, -1], [0, 0], [0.5, 0.75], [1, 1]] }];
    project.metrics = baseMetrics;
    project.masters = [
      { id: "m400", name: "Regular", location: { wght: 400 }, metrics: baseMetrics, hinting: { zones: [{ position: 700, overshoot: 15 }], horizontalStems: [70], verticalStems: [85] } },
      { id: "m550", name: "Medium", location: { wght: 550 }, metrics: baseMetrics },
      { id: "m700", name: "Bold", location: { wght: 700 }, metrics: baseMetrics },
    ];
    project.verticalText = true;
    project.panose = [2, 0, 5, 3, 0, 0, 0, 0, 0, 0];
    project.embedding = 4;
    project.weightClass = 450;
    project.note = "family note";
    project.features = [{ tag: "liga", title: "liga", enabled: false, autoGenerate: true, code: "" }];

    const { text, notes } = serializeGlyphsWithNotes(project);
    assert.ok(notes.some((n) => n.includes("Color")));
    assert.match(text, /over = 15;/);
    assert.match(text, /stemValues = \(\s*70,\s*85\s*\);/);

    const { project: back } = parseGlyphs(text);
    // All 3 masters preserved (even though Bold has only 2 of 5 glyphs).
    assert.equal(back.masters.length, 3);
    assert.equal(back.axes[0].min, 300);
    assert.deepEqual(back.axes[0].map, project.axes[0].map);
    // Missing D at 550 must not be invented -> width interpolates cleanly across 5 places.
    assert.equal(back.glyphs.D.layers?.m550, undefined);
    for (const wght of [400, 475, 550, 625, 700]) {
      assert.equal(instantiateProject(back, { wght }).glyphs.D.advanceWidth, instantiateProject(project, { wght }).glyphs.D.advanceWidth);
    }
    assert.deepEqual(back.panose, project.panose);
    assert.equal(back.embedding, 4);
    assert.equal(back.weightClass, 450);
    assert.equal(back.note, "family note");
    assert.equal(back.verticalText, true);
    assert.deepEqual(back.metrics.lines?.vhea, baseMetrics.lines.vhea);
    assert.equal(back.metrics.lines?.win?.top, 920);
    assert.equal(back.metrics.lines?.win?.bottom, -260);
    assert.equal(back.glyphs.A.status, "approved");
    assert.equal(back.glyphs.A.label, 2);
    assert.equal(back.glyphs.A.note, "check stroke");
    assert.equal(back.glyphs.A.contours[0].fill, "#ff0000");
    assert.equal(back.features.find((f) => f.tag === "liga")?.enabled, false);
  });
});
