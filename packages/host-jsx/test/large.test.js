/** Documents with hundreds of artboards, which are read in parts, in an Illustrator that is slow to answer. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bundle } from "../scripts/build.mjs";
import { illustrator } from "./stand-in.mjs";

const units = { unitsPerEm: 1000, descender: -200 };
const SIZE = 200;
const letterAt = (i) => String.fromCodePoint(0x4e00 + i);

/** Artboards that somebody has made by hand, `gap` apart, with loose paths, compound paths and groups. */
function madeByHand(count, { callMs = 0, gap = 20, nameOf = letterAt } = {}) {
  const ai = illustrator(bundle(), { callMs });
  const { artboards } = ai.document;
  const layer = ai.layer("Layer 1");
  artboards.length = 0;
  for (let i = 0; i < count; i++) {
    const [x, y] = [-4000 + (i % 20) * (SIZE + gap), 4000 - Math.floor(i / 20) * (SIZE + gap)];
    artboards.add([x, y, x + SIZE, y - SIZE]).name = nameOf(i);
    const group = i % 3 === 0 ? layer.groupItems.add() : layer;
    const parent = i % 3 === 1 ? group : group.compoundPathItems.add();
    for (let s = 0; s < 3; s++) parent.pathItems.add().setEntirePath([[x + 20 + s * 30, y - 20], [x + 40 + s * 30, y - 20 - i % 50], [x + 40 + s * 30, y - 150]]);
  }
  return { ai, layer };
}

/** All parts of a reading. `between` runs before each but the first. */
function readInParts(ai, budgetMs, between = () => {}) {
  const [parts, artboards] = [[], []];
  let hasNames = false;
  do {
    if (parts.length > 0) between(parts.at(-1), artboards);
    const from = ai.clock.now;
    const part = ai.call("pullArtboards", { ...units, ...(!hasNames && { known: {} }), isMore: parts.length > 0, budgetMs });
    hasNames ||= Boolean(part.names);
    artboards.push(...part.artboards);
    parts.push({ ...part, ms: ai.clock.now - from });
    assert.ok(parts.length < 3000, "it never comes to an end");
  } while (parts.at(-1).pending > 0);
  return { parts, artboards };
}
const plain = (value) => JSON.parse(JSON.stringify(value));

describe("a large document", () => {
  it("comes to its end however slow Illustrator is, with the same letters", () => {
    const whole = madeByHand(120).ai.call("pullArtboards", units).artboards;
    for (const callMs of [0.2, 5]) {
      const { ai } = madeByHand(120, { callMs });
      const { parts, artboards } = readInParts(ai, 100);
      assert.deepEqual(plain(artboards), plain(whole), `${callMs} ms`);
      const letters = parts.filter(({ share }) => share === undefined);
      assert.deepEqual(letters[0].names, whole.map(({ glyphName }) => glyphName));
      assert.ok(letters.slice(1).every(({ names, artboards }) => !names && artboards.length > 0), letters.map(({ names, artboards, pending }) => [Boolean(names), artboards.length, pending]).join(" "));
      // Of the first artboards the last answers say nothing, and nobody asks about them
      assert.ok(letters.at(-1).ms <= Math.max(100, 200 * callMs) + 100);
    }
  });

  it("stands still for a short time only", () => {
    const { ai } = madeByHand(400, { callMs: 0.05 });
    const { parts } = readInParts(ai, 100);
    assert.ok(parts.length > 5);
    // Where the artwork is put together, every artboard is asked for its place and name
    assert.ok(Math.max(...parts.map(({ ms }) => ms)) < 300, `${Math.max(...parts.map(({ ms }) => ms))} ms`);
  });

  it("reads the others when something is deleted meanwhile, and says what is missing", () => {
    const { ai, layer } = madeByHand(60, { callMs: 0.2 });
    let gone = null;
    const { artboards } = readInParts(ai, 40, (_, read) => {
      if (gone || read.length < 5) return;
      const item = layer.list[4];
      gone = item.anchors()[0];
      const pathsIn = (own) => own.list?.flatMap(pathsIn) ?? [own];
      const list = pathsIn(item);
      item.remove();
      for (const path of list) Object.defineProperty(path, "pathPoints", { get() { throw new Error("No such element"); } });
    });
    assert.ok(gone);
    assert.equal(artboards.length, 60);
    const missing = artboards.filter(({ reason }) => reason);
    assert.deepEqual(missing.map(({ reason, unchanged }) => [reason, unchanged]), [["No such element", true]]);
  });

  it("keeps every letter on its artboard when all are scaled while they are looked at", () => {
    const { ai, layer } = madeByHand(100, { callMs: 0.2 });
    const sizes = ({ artboards }) => artboards.map(({ glyphName, drawing: { paths } }) => {
      const ys = paths.flatMap(({ points }) => points.filter((_, i) => i % 7 === 1));
      const xs = paths.flatMap(({ points }) => points.filter((_, i) => i % 7 === 0));
      return [glyphName, paths.length, Math.round(Math.max(...xs) - Math.min(...xs)), Math.round(Math.max(...ys) - Math.min(...ys))];
    });
    const before = sizes(ai.call("pullArtboards", units));
    let isScaled = false;
    readInParts(ai, 40, ({ share }) => {
      if (isScaled || !(share > 0.4)) return;
      isScaled = true;
      // Around the middle of all, which takes most of them to artboards of others
      for (const item of layer.list) item.change(([x, y]) => [x * 1.5 + 900, y * 1.5 - 1700]);
    });
    assert.ok(isScaled);
    const after = sizes(ai.call("pullArtboards", units));
    assert.deepEqual(after.map(([name, count]) => [name, count]), before.map(([name, count]) => [name, count]));
    after.forEach(([name, , width, height], i) => assert.ok(Math.abs(width - 1.5 * before[i][2]) <= 1 && Math.abs(height - 1.5 * before[i][3]) <= 1, `${name}: ${width} x ${height}`));
  });

  it("is begun anew when an artboard was added between two parts, and stops for another document", () => {
    const { ai } = madeByHand(60, { callMs: 0.2 });
    const pull = (opts) => ai.call("pullArtboards", { ...units, budgetMs: 40, ...opts });
    let part = pull({ known: {} });
    while (!part.names) part = pull({ known: {}, isMore: true });
    assert.ok(part.pending > 0);
    ai.document.artboards.add([3000, 0, 3100, -100]).name = "A";
    assert.deepEqual(pull({ isMore: true }), { artboards: [], pending: 0, isOver: true });
    assert.deepEqual(pull({ isMore: true }), { artboards: [], pending: 0, isOver: true });
    assert.deepEqual(pull({ isMore: true, document: "Other.ai" }), { artboards: [], pending: 0, isElsewhere: true });
  });

  it("looks for changes bit by bit from the first artboard on", () => {
    const { ai, layer } = madeByHand(300, { callMs: 0.05 });
    const look = () => {
      let longest = 0;
      for (;;) {
        const from = ai.clock.now;
        const { sig, pending } = ai.call("getDocumentSignature", { budgetMs: 30 });
        longest = Math.max(longest, ai.clock.now - from);
        if (!pending) return { sig, longest };
      }
    };
    const { sig, longest } = look();
    assert.ok(longest < 60, `${longest} ms`);
    assert.equal(ai.call("getDocumentSignature").sig, sig);
    layer.list[200].change(([x, y]) => [x, y + 1]);
    assert.notEqual(look().sig, sig);
  });
});

describe("artboards that somebody has made by hand", () => {
  const FONT = "<ductus:font>data</ductus:font>";
  const rectsOf = ({ document }) => document.artboards.map(({ artboardRect }) => artboardRect.join());

  it("stay as they are, also when their artwork stands out", () => {
    const { ai, layer } = madeByHand(60);
    ai.document.XMPString = FONT;
    // A stroke that goes a little beyond the edge
    layer.list[7].change(([x, y]) => [x - 26, y]);
    const before = rectsOf(ai);
    for (let i = 0; i < 3; i++) {
      assert.equal(ai.call("autoFitArtboards", { ...units, padPt: 10, gapX: 24 }).resized, 0);
      ai.call("pullArtboards", units);
    }
    assert.deepEqual(rectsOf(ai), before);
  });

  it("keep the distance that they have when a letter becomes wider", () => {
    const { ai, layer } = madeByHand(60);
    ai.document.XMPString = FONT;
    const fit = () => ai.call("autoFitArtboards", { ...units, padPt: 10, gapX: 24 });
    fit();
    const before = rectsOf(ai);
    // The first artboard of the second row; the newest item comes first
    layer.list[layer.list.length - 1 - (20 + 6 + 7)].change(([x, y]) => [x, y]);
    const [left, top] = ai.document.artboards[25].artboardRect;
    const own = layer.list.find((item) => { const [x, y] = item.geometricBounds; return x >= left && x < left + SIZE && y <= top && y > top - SIZE; });
    ai.edit(() => own.change(([x, y]) => [x + (x - left), y]));
    fit();
    const moved = rectsOf(ai).flatMap((rect, i) => (rect === before[i] ? [] : [i]));
    // It, and those after it in its row
    assert.ok(moved.every((i) => i >= 25 && i < 40), moved.join());
  });

  it("are no letters with the names that Illustrator gives them, and are counted", () => {
    for (const nameOf of [(i) => `画板 ${i + 1}`, (i) => (i === 0 ? "画板 1" : `画板 1 拷贝 ${i + 1}`), (i) => (i < 2 ? "Zeichenfläche 1 Kopie" : `Artboard ${i} copy`)]) {
      const { ai } = madeByHand(9, { nameOf });
      const { artboards, names, unnamed, unnamedCount } = ai.call("pullArtboards", units);
      assert.deepEqual([artboards, names, unnamedCount], [[], [], 9]);
      assert.deepEqual(unnamed, [0, 1, 2].map(nameOf));
    }
  });
});
