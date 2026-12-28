/** Changing many letters in a panel, and what comes back from the artboards. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const calls = [];
const listeners = new Map();
let answer = () => ({ ok: true, result: { replaced: 0 } });
globalThis.window = Object.assign(globalThis, {
  __adobe_cep__: {
    evalScript: (script, done) => setTimeout(() => {
      const [, name, json] = /DuctusHost\.(\w+)\((.*)\)/s.exec(script) ?? [];
      if (name) calls.push([name, JSON.parse(json)]);
      done(JSON.stringify(answer(name)));
    }, 5),
    addEventListener: (type, listener) => listeners.set(type, listener),
    dispatchEvent: ({ type, data }) => type.endsWith("writing") && calls.push(["tell", JSON.parse(data).isBusy]),
  },
});

const [{ transformedBy, isAsLeft }, { mergeReading }, { changedOnArtboards, isWritingBack, writeChangesBack }, { packGlyphs, unpackGlyphs }] = await loadModules("/src/lib/transform-fields.ts", "/src/lib/merge-reading.ts", "/src/lib/write-back.ts", "@ductus/font-engine");

const point = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
const box = (x0, y0, x1, y1) => ({ closed: true, nodes: [point(x0, y0), point(x1, y0), point(x1, y1), point(x0, y1)] });
const glyph = (name, advanceWidth, contours, more) => ({ name, unicode: null, status: "draft", advanceWidth, contours, anchors: [], components: [], ...more });
const font = (glyphs) => ({ metrics: { unitsPerEm: 1000, descender: -200 }, masters: [{ id: "m", name: "Regular", location: {} }], axes: [], activeMasterId: "m", kerning: [{ left: "n", right: "o", value: -20 }], glyphs: Object.fromEntries(glyphs.map((own) => [own.name, own])) });
const plain = { wh: 0, wv: 0, sx: 100, sy: 100, sl: 0, rot: 0, dx: 0, dy: 0 };
const pull = (name, width, x) => ({ glyphName: name, key: `${name}${width}`, advanceWidthPt: width, drawing: { origin: [0, 0], unitsPerPoint: 1, yDown: false, paths: [{ closed: true, pathPoints: [[x, 0], [x + 50, 0], [x + 50, 50]].map((at) => ({ anchor: at, leftDirection: at, rightDirection: at, pointType: "corner" })) }] } });
const until = async (isDone) => { for (let i = 0; i < 400 && !isDone(); i++) await new Promise((resolve) => setTimeout(resolve, 10)); };

describe("changing many letters", () => {
  const letters = () => font([glyph("space", 260, []), glyph("n", 500, [box(50, 0, 450, 500)]), glyph("o", 520, [box(40, 0, 480, 500)])]);

  it("scales from the letters as they were, however often the field is changed", () => {
    const from = letters();
    let project = from;
    for (const sx of [105, 110, 115, 120]) project = transformedBy(project, from, ["n", "o"], true, { ...plain, sx, sy: sx });
    assert.deepEqual(["space", "n", "o"].map((name) => project.glyphs[name].advanceWidth), [312, 600, 624]);
    assert.deepEqual([project.glyphs.n.contours[0].nodes[2].x, project.glyphs.n.contours[0].nodes[2].y, project.kerning[0].value], [540, 600, -24]);
    assert.ok(isAsLeft(transformedBy(project, from, ["n", "o"], true, plain), from, ["n", "o"], true));
  });

  it("begins anew after widths, anchors or kerning were changed elsewhere", () => {
    const from = letters();
    const made = transformedBy(from, from, ["n", "o"], true, { ...plain, sx: 110 });
    const withN = (change) => ({ ...made, glyphs: { ...made.glyphs, n: { ...made.glyphs.n, ...change } } });
    assert.ok(isAsLeft({ ...made }, made, ["n", "o"], true));
    assert.ok(!isAsLeft({ ...made, kerning: [{ left: "n", right: "o", value: -80 }] }, made, ["n", "o"], true));
    assert.ok(isAsLeft({ ...made, kerning: [] }, made, ["n"], false), "kerning is no matter of single letters");
    assert.ok(!isAsLeft(withN({ advanceWidth: 700 }), made, ["n", "o"], true));
    assert.ok(!isAsLeft(withN({ anchors: [{ name: "top", x: 1, y: 2 }] }), made, ["n", "o"], true));
    assert.ok(isAsLeft(withN({ anchors: [] }), made, ["n", "o"], true), "a letter that was read back is another object");
  });

  it("goes through a large font without leaving the points of all its letters in memory", () => {
    const packedFont = (width) => font(unpackGlyphs(packGlyphs([glyph("n", width, [box(50, 0, 450, 500)], { sourceDrawing: {} }), glyph("o", 520, [box(40, 0, 480, 500)], { sourceDrawing: {} })])));
    const [from, same, wider] = [packedFont(500), packedFont(500), packedFont(600)];
    assert.ok(isAsLeft(from, same, ["n", "o"], true));
    assert.deepEqual([changedOnArtboards(from, same), changedOnArtboards(from, wider)], [[], ["n"]]);
    const next = transformedBy(from, from, ["n", "o"], true, { ...plain, sy: 50 });
    assert.deepEqual(changedOnArtboards(from, next), ["n", "o"]);
    for (const own of [from, same, wider, next].flatMap(({ glyphs }) => Object.values(glyphs))) {
      for (const key of Object.getOwnPropertySymbols(own)) assert.ok(!Array.isArray(own[key]), `the points of ${own.name}`);
    }
  });

  it("leaves the direction of paths alone when it only scales them", () => {
    const from = font([glyph("n", 500, [{ closed: true, nodes: box(50, 0, 450, 500).nodes.reverse() }])]);
    const { nodes } = transformedBy(from, from, ["n"], false, { ...plain, sy: 200 }).glyphs.n.contours[0];
    assert.deepEqual(nodes.map(({ x, y }) => [x, y]), [[50, 1000], [450, 1000], [450, 0], [50, 0]]);
  });

  it("slants letters to the side and not along the line", () => {
    const from = letters();
    const { nodes } = transformedBy(from, from, ["n"], false, { ...plain, sl: 45 }).glyphs.n.contours[0];
    assert.deepEqual(nodes.map(({ x, y }) => [x, y]), [[50, 0], [450, 0], [950, 500], [550, 500]]);
  });

  it("keeps what was changed in the panel while the artboards were read", () => {
    const start = letters();
    const now = transformedBy(start, start, ["n"], false, { ...plain, sx: 200 });
    const { project, keys } = mergeReading(start, start, now, [pull("n", 500, 60), pull("o", 530, 60)]);
    assert.equal(project.glyphs.n, now.glyphs.n);
    assert.equal(project.glyphs.o.advanceWidth, 530);
    assert.deepEqual([...keys.keys()], ["o"]);
    // The part of a large font that was read before the edit stays read
    const read = mergeReading(start, start, start, [pull("o", 540, 60), { glyphName: "n", key: "", pending: true }]).project;
    const later = mergeReading(start, read, now, [{ glyphName: "o", key: "o540", unchanged: true }, pull("n", 500, 60)]).project;
    assert.deepEqual([later.glyphs.o.advanceWidth, later.glyphs.n], [540, now.glyphs.n]);
  });

  it("writes changed letters with their widths, in parts, one after the other and the latest state only", async () => {
    const from = font(Array.from({ length: 300 }, (_, i) => glyph(`g${i}`, 500, [box(0, 0, 400, i + 1)])));
    const names = Object.keys(from.glyphs);
    const wide = (sx) => transformedBy(from, from, names, true, { ...plain, sx });
    assert.equal(changedOnArtboards(from, wide(110)).length, 300);
    assert.deepEqual(changedOnArtboards(from, { ...from, kerning: [] }), []);
    answer = (name) => {
      // Somebody goes on while the first part is drawn
      if (calls.filter(([own]) => own === name).length === 1) writeChangesBack(wide(110), wide(150));
      return { ok: true, result: { replaced: 0 } };
    };
    writeChangesBack(from, wide(110));
    assert.ok(isWritingBack());
    await until(() => !isWritingBack());
    const parts = calls.filter(([name]) => name === "replaceOutlines").map(([, { glyphs }]) => glyphs);
    assert.ok(parts.length > 2 && parts.every((part) => part.length <= 120));
    const last = Object.fromEntries(parts.flat().map((own) => [own.glyphName, own]));
    assert.ok(names.every((name) => last[name].advanceWidth === 750 && last[name].room.right === 600));
    assert.deepEqual([calls[0], calls.at(-1)], [["tell", true], ["tell", false]]);
  });

  it("does not read while another panel writes", () => {
    const [, listener] = [...listeners].find(([type]) => type.endsWith("writing"));
    listener({ data: JSON.stringify({ sourceId: "other", isBusy: true }) });
    assert.ok(isWritingBack());
    listener({ data: JSON.stringify({ sourceId: "other", isBusy: false }) });
    assert.ok(!isWritingBack());
  });
});
