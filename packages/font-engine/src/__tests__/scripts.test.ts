/** Kerning, marks and alternate letters, as programs look for them script by script. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileTTF, compileVariableTTF, readFont } from "@ductus/compiler";
import type { FontProject, GlyphData } from "@ductus/shared";
import { generateFeatures } from "../features/index.js";
import { parseGlyphs, serializeGlyphs } from "../index.js";

const square = (size: number) => [{ closed: true, nodes: [[50, 0], [size, 0], [size, 600], [50, 600]].map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y, smooth: false })) }];

function font(letters: Record<string, number | null>, more: Partial<FontProject> = {}): FontProject {
  const metrics = { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, lineGap: 0 };
  return {
    schemaVersion: "1.0", id: "t", familyName: "Test", styleName: "Regular", postscriptName: "Test-Regular", versionMajor: 1, versionMinor: 0, metrics,
    axes: [], masters: [{ id: "m1", name: "Regular", location: {}, metrics }], activeMasterId: "m1",
    glyphs: Object.fromEntries(Object.entries(letters).map(([name, unicode]) => [name, { name, unicode, status: "draft", advanceWidth: 600, contours: square(500), anchors: [], components: [] } as unknown as GlyphData])),
    kerning: [], kerningClasses: { left: {}, right: {} }, features: [], ...more,
  } as unknown as FontProject;
}

/** The scripts and pair values of a GPOS table. */
function gpos(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < view.getUint16(4); i++) {
    const at = 12 + i * 16;
    if (String.fromCharCode(...bytes.subarray(at, at + 4)) !== "GPOS") continue;
    const start = view.getUint32(at + 8);
    const list = start + view.getUint16(start + 4);
    const scripts = Array.from({ length: view.getUint16(list) }, (_, s) => String.fromCharCode(...bytes.subarray(list + 2 + s * 6, list + 6 + s * 6)));
    const lookups = start + view.getUint16(start + 8);
    const lookup = lookups + view.getUint16(lookups + 2);
    const subtable = lookup + view.getUint16(lookup + 6);
    const set = subtable + view.getUint16(subtable + 10);
    return { scripts, format: view.getUint16(subtable + 4), values: [view.getInt16(set + 4), view.getInt16(set + 6)] };
  }
  return null;
}

const compile = (project: FontProject) => compileTTF(project, { features: generateFeatures(project), includeKerning: true, includeMarks: true });

describe("scripts", () => {
  it("moves the first letter of a pair where a script runs from right to left", () => {
    const hebrew = font({ "alef-hb": 0x5d0, "lamed-hb": 0x5dc }, { kerning: [{ left: "alef-hb", right: "lamed-hb", value: -40, exception: true }] as never });
    const table = gpos(compile(hebrew).bytes)!;
    assert.deepEqual([table.format, table.values], [5, [-40, -40]]); // x placement and x advance
    assert.match(generateFeatures(hebrew), /pos alef-hb lamed-hb <-40 0 -40 0>;/);
    const latin = font({ A: 0x41, V: 0x56 }, { kerning: [{ left: "A", right: "V", value: -40, exception: true }] as never });
    assert.equal(gpos(compile(latin).bytes)!.format, 4);
    assert.match(generateFeatures(latin), /pos A V -40;/);
  });

  it("knows the direction of forms without a character of their own", () => {
    const arabic = font({ "reh-ar": 0x631, "reh-ar.fina": null, alt00017: null, waw: 0x648 }, {
      kerning: [{ left: "alt00017", right: "reh-ar.fina", value: -30, exception: true }] as never,
      features: [{ tag: "fina", title: "fina", enabled: true, autoGenerate: false, code: "sub waw by alt00017;" }],
    });
    assert.equal(gpos(compile(arabic).bytes)!.format, 5);
  });

  it("registers kerning for every script that the font has letters of", () => {
    const project = font({ A: 0x41, "Zhe-cy": 0x416, Omega: 0x3a9, "alef-hb": 0x5d0, "ka-deva": 0x915 }, { kerning: [{ left: "A", right: "Zhe-cy", value: -20, exception: true }] as never });
    assert.deepEqual(gpos(compile(project).bytes)!.scripts, ["DFLT", "cyrl", "dev2", "grek", "hebr", "latn"]);
    assert.match(generateFeatures(font({ A: 0x41 }, { rawFeaHeader: "feature locl {\n script latn;\n language ROM;\n sub A by A;\n} locl;" })), /languagesystem latn ROM;/);
  });

  it("keeps right-to-left kerning and its classes in a Glyphs file", () => {
    const project = font({ A: 0x41, V: 0x56, "alef-hb": 0x5d0, "lamed-hb": 0x5dc }, {
      kerning: [{ left: "@MMK_L_alef", right: "lamed-hb", value: -40, exception: true }, { left: "A", right: "V", value: -50, exception: true }] as never,
      kerningClasses: { left: { "@MMK_L_alef": ["alef-hb"] }, right: {} },
    });
    const text = serializeGlyphs(project);
    assert.match(text, /kerningRTL = \{[^]*"@MMK_R_alef" = \{[^]*-40/);
    assert.match(text, /kernLeft = alef;/);
    const { project: again } = parseGlyphs(text);
    assert.deepEqual(again.kerning.map(({ left, right, value }) => [left, right, value]).sort(), [["@MMK_L_alef", "lamed-hb", -40], ["A", "V", -50]]);
    assert.deepEqual(again.kerningClasses, project.kerningClasses);
  });

  it("changes a letter from a weight on, and reads that back", () => {
    const base = font({ dollar: 0x24, "dollar.wght600": null });
    const metrics = base.metrics;
    const project = {
      ...base,
      axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 900 }],
      masters: [{ id: "m1", name: "Regular", location: { wght: 400 }, metrics }, { id: "m2", name: "Black", location: { wght: 900 }, metrics }],
      glyphs: Object.fromEntries(Object.entries(base.glyphs).map(([name, glyph]) => [name, { ...glyph, layers: { m2: { advanceWidth: 700, contours: square(600), anchors: [], components: [] } } }])),
    } as unknown as FontProject;
    const { bytes, report } = compileVariableTTF(project, { features: generateFeatures(project) });
    assert.deepEqual([report.unsupportedFeatures, report.validation?.ok], [[], true]);
    const { project: again } = readFont(bytes);
    assert.match(again.rawFeaHeader ?? "", /conditionset where_1 \{\s+wght 600 900;\s+\} where_1;\s+variation rvrn where_1/);
    assert.deepEqual(compileVariableTTF(again, { features: generateFeatures(again) }).report.unsupportedFeatures, []);
    assert.deepEqual(compile(project).report.unsupportedFeatures, []); // nothing to say in a font without axes
  });
});
