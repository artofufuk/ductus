// Input that does not fit a font: it has to be reported, and the font has to be valid all the same.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableTTF, readSfntTables, type CompileResult } from "../index.js";
import { glyph, project, rect, variableProject } from "./helpers.js";

const FORMATS: [string, (p: FontProject) => CompileResult][] = [
  ["ttf", (p) => compileTTF(p)],
  ["otf", (p) => compileOTF(p)],
];

const box = (name: string, unicode: number | null, extra = {}) => glyph(name, unicode, [rect(0, 0, 500, 700)], extra);

function table({ bytes }: CompileResult, tag: string): DataView {
  const { data } = readSfntTables(bytes).tables.find((entry) => entry.tag === tag)!;
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

/** Compiles in every static format, and checks that the font is valid and says what each of `patterns` looks for. */
function compileAll(p: FontProject, ...patterns: RegExp[]): CompileResult[] {
  return FORMATS.map(([format, compile]) => {
    const result = compile(p);
    assert.deepEqual(result.report.validation?.errors, [], format);
    for (const pattern of patterns) {
      assert.equal(result.report.warnings.filter((warning) => pattern.test(warning)).length, 1, `${format}: ${pattern}`);
    }
    return result;
  });
}

describe("values that do not fit their table", () => {
  it("reports advance widths and keeps them within 16 bits", () => {
    const p = project([box("A", 0x41, { advanceWidth: 70000 }), box("V", 0x56, { advanceWidth: -20 }), box("O", 0x4f, { advanceWidth: NaN })]);
    const results = compileAll(p, /'A'.*70000.*uses 65535/, /'V'.*-20.*uses 0/, /'O'.*NaN.*uses 0/);
    for (const result of results) {
      const hmtx = table(result, "hmtx");
      assert.deepEqual([2, 3, 4].map((gid) => hmtx.getUint16(gid * 4)), [65535, 0, 0]);
      assert.equal(table(result, "hhea").getUint16(10), 65535);
    }
  });

  it("reports metrics, kerning, anchors and components", () => {
    const p = project([
      box("A", 0x41, { anchors: [{ name: "top", x: NaN, y: 700 }, { name: "bottom", x: 0, y: -90000 }] }),
      box("V", 0x56),
      glyph("B", 0x42, [], { components: [{ baseGlyph: "A", xOffset: NaN, yOffset: 10, xScale: Infinity }] }),
    ]);
    p.metrics = { ...p.metrics, ascender: NaN, xHeight: 99999 };
    p.kerning = [
      { left: "A", right: "V", value: 50000 },
      { left: "V", right: "A", value: NaN },
    ];
    const results = compileAll(p, /ascender is NaN/, /xHeight is 99999/, /2 kerning.*A V 50000/, /'top' has no position/, /'bottom' y is -90000/, /'A' has no valid xScale, xOffset/);
    for (const result of results) assert.equal(table(result, "OS/2").getInt16(86), 32767);
  });

  it("reports the values of every master of a variable font", () => {
    const p = variableProject(1);
    p.masters[1] = { ...p.masters[1], metrics: { ...p.masters[1].metrics, capHeight: 1e6 } };
    const { id } = p.masters[2];
    p.glyphs["g0"].layers![id].advanceWidth = NaN;
    const { report } = compileVariableTTF(p);
    assert.deepEqual(report.validation?.errors, []);
    assert.equal(report.warnings.filter((w) => /master 'Black'.*advance width is NaN/.test(w)).length, 1);
    assert.equal(report.warnings.filter((w) => /Master 'Thin': metric capHeight is 1000000/.test(w)).length, 1);
  });

  it("refuses more glyphs than a font can number", () => {
    const p = project(Array.from({ length: 65534 }, (_, i) => glyph(`g${i}`, null, [])));
    for (const [, compile] of FORMATS) assert.throws(() => compile(p), /65536 glyphs; OpenType allows at most 65535/);
  });

  it("leaves a project within the limits alone", () => {
    const p = project([box("A", 0x41, { advanceWidth: 32767 }), box("V", 0x56, { advanceWidth: 0 })]);
    p.kerning = [{ left: "A", right: "V", value: -32768 }];
    for (const { report } of compileAll(p)) assert.deepEqual(report.warnings, []);
  });
});
