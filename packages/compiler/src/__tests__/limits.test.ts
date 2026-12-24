// Input that does not fit a font: it has to be reported, and the font has to be valid all the same.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import type { FontProject } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableTTF, readSfntTables, validateFont, type CompileResult } from "../index.js";
import { ellipse, glyph, needsFontTools, project, rect, rng, variableProject } from "./helpers.js";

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

describe("components that glyf cannot store", () => {
  /** The bounding box of a glyph, and whether it is a composite. */
  const drawn = (result: CompileResult, gid: number) => {
    const glyf = table(result, "glyf");
    const start = table(result, "loca").getUint32(gid * 4);
    return { composite: glyf.getInt16(start) < 0, box: [2, 4, 6, 8].map((at) => glyf.getInt16(start + at)) };
  };
  const part = (baseGlyph: string, extra = {}) => ({ baseGlyph, xOffset: 0, yOffset: 0, ...extra });
  const B = 3; // after .notdef, space and A

  it("draws out scales of 2 and more, and keeps smaller ones", () => {
    const scaled = (scale: number) => {
      const p = project([box("A", 0x41), glyph("B", 0x42, [], { components: [part("A", { xScale: scale, yScale: scale })] })]);
      return compileAll(p)[0];
    };
    assert.deepEqual(drawn(scaled(2.5), B), { composite: false, box: [0, 0, 1250, 1750] });
    assert.deepEqual(drawn(scaled(2), B), { composite: false, box: [0, 0, 1000, 1400] });
    assert.deepEqual(drawn(scaled(1.5), B), { composite: true, box: [0, 0, 750, 1050] });
  });

  it("draws out offsets beyond 16 bits, which are reported like any such outline", () => {
    const p = project([box("A", 0x41), glyph("B", 0x42, [], { components: [part("A", { xOffset: -33000 }), part("A")] })]);
    const ttf = compileTTF(p);
    assert.match(ttf.report.warnings.join(), /'B' has coordinates outside the TrueType 16-bit range/);
    assert.equal(drawn(ttf, B).composite, false);
  });

  it("draws out glyphs that contain themselves", () => {
    const p = project([
      glyph("A", 0x41, [], { components: [part("B")] }),
      glyph("B", 0x42, [], { components: [part("A"), part("C")] }),
      box("C", 0x43),
    ]);
    const [ttf] = compileAll(p, /Circular.*B -> A/, /Circular.*A -> B/);
    assert.deepEqual(drawn(ttf, 2), { composite: false, box: [0, 0, 500, 700] });
    assert.deepEqual(drawn(ttf, B), { composite: false, box: [0, 0, 500, 700] });
  });

  it("draws out glyphs that are not exported", () => {
    const p = project([box("A", 0x41), box("helper", null, { export: false }), glyph("B", 0x42, [], { components: [part("helper")] })]);
    const [ttf] = compileAll(p);
    assert.deepEqual(ttf.report.warnings, []);
    assert.deepEqual(drawn(ttf, B), { composite: false, box: [0, 0, 500, 700] });
  });

  it("gives turned and nested components the box of their points", needsFontTools, () => {
    const random = rng(7);
    const parts = () => {
      const [turn, scale] = [random() * 6.3, 0.3 + random()];
      const [cos, sin] = [Math.cos(turn) * scale, Math.sin(turn) * scale];
      return { xOffset: Math.round(random() * 400), yOffset: Math.round(random() * 400), xScale: cos, yScale: cos, xyScale: sin, yxScale: -sin };
    };
    const p = project([
      glyph("O", 0x4f, [ellipse(300, 300, 300, 250)]),
      ...Array.from({ length: 30 }, (_, i) => glyph(`c${i}`, null, [], { components: [part("O", parts()), part(i > 0 ? `c${i - 1}` : "O", i % 3 === 0 ? parts() : {})].slice(0, 1 + (i % 2)) })),
    ]);
    const [ttf] = compileAll(p);
    const script = `
import io, sys
from fontTools.ttLib import TTFont
font = TTFont(io.BytesIO(sys.stdin.buffer.read()))
glyf = font["glyf"]
worst = 0
for name in glyf.keys():
    glyph = glyf[name]
    if not glyph.isComposite(): continue
    stored = [glyph.xMin, glyph.yMin, glyph.xMax, glyph.yMax]
    glyph.recalcBounds(glyf)
    worst = max(worst, *(abs(a - b) for a, b in zip(stored, [glyph.xMin, glyph.yMin, glyph.xMax, glyph.yMax])))
print(worst)`;
    // Scales are stored with 14 bits after the point, which can move a point across a rounding boundary.
    assert.ok(Number(execFileSync("python3", ["-c", script], { input: ttf.bytes })) <= 1);
  });

  it("finds composites in a font that contain each other", () => {
    const p = project([box("A", 0x41), ...["B", "C"].map((name) => glyph(name, null, [], { components: [part("A")] }))]);
    const { bytes } = compileTTF(p, { validate: false });
    const { tables } = readSfntTables(bytes);
    const view = (tag: string) => {
      const { data } = tables.find((entry) => entry.tag === tag)!;
      return new DataView(bytes.buffer, data.byteOffset, data.byteLength);
    };
    const [loca, glyf] = [view("loca"), view("glyf")];
    const setComponent = (gid: number, base: number) => glyf.setUint16(loca.getUint32(gid * 4) + 12, base);
    setComponent(B, B + 1);
    setComponent(B + 1, B);
    const messages = validateFont(bytes).errors.map(({ message }) => message);
    assert.ok(messages.includes(`glyph ${B + 1}: its component ${B} contains it`), messages.join("; "));
  });
});
