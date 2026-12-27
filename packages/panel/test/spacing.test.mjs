/** The tables of the spacing panel. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const [{ emptyLinesAfter, factRows, letterRows, lettersWith, pairRows, pairsWith, reportOf }] = await loadModules("/src/views/spacing/rows.ts");
const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
const glyph = (name, unicode, width, right) => ({
  name, unicode, character: unicode === null ? undefined : String.fromCodePoint(unicode), status: "draft", advanceWidth: width, anchors: [], components: [],
  contours: right ? [{ closed: true, nodes: [at(50, -10), at(right, -10), at(right, 700)] }] : [],
});
const metrics = { unitsPerEm: 1000, italicAngle: 0, xHeight: 500 };
const kerning = [{ left: "V", right: "A", value: -40 }, { left: "V", right: "V", value: 5 }];
const glyphs = Object.fromEntries([glyph(".notdef", null, 500, 450), glyph("space", 32, 260), glyph("V", 86, 600, 560), glyph("A", 65, 640, 600), glyph("empty", null, 400)].map((own) => [own.name, own]));
const project = { metrics, masters: [{ id: "m", location: {}, metrics }], axes: [], activeMasterId: "m", kerning, kerningClasses: { left: {}, right: {} }, glyphs };

describe("the spacing panel", () => {
  it("lists the letters by name, with their sides and how many pairs they are in", () => {
    const rows = letterRows(project, kerning);
    assert.deepEqual(rows.map(({ name }) => name), ["A", "empty", "V"]);
    assert.deepEqual(rows[0], { name: "A", char: "A", uHex: "U+0041", lsb: 50, rsb: 40, width: 640, hasOutline: true, pairs: 1 });
    assert.deepEqual([rows[1].uHex, rows[1].hasOutline, rows[2].pairs], ["----", false, 2]);
    assert.deepEqual(lettersWith(rows, "u+0056").map(({ name }) => name), ["V"]);
    assert.equal(lettersWith(rows, ""), rows);
  });

  it("lists each pair of a letter once, those with kerning first", () => {
    const rows = pairRows(glyphs, project, "V");
    assert.deepEqual(rows.map(({ left, right }) => `${left} ${right}`), ["V A", "V V", "A V", "V empty", "empty V"]);
    assert.deepEqual(rows.map(({ value, isExplicit }) => [value, isExplicit]), [[-40, true], [5, true], [0, false], [0, false], [0, false]]);
    assert.deepEqual(pairsWith(rows, "v a").map(({ value }) => value), [-40]);
    assert.match(reportOf(letterRows(project, kerning), "V", rows), /# Kerning \(V\)\nV\/A\t-40\nV\/V\t5$/);
  });

  it("says what there is to know about a letter, also when it is empty", () => {
    const factsOf = (...args) => Object.fromEntries(factRows(...args).map(({ key, val }) => [key, val]));
    const facts = factsOf("V", { ...glyphs.V, leftMetricsKey: "=A" }, glyphs.V, [{ code: "KINK", severity: "warning", message: "" }]);
    assert.deepEqual([facts.unicode, facts["bbox.y"], facts.size, facts.topology, facts.keys], ["U+0056", "-10..700", "510×710", "1c · 3n", "L=A"]);
    assert.match(facts.preflight, /\(1\)$/);
    assert.deepEqual([factsOf("", undefined, null, []).glyph, factsOf("a", undefined, null, []).unicode, factsOf("a", undefined, null, []).preflight], ["—", "U+0061", "OK"]);
    assert.deepEqual([emptyLinesAfter(0), emptyLinesAfter(5), emptyLinesAfter(50)], [19, 15, 0]);
  });
});
