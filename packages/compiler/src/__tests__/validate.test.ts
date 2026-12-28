// validateFont: compiled fonts check clean, corrupted copies are reported
// without throwing or hanging.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Gradient } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableOTF, compileVariableTTF, validateFont, type ValidationReport } from "../index.js";
import { FEA, glyph, project, rect, rng, sampleProject, variableProject } from "./helpers.js";

function colorV1Project() {
  const linear: Gradient = {
    type: "linear",
    stops: [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff" }],
    start: [0, 0],
    end: [0, 700],
    side: [-500, 0],
  };
  return project([glyph("A", 0x41, [{ ...rect(50, 0, 550, 700), fill: "#808080", gradient: linear }])]);
}

function fonts(): [string, Uint8Array][] {
  const cps = (s: string) => [...s].map((c) => c.codePointAt(0)!);
  return [
    ["ttf", compileTTF(sampleProject()).bytes],
    ["ttf with features", compileTTF(sampleProject(), { features: FEA }).bytes],
    ["ttf at 2048 upm", compileTTF(sampleProject(2048), { features: FEA }).bytes],
    ["otf", compileOTF(sampleProject(), { features: FEA }).bytes],
    ["variable", compileVariableTTF(variableProject(1)).bytes],
    ["variable 2", compileVariableTTF(variableProject(7), { features: FEA }).bytes],
    ["variable otf", compileVariableOTF(variableProject(1)).bytes],
    ["color v1", compileTTF(colorV1Project()).bytes],
    ["subset ttf", compileTTF(sampleProject(), { features: FEA, subset: { codepoints: cps("Afi") } }).bytes],
    ["subset otf", compileOTF(sampleProject(), { features: FEA, subset: { codepoints: cps("AV") } }).bytes],
  ];
}

interface Dir { tag: string; entry: number; offset: number; length: number }
function directory(b: Uint8Array): Dir[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Dir[] = [];
  for (let i = 0; i < v.getUint16(4); i++) {
    const o = 12 + i * 16;
    out.push({ tag: String.fromCharCode(...b.subarray(o, o + 4)), entry: o, offset: v.getUint32(o + 8), length: v.getUint32(o + 12) });
  }
  return out;
}
function table(b: Uint8Array, tag: string): Dir {
  const d = directory(b).find((t) => t.tag === tag);
  assert.ok(d, tag);
  return d;
}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const mentions = (r: ValidationReport, tbl: string, re: RegExp) => r.errors.some((e) => e.table === tbl && re.test(e.message));

describe("validateFont", () => {
  it("passes every font the compiler writes", () => {
    for (const [name, bytes] of fonts()) {
      const r = validateFont(bytes);
      assert.deepEqual(r.errors, [], name);
      assert.equal(r.ok, true, name);
    }
  });

  it("adds the result to the compile report unless validate is false", () => {
    assert.equal(compileTTF(sampleProject()).report.validation?.ok, true);
    assert.equal(compileOTF(sampleProject()).report.validation?.ok, true);
    assert.equal(compileVariableTTF(variableProject(1)).report.validation?.ok, true);
    assert.equal(compileTTF(sampleProject(), { validate: false }).report.validation, undefined);
    assert.equal(compileVariableTTF(variableProject(1), { validate: false }).report.validation, undefined);
  });

  it("reports a wrong table checksum and checkSumAdjustment", () => {
    const b = compileTTF(sampleProject()).bytes.slice();
    const name = table(b, "name");
    b[name.offset + name.length - 1] ^= 0x5a;
    const r = validateFont(b);
    assert.ok(mentions(r, "name", /checksum/), JSON.stringify(r.errors));
    assert.ok(mentions(r, "head", /checkSumAdjustment/));
  });

  it("reports an unsorted table directory", () => {
    const b = compileTTF(sampleProject()).bytes.slice();
    const first = b.slice(12, 28);
    b.copyWithin(12, 28, 44);
    b.set(first, 28);
    assert.ok(mentions(validateFont(b), "sfnt", /not sorted/));
  });

  it("reports truncated tables and files", () => {
    const b = compileTTF(sampleProject()).bytes.slice();
    view(b).setUint32(table(b, "hhea").entry + 12, 10);
    assert.ok(mentions(validateFont(b), "hhea", /needs 36/));
    for (const len of [0, 5, 12, 40, 200, 1000]) {
      const r = validateFont(compileTTF(sampleProject()).bytes.slice(0, len));
      assert.equal(r.ok, false, String(len));
    }
  });

  it("reports loca offsets that go backwards", () => {
    const b = compileTTF(sampleProject()).bytes.slice();
    const long = view(b).getInt16(table(b, "head").offset + 50) === 1;
    const loca = table(b, "loca");
    const v = view(b);
    if (long) v.setUint32(loca.offset + 8, v.getUint32(loca.offset + 12) + 4);
    else v.setUint16(loca.offset + 4, v.getUint16(loca.offset + 6) + 2);
    assert.ok(mentions(validateFont(b), "loca", /decrease/));
  });

  it("reports a cmap format 4 subtable that does not end at 0xFFFF", () => {
    const b = compileTTF(sampleProject()).bytes.slice();
    const v = view(b);
    const cmap = table(b, "cmap");
    let found = false;
    for (let i = 0; i < v.getUint16(cmap.offset + 2); i++) {
      const st = cmap.offset + v.getUint32(cmap.offset + 8 + i * 8);
      if (v.getUint16(st) !== 4) continue;
      const segX2 = v.getUint16(st + 6);
      v.setUint16(st + 14 + segX2 - 2, 0xfffe);
      found = true;
    }
    assert.ok(found);
    assert.ok(mentions(validateFont(b), "cmap", /0xFFFF/));
  });

  it("reports a coverage glyph past numGlyphs", () => {
    const b = compileTTF(sampleProject(), { features: FEA }).bytes.slice();
    const v = view(b);
    const gsub = table(b, "GSUB").offset;
    const lookups = gsub + v.getUint16(gsub + 8);
    const lookup = lookups + v.getUint16(lookups + 2);
    const sub = lookup + v.getUint16(lookup + 6);
    const cov = sub + v.getUint16(sub + 2);
    if (v.getUint16(cov) === 1) v.setUint16(cov + 4 + (v.getUint16(cov + 2) - 1) * 2, 0x7fff);
    else v.setUint16(cov + 4 + (v.getUint16(cov + 2) - 1) * 6 + 2, 0x7fff);
    assert.ok(mentions(validateFont(b), "GSUB", /numGlyphs/));
  });

  it("reports glyph points outside the bounding box and bad components", () => {
    const b = compileTTF(sampleProject()).bytes.slice();
    const v = view(b);
    const long = v.getInt16(table(b, "head").offset + 50) === 1;
    const loca = table(b, "loca").offset;
    const glyf = table(b, "glyf").offset;
    const numGlyphs = v.getUint16(table(b, "maxp").offset + 4);
    const at = (i: number) => (long ? v.getUint32(loca + i * 4) : v.getUint16(loca + i * 2) * 2);
    let simple = false, composite = false;
    for (let g = 0; g < numGlyphs; g++) {
      if (at(g + 1) === at(g)) continue;
      const o = glyf + at(g);
      const nc = v.getInt16(o);
      if (nc > 0 && !simple) { v.setInt16(o + 6, v.getInt16(o + 2)); simple = true; }
      if (nc < 0 && !composite) { v.setUint16(o + 12, numGlyphs + 3); composite = true; }
    }
    assert.ok(simple && composite);
    const r = validateFont(b);
    assert.ok(mentions(r, "glyf", /outside its bounding box/), JSON.stringify(r.errors));
    assert.ok(mentions(r, "glyf", /past numGlyphs/));
  });

  it("does not accept WOFF2 or other non-sfnt data", () => {
    assert.ok(mentions(validateFont(new TextEncoder().encode("wOF2" + "\0".repeat(60))), "sfnt", /WOFF/));
    assert.equal(validateFont(new Uint8Array(0)).ok, false);
    assert.equal(validateFont(new Uint8Array(4096).fill(0xff)).ok, false);
  });

  it("reports random byte flips without throwing or hanging", () => {
    const random = rng(20261224);
    const sources = fonts().map(([, b]) => b);
    let count = 0;
    for (let i = 0; i < 400; i++) {
      const b = sources[i % sources.length].slice();
      const flips = 1 + Math.floor(random() * 8);
      const done = new Set<number>();
      for (let k = 0; k < flips; k++) {
        const p = Math.floor(random() * b.length);
        if (done.has(p)) continue;
        done.add(p);
        b[p] ^= 1 + Math.floor(random() * 255);
      }
      const start = Date.now();
      const r = validateFont(b);
      assert.ok(Date.now() - start < 2000, `case ${i} took too long`);
      assert.equal(r.ok, false, `case ${i}`);
      count++;
    }
    assert.equal(count, 400);
  });

  it("stays bounded on hostile counts", () => {
    const b = compileTTF(sampleProject(), { features: FEA }).bytes.slice();
    const v = view(b);
    v.setUint16(table(b, "maxp").offset + 4, 0xffff);
    v.setUint16(table(b, "hhea").offset + 34, 0xffff);
    const gsub = table(b, "GSUB").offset;
    v.setUint16(gsub + v.getUint16(gsub + 8), 0xffff);
    const r = validateFont(b);
    assert.equal(r.ok, false);
  });

  it("reports corrupted CPAL, COLR, fvar, HVAR, MVAR and STAT tables", () => {
    const colorFont = compileTTF(colorV1Project()).bytes;
    const badCpal = colorFont.slice();
    view(badCpal).setUint16(table(badCpal, "CPAL").offset + 4, 0);
    assert.ok(mentions(validateFont(badCpal), "CPAL", /numPalettes/));

    const badColr = colorFont.slice();
    const colrAt = table(badColr, "COLR").offset;
    view(badColr).setUint32(colrAt + 22, 0xfffffff0);
    assert.ok(mentions(validateFont(badColr), "COLR", /clipListOffset/));

    const varFont = compileVariableTTF(variableProject(1)).bytes;
    const badFvar = varFont.slice();
    const fvarAt = table(badFvar, "fvar").offset;
    const axesAt = fvarAt + view(badFvar).getUint16(fvarAt + 4);
    view(badFvar).setInt32(axesAt + 4, view(badFvar).getInt32(axesAt + 12) + 65536);
    assert.ok(mentions(validateFont(badFvar), "fvar", /out-of-order/));

    const badHvar = varFont.slice();
    view(badHvar).setUint32(table(badHvar, "HVAR").offset + 4, 0);
    assert.ok(mentions(validateFont(badHvar), "HVAR", /itemVariationStoreOffset/));

    const badMvar = varFont.slice();
    const mvarAt = table(badMvar, "MVAR").offset;
    const mvarCount = view(badMvar).getUint16(mvarAt + 8);
    if (mvarCount >= 2) {
      const mvarSize = view(badMvar).getUint16(mvarAt + 6);
      const first = badMvar.slice(mvarAt + 12, mvarAt + 12 + mvarSize);
      badMvar.copyWithin(mvarAt + 12, mvarAt + 12 + mvarSize, mvarAt + 12 + mvarSize * 2);
      badMvar.set(first, mvarAt + 12 + mvarSize);
      assert.ok(mentions(validateFont(badMvar), "MVAR", /not sorted/));
    }

    const badStat = varFont.slice();
    const statAt = table(badStat, "STAT").offset;
    const valuesAt = statAt + view(badStat).getUint32(statAt + 14);
    const firstValue = valuesAt + view(badStat).getUint16(valuesAt);
    view(badStat).setUint16(firstValue, 99);
    assert.ok(mentions(validateFont(badStat), "STAT", /unknown format/));
  });
});
