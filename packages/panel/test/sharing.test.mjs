/** The font in several panels, in the document and for older browsers. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { loadModules } from "./load.mjs";

// What Illustrator gives a panel of Node
globalThis.window = { cep_node: { require: (id) => ({ zlib: { deflateRawSync, inflateRawSync }, buffer: { Buffer } })[id] } };

const [{ SharedProject }, { FontParts, decodeFontData, encodeFontData, isSameFont, LARGE_FONT }, { clone }] = await loadModules("/src/lib/project-sync.ts", "/src/lib/font-data.ts", "/src/lib/old-browsers.ts");

const point = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
const glyph = (name, width) => ({ name, unicode: null, status: "draft", advanceWidth: width, contours: [{ closed: true, nodes: [point(0, 0), point(width, 0), point(0, width)] }] });
const font = (count) => ({
  schemaVersion: "1.0",
  id: "f",
  familyName: "Test",
  metrics: { unitsPerEm: 1000 },
  masters: [{ id: "m", name: "Regular", location: {} }],
  axes: [],
  instances: [],
  activeMasterId: "m",
  kerning: [],
  glyphs: Object.fromEntries(Array.from({ length: count }, (_, i) => [`g${i}`, glyph(`g${i}`, i + 1)])),
});
const withGlyph = (project, own) => ({ ...project, glyphs: { ...project.glyphs, [own.name]: own } });
const sent = (message) => JSON.parse(JSON.stringify(message));

describe("the font in several panels", () => {
  const files = new Map();
  const store = { leave: (project, revision) => Boolean(files.set("sync", { project, revision })), read: (revision) => (files.get("sync")?.revision === revision ? files.get("sync").project : null) };
  const noFiles = { leave: () => false, read: () => null };
  const pair = (own = noFiles) => [new SharedProject("a", own, false), new SharedProject("b", own, false)];

  it("tells an edit as what has changed", () => {
    const [a, b] = pair();
    const project = font(3000);
    assert.deepEqual(b.hear(sent(a.tellAll(project, "g1"))), { project, selected: "g1" });
    const { cleared: _none, ...fields } = { ...project, note: "new", cleared: 1 };
    const edited = withGlyph({ ...fields, kerning: [{ left: "g1", right: "g2", value: -20 }] }, glyph("g7", 555));
    const message = a.tell(edited, "g7");
    assert.ok(JSON.stringify(message).length < 1500, `${JSON.stringify(message).length} characters for one letter`);
    const heard = b.hear(sent(message));
    assert.deepEqual(heard, { project: edited, selected: "g7" });
    assert.equal(a.tell(edited, "g7"), null);
    assert.equal(b.tell(heard.project, "g7"), null, "what was heard is not told again");
    // And the other way
    const { g3: _gone, ...glyphs } = heard.project.glyphs;
    const shorter = { ...heard.project, glyphs };
    delete shorter.note;
    const back = a.hear(sent(b.tell(shorter, "g1")));
    assert.deepEqual(back.project, shorter);
    assert.equal(back.project.glyphs.g9, edited.glyphs.g9, "glyphs that have not changed are the same objects");
  });

  it("tells the whole font to one that has missed something", () => {
    const [a, b] = pair(store);
    let project = font(10);
    b.hear(sent(a.tellAll(project, "g1")));
    a.tell((project = withGlyph(project, glyph("g1", 50))), "g1");
    assert.equal(b.hear(sent(a.tell((project = withGlyph(project, glyph("g2", 60))), "g1"))), "missed");
    const whole = a.tellAll(project, "g1");
    assert.equal(whole.parts, null, "in a file");
    assert.deepEqual(b.hear(sent(whole)).project, project);
    assert.equal(b.hear(sent(a.tellAll(project, "g1"))), null, "asked for by a third panel");
  });

  it("puts the font in the message for a panel that cannot read the file", () => {
    const [a, b] = pair(store);
    const project = font(10);
    const inFile = a.tellAll(project, "g1");
    // Another Illustrator has left its font there
    files.clear();
    assert.equal(b.hear(sent(inFile)), "missed");
    const whole = a.tellAll(project, "g1", true);
    assert.equal(whole.revision, inFile.revision, "for the others there is nothing new");
    assert.deepEqual(b.hear(sent(whole)).project, project);
  });

  it("tells the whole font when the glyphs are in another order", () => {
    const [a, b] = pair();
    const project = font(5);
    b.hear(sent(a.tellAll(project, "g1")));
    const turned = { ...project, glyphs: Object.fromEntries(Object.entries(project.glyphs).reverse()) };
    assert.deepEqual(Object.keys(b.hear(sent(a.tell(turned, "g1"))).project.glyphs), Object.keys(turned.glyphs));
  });
});

describe("a large font in the document", () => {
  const rest = async () => {};
  /** The document as the host script keeps it. */
  function document() {
    const own = { data: "", written: [], staged: {} };
    own.write = async ({ parts, count, from, stamp, isFirst, isLast }) => {
      if (isFirst) own.staged = {};
      for (const { index, text } of parts) own.staged[index] = text;
      own.written.push(...parts.map(({ index }) => index));
      if (!isLast) return "staged";
      const [mark, ...known] = own.data.split(";");
      if (from !== null && mark !== `zp:${from}`) return "again";
      own.data = [`zp:${stamp}`, ...Array.from({ length: count }, (_, i) => own.staged[i] ?? known[i])].join(";");
      return "written";
    };
    return own;
  }

  it("is saved in parts, of which an edit writes one", async () => {
    const project = font(LARGE_FONT + 100);
    const [parts, saved] = [new FontParts(), document()];
    assert.ok(await parts.save(project, saved.write, rest));
    assert.deepEqual(decodeFontData(saved.data), project);
    saved.written = [];
    const edited = withGlyph(withGlyph(project, glyph("g300", 1)), glyph("extra", 5));
    assert.ok(await parts.save(edited, saved.write, rest));
    assert.equal(saved.written.length, 2);
    assert.ok(isSameFont(decodeFontData(saved.data), edited));
    saved.written = [];
    assert.ok(await parts.save(edited, saved.write, rest));
    assert.deepEqual(saved.written, []);

    const read = await FontParts.read(saved.data, rest);
    assert.ok(isSameFont(read.project, edited));
    await read.parts.save(withGlyph(read.project, glyph("g1", 9)), saved.write, rest);
    assert.equal(saved.written.length, 1);
  });

  it("is written whole when the document has other data than expected", async () => {
    const project = font(LARGE_FONT);
    const [parts, saved] = [new FontParts(), document()];
    await parts.save(project, saved.write, rest);
    saved.data = encodeFontData(font(3));
    const edited = withGlyph(project, glyph("g5", 1));
    assert.ok(await parts.save(edited, saved.write, rest));
    assert.ok(isSameFont(decodeFontData(saved.data), edited));
    assert.equal(await parts.save(project, async () => "gone", rest), false);
  });

  it("still reads the data of earlier versions", () => {
    const project = font(3);
    assert.deepEqual(decodeFontData(encodeURIComponent(JSON.stringify(project))), project);
    assert.deepEqual(decodeFontData(`z:${deflateRawSync(JSON.stringify(project)).toString("base64")}`), project);
    assert.equal(decodeFontData("zp:x;broken"), null);
  });
});

describe("copies of data in browsers without structuredClone", () => {
  it("are as the browser's own", () => {
    const shared = { list: [1, undefined, NaN, -0], when: new Date(5), pattern: /a/gi };
    const value = { shared, again: shared, map: new Map([[{ k: 1 }, new Set([1, "2"])]]), bytes: new Uint8Array([1, 2, 3]).subarray(1), nothing: null, missing: undefined };
    value.self = value;
    const own = clone(value);
    assert.deepEqual(own, structuredClone(value));
    assert.equal(own.self, own);
    assert.equal(own.again, own.shared);
    assert.notEqual(own.shared, shared);
    assert.throws(() => clone({ run() {} }), TypeError);
  });
});
