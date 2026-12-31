/** The fixed places of the usual letters, arranging a document as they are, and artboards that make room for others. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bundle } from "../scripts/build.mjs";
import { illustrator } from "./stand-in.mjs";

const metrics = { unitsPerEm: 1000, ascender: 800, capHeight: 720, xHeight: 520, baseline: 0, descender: -200 };
const units = { unitsPerEm: 1000, descender: -200 };
const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y });
const stroke = (from, to) => [{ closed: true, nodes: [at(from, 0), at(to, 0), at(to, 700), at(from, 700)] }];
const CAPITALS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const chart = { rows: 21, seats: Object.fromEntries([[...CAPITALS].map((name, i) => [name, [0, i]]), [..."abcdefghijklmnopqrstuvwxyz"].map((name, i) => [name, [1, i]])].flat()) };

function begin(withDocument = true) {
  const ai = illustrator(bundle());
  if (withDocument) ai.call("prepareDocument", { layerName: "Master_Regular" });
  const board = (name) => ai.document.artboards.find((own) => own.name === name);
  const open = (glyphName, width = 600, more = {}) => ai.call("openOrCreateGlyphArtboard", { glyphName, metrics, advanceWidth: width, contours: stroke(40, width - 40), layerName: "Master_Regular", chart, ...more });
  const letter = (name) => ai.layer("Master_Regular").list.find((item) => item.name === `Glyph_${name}`);
  const x = (name) => board(name).artboardRect[0];
  const y = (name) => board(name).artboardRect[1];
  /** Every letter has its drawing and its guides on its own artboard. */
  const assertTogether = (names) => {
    for (const name of names) {
      const [left, top, right, bottom] = board(name).artboardRect;
      const [from, , to] = letter(name).geometricBounds;
      assert.ok(from >= left && to <= right, `${name} is off its artboard: ${[from, to]} on ${[left, right]}`);
      const lines = ai.layer("Ductus_Metrics").list.filter(({ geometricBounds: [l, t, r] }) => Math.abs(l - left) < 1 && Math.abs(r - right) < 1 && t <= top + 1 && t >= bottom - 1);
      assert.equal(lines.filter((line) => /baseline/i.test(line.name)).length, 1, `the baseline of ${name}`);
    }
  };
  const assertApart = () => {
    const rects = ai.document.artboards.map(({ artboardRect }) => artboardRect);
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] >= b[1] || b[3] >= a[1], `${a} lies on ${b}`)));
  };
  return { ai, board, open, letter, x, y, assertTogether, assertApart };
}

describe("the chart", () => {
  it("leaves the place of C free between B and D, and C takes it", () => {
    const { ai, open, x, y, assertTogether, assertApart } = begin();
    for (const name of ["A", "D", "B"]) open(name);
    const step = x("B") - x("A");
    assert.ok(Math.abs(x("D") - x("A") - 3 * step) < 0.01);
    assert.equal(ai.document.artboards.length, 3);
    open("C");
    assert.ok(Math.abs(x("C") - x("A") - 2 * step) < 0.01);
    assert.equal(new Set(["A", "B", "C", "D"].map(y)).size, 1);
    assertTogether(["A", "B", "C", "D"]);
    assertApart();
  });

  it("is the same whichever letter comes first", () => {
    const { open, x, y } = begin();
    for (const name of ["D", "b", "A"]) open(name);
    assert.ok(x("A") < x("D"));
    assert.ok(Math.abs((x("D") - x("A")) / 3 - (x("b") - x("A"))) < 0.01);
    assert.ok(y("b") < y("A"));
  });

  it("puts letters that it does not have below it, one after the other", () => {
    const { open, x, y, assertApart } = begin();
    for (const name of ["A", "uni4E00", "uni4E01", "z"]) open(name);
    assert.ok(y("uni4E00") < y("z"));
    assert.equal(y("uni4E00"), y("uni4E01"));
    assert.ok(x("uni4E01") > x("uni4E00"));
    open("a");
    assertApart();
  });

  it("moves the next letters on when one is wider than its place, with all that is on them", () => {
    const { open, x, assertTogether, assertApart } = begin();
    for (const name of ["A", "D", "E", "Z"]) open(name);
    const before = x("Z");
    open("C", 1700);
    assertTogether(["A", "C", "D", "E", "Z"]);
    assertApart();
    assert.equal(x("Z"), before);
    assert.ok(x("C") < x("D") && x("D") < x("E"));
    open("B");
    assertApart();
    assertTogether(["A", "B", "C", "D", "E", "Z"]);
  });

  it("is not forced on a document that is arranged in another way", () => {
    const { open, x, board, assertApart } = begin();
    for (const name of ["Q", "A", "T", "B"]) open(name, 600, { chart: undefined });
    open("D");
    assert.ok(x("D") > board("B").artboardRect[2]);
    assertApart();
  });
});

describe("arranging a document", () => {
  const arrange = (ai, order = []) => ai.call("arrangeArtboards", { ...units, chart, order });

  it("puts every letter in its place, and one undo brings all back", () => {
    const { ai, open, x, y, board, assertTogether, assertApart } = begin();
    const names = ["Q", "a", "B", "uni4E01", "A", "uni4E00", "T"];
    for (const name of names) open(name, name === "Q" ? 1500 : 600, { chart: undefined });
    const before = names.map((name) => board(name).artboardRect);
    assert.deepEqual(arrange(ai, ["uni4E00", "uni4E01"]), { moved: names.length, reason: "" });
    assertTogether(names);
    assertApart();
    assert.ok(x("A") < x("B") && x("B") < x("Q") && x("Q") < x("T"));
    assert.equal(x("a"), x("A"));
    assert.ok(y("a") < y("A") && y("uni4E00") < y("a") && x("uni4E00") < x("uni4E01"));
    // A letter that is new now has its place, too
    open("C");
    assert.ok(Math.abs(x("C") - x("A") - 2 * (x("B") - x("A"))) < 0.01);
    assert.equal(arrange(ai, ["uni4E00", "uni4E01"]).moved, 0);
    ai.undo();
    ai.undo();
    assert.deepEqual(names.map((name) => board(name).artboardRect), before);
    assertTogether(names);
    // What the artboards have is still known as what it was
    const { artboards } = ai.call("pullArtboards", units);
    assert.deepEqual(artboards.map(({ glyphName }) => glyphName).sort(), [...names].sort());
    assert.ok(artboards.every(({ drawing }) => drawing.paths.length === 1));
  });

  it("does nothing while something is locked, and says what", () => {
    const { ai, open, board } = begin();
    for (const name of ["B", "A"]) open(name, 600, { chart: undefined });
    const before = board("A").artboardRect;
    const sketch = ai.document.layers.add();
    sketch.name = "Sketch";
    sketch.pathItems.add().setEntirePath([[before[0], before[1]], [before[2], before[3]]]);
    sketch.locked = true;
    const { moved, reason } = arrange(ai);
    assert.equal(moved, 0);
    assert.match(reason, /"Sketch" is locked/);
    assert.deepEqual(board("A").artboardRect, before);
    sketch.locked = false;
    ai.layer("Master_Regular").list[0].locked = true;
    assert.match(arrange(ai).reason, /Unlock All/);
  });

  it("takes the letters of a hidden master along, and goes around artboards that are no letters", () => {
    const { ai, open, board, x, assertApart } = begin();
    open("C", 600, { chart: undefined });
    open("A", 600, { chart: undefined });
    const layer = ai.document.layers.add();
    layer.name = "Master_Bold";
    const [left, top, right, bottom] = board("C").artboardRect;
    const bold = layer.pathItems.add();
    bold.setEntirePath([[left + 9, top - 20], [right - 9, bottom + 20]]);
    layer.visible = false;
    const poster = ai.document.artboards.add([left + 150, top - 500, left + 900, top - 900]);
    poster.name = "_Poster";
    const stays = poster.artboardRect;
    open("m", 600, { chart: undefined });
    open("b", 600, { chart: undefined });
    arrange(ai);
    assertApart();
    assert.deepEqual(poster.artboardRect, stays);
    assert.ok(Math.abs(bold.geometricBounds[0] - x("C") - 9) < 0.01);
    assert.equal(layer.visible, false);
  });

  it("finds room for a thousand letters of all kinds", () => {
    const { ai, x, assertApart } = begin();
    const names = [...CAPITALS, ...Array.from({ length: 974 }, (_, i) => `uni${(0x4e00 + i).toString(16).toUpperCase()}`)].reverse();
    ai.call("newDocument", { title: "Large" });
    ai.call("prepareDocument", { layerName: "Master_Regular" });
    const room = { above: 900, below: 250, left: 40, right: 900, top: 900, bottom: 100 };
    for (let i = 0; i < names.length; i += 100) ai.call("drawGlyphs", { glyphs: names.slice(i, i + 100).map((glyphName, k) => ({ glyphName, advanceWidth: 500 + ((i + k) * 37) % 600, contours: stroke(40, 400), room: { ...room, right: 400 } })), metrics, layerName: "Master_Regular", isNew: true, isLast: i + 100 >= names.length });
    assert.equal(ai.document.artboards.length, 1000);
    assert.equal(arrange(ai, names).reason, "");
    assertApart();
    assert.ok(x("A") < x("B"));
  });
});

describe("artboards that make room", () => {
  const putAway = (ai, names, count = names.length) => ai.call("putAwayArtboards", { ...units, names, count, layers: ["Master_Regular"] }).gone;

  it("go with their letters and guides, as many as are needed", () => {
    const { ai, open, board, letter, assertTogether } = begin();
    for (const name of ["A", "B", "C", "D"]) open(name);
    assert.deepEqual(putAway(ai, ["C", "A", "B"], 2), ["C", "A"]);
    assert.deepEqual([board("A"), board("C"), letter("A"), letter("C")], [undefined, undefined, undefined, undefined]);
    assertTogether(["B", "D"]);
    assert.equal(ai.layer("Ductus_Metrics").list.filter(({ name }) => /baseline/i.test(name)).length, 2);
  });

  it("stay when they have a sketch, a note or something that was not read", () => {
    const { ai, open, board } = begin();
    for (const name of ["A", "B", "C", "D"]) open(name);
    ai.call("pullArtboards", units);
    const on = (layer, name) => {
      const [left, top] = board(name).artboardRect;
      layer.pathItems.add().setEntirePath([[left + 10, top - 10], [left + 30, top - 40], [left + 40, top - 20]]);
    };
    const sketch = ai.document.layers.add();
    sketch.name = "Sketch";
    on(sketch, "A");
    ai.edit(() => on(ai.layer("Master_Regular"), "B"));
    assert.deepEqual(putAway(ai, ["A", "B", "C"]), ["C"]);
    assert.ok(board("A") && board("B"));
  });

  it("are asked for when the document is full", () => {
    const { ai, open } = begin();
    open("A");
    for (let i = 1; i < 1000; i++) ai.document.artboards.add([5000, 5000, 5010, 4990]).name = `x${i}`;
    const answer = open("B");
    assert.equal(answer.action, "full");
    assert.match(answer.reason, /1000 artboards/);
  });

  it("removes duplicate names once, deletes in descending order, and clears hidden master layers", () => {
    const { ai, open, board } = begin();
    for (const name of ["A", "B", "C", "D"]) open(name);
    const bold = ai.document.layers.add();
    bold.name = "Master_Bold";
    const [left, top, right, bottom] = board("A").artboardRect;
    bold.pathItems.add().setEntirePath([[left + 10, top - 10], [right - 10, bottom + 10]]);
    bold.visible = false;
    assert.deepEqual(ai.document.artboards.map((own) => own.name), ["A", "B", "C", "D"]);
    assert.deepEqual(ai.call("putAwayArtboards", { ...units, names: ["A", "A", "B"], count: 3, layers: ["Master_Regular", "Master_Bold"] }).gone, ["A", "B"]);
    assert.deepEqual(ai.document.artboards.map((own) => own.name), ["C", "D"]);
    assert.equal(bold.list.length, 0);
    assert.equal(bold.visible, false);

    // clearBoard also removes items on hidden and locked layers and restores both flags
    const [cLeft, cTop, cRight, cBottom] = board("C").artboardRect;
    bold.visible = true;
    bold.pathItems.add().setEntirePath([[cLeft + 10, cTop - 10], [cRight - 10, cBottom + 10]]);
    bold.visible = false;
    bold.locked = true;
    ai.call("deleteGlyphArtboard", { glyphName: "C" });
    assert.equal(bold.list.length, 0);
    assert.equal(bold.visible, false);
    assert.equal(bold.locked, true);

    // What somebody has put on a layer of their own and hidden stays, for one letter and for several
    const sketch = ai.document.layers.add();
    sketch.name = "Sketches";
    for (const name of ["D", "E"]) {
      if (name === "E") open(name);
      const [dLeft, dTop, dRight, dBottom] = board(name).artboardRect;
      sketch.visible = true;
      sketch.pathItems.add().setEntirePath([[dLeft + 10, dTop - 10], [dRight - 10, dBottom + 10]]);
    }
    sketch.visible = false;
    open("F");
    ai.call("deleteGlyphArtboards", { glyphNames: ["D", "E"] });
    assert.equal(sketch.list.length, 2);
    assert.equal(sketch.visible, false);
  });

  it("sends a newly created behind layer to back and marks it non-printable even when isFirst is false", () => {
    const { ai, open } = begin();
    open("A");
    ai.call("showBehind", { glyphs: [{ glyphName: "A", contours: stroke(40, 400) }], ...units, isFirst: false });
    const behind = ai.layer("Ductus_Behind");
    assert.equal(behind.zOrders, 1);
    assert.equal(behind.printable, false);
    assert.equal(behind.locked, true);
  });
});

describe("the faint letter to draw over", () => {
  const ghostOn = (width, glyphChar) => {
    const { ai, board, open } = begin();
    open("X", width, { contours: [], glyphChar });
    const [ghost] = ai.layer("Ductus_Ghost").list;
    const baseline = ai.layer("Ductus_Metrics").list.find(({ name }) => /baseline/i.test(name)).geometricBounds[1];
    return { rect: board("X").artboardRect, box: ghost.geometricBounds, baseline, scale: (board("X").artboardRect[2] - board("X").artboardRect[0]) / width };
  };
  const isInside = ([left, top, right, bottom], rect) => left >= rect[0] - 0.01 && top <= rect[1] + 0.01 && right <= rect[2] + 0.01 && bottom >= rect[3] - 0.01;

  it("keeps its usual size where it fits, and stands on the baseline", () => {
    const { rect, box, baseline, scale } = ghostOn(900, "H");
    assert.ok(isInside(box, rect));
    assert.ok(Math.abs(box[3] - baseline) < 0.01);
    assert.ok(Math.abs(box[1] - box[3] - 720 * 1.38 * 0.7 * scale) < 1);
  });

  it("becomes smaller where its letters are wider than the artboard, which stays as wide as the letter", () => {
    for (const text of ["ffi", "Th", "fip"]) {
      const { rect, box, baseline, scale } = ghostOn(500, text);
      assert.ok(isInside(box, rect), `${text}: ${box} on ${rect}`);
      assert.ok(Math.abs(rect[2] - rect[0] - 500 * scale) < 0.01);
      // A letter that goes below the baseline still does
      if (text === "fip") assert.ok(box[3] < baseline - 1 && box[1] > baseline + 1);
      else assert.ok(Math.abs(box[3] - baseline) < 0.01);
    }
  });
});
