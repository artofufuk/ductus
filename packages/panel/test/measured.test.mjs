/** Stems, nodes and contours that get the number that somebody types, in the views and in every master. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { dialogs, loadViews, show } from "./dom.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

const [{ createBlankProject }, engine, { OutlineView }, edits] = await loadViews("@ductus/font-engine", "/src/views/OutlineView.tsx", "/src/lib/measured-edit.ts");
const { contoursBounds, masterLayer, measureStems, transformContours } = engine;
const { withNodeCount, withStem, withStems, withContour, withoutContour, alikeMasters, hasOtherShapes } = edits;
const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
const polygon = (...points) => ({ closed: true, nodes: points.map(([x, y]) => at(x, y)) });
/** An H with stems of 80 and a bar of 60. */
const H = [polygon([60, 0], [140, 0], [140, 320], [460, 320], [460, 0], [540, 0], [540, 700], [460, 700], [460, 380], [140, 380], [140, 700], [60, 700])];
const one = (() => {
  const font = smallFont(createBlankProject());
  return { ...font, glyphs: { ...font.glyphs, A: { ...font.glyphs.A, contours: H } } };
})();
const three = withMasters(engine, one);
const count = (contours) => contours.map(({ nodes }) => nodes.length);
const layer = (font, name, masterId) => masterLayer(font, name, masterId);

let shown = null;
const open = async (font = one) => (shown = await show(OutlineView, font, { selected: "A" }));
afterEach(async () => {
  await shown?.close();
  shown = null;
});

describe("a stem", () => {
  it("measures what was asked for, after the outline has changed", () => {
    assert.deepEqual(measureStems(H), { vertical: 80, horizontal: 60 });
    for (const wanted of [90, 70, 120, 40]) assert.equal(measureStems(withStem(H, "vertical", wanted)).vertical, wanted);
    const wide = withStem(H, "vertical", 90);
    assert.equal(measureStems(wide).horizontal, 60);
    assert.equal(measureStems(withStem(H, "horizontal", 90)).horizontal, 90);
  });

  it("measures so on slanted and round letters, too", () => {
    const slanted = transformContours(H, [1, 0, 0.21, 1, 0, 0]);
    const wide = measureStems(withStem(slanted, "vertical", 96)).vertical;
    assert.ok(Math.abs(wide - 96) <= 1, `${wide}`);
    const ring = engine.masterLayer(one, "O", one.activeMasterId).contours;
    const { vertical } = measureStems(ring);
    assert.ok(Math.abs(measureStems(withStem(ring, "vertical", vertical + 14)).vertical - vertical - 14) <= 1);
  });

  it("is left alone where there is none", () => {
    assert.equal(withStem([], "vertical", 90), null);
    const { project, changed } = withStems(one, ["space", "Aacute"], "vertical", 10);
    assert.deepEqual([project === one, changed], [true, 0]);
  });
});

describe("nodes", () => {
  it("are added without moving the outline, and taken out where they are missed least", () => {
    const more = withNodeCount(one, "A", 15);
    assert.equal(more.changed, 3);
    assert.equal(more.moved, 0);
    assert.deepEqual(contoursBounds(layer(more.project, "A", one.activeMasterId).contours), contoursBounds(H));
    const back = withNodeCount(more.project, "A", 12);
    assert.equal(back.changed, -3);
    assert.ok(back.moved < 0.01, `${back.moved}`);
    assert.deepEqual(count(layer(back.project, "A", one.activeMasterId).contours), [12]);
  });

  it("change in every master with the same points, and in no other", () => {
    assert.equal(alikeMasters(three, "A").length, three.masters.length);
    const { project } = withNodeCount(three, "A", 13);
    for (const { id } of three.masters) assert.deepEqual(count(layer(project, "A", id).contours), [13]);
    const [, bold] = three.masters;
    const apart = { ...three, glyphs: { ...three.glyphs, A: { ...three.glyphs.A, layers: { ...three.glyphs.A.layers, [bold.id]: { ...three.glyphs.A.layers[bold.id], contours: [polygon([0, 0], [9, 0], [9, 9])] } } } } };
    assert.equal(hasOtherShapes(apart, "A"), true);
    assert.deepEqual(count(layer(withNodeCount(apart, "A", 13).project, "A", bold.id).contours), [3]);
  });

  it("never leave a contour without an area", () => {
    const { project, changed } = withNodeCount(one, "O", 1);
    assert.deepEqual(count(layer(project, "O", one.activeMasterId).contours), [3, 3]);
    assert.equal(changed, -2);
  });
});

describe("contours", () => {
  it("come as a copy or a new shape and go by their number, in every master", () => {
    const copied = withContour(three, "O", { copyOf: 1 });
    for (const { id } of three.masters) assert.deepEqual(count(layer(copied, "O", id).contours), [4, 4, 4]);
    const round = withContour(one, "O", "ellipse");
    const [, , added] = layer(round, "O", one.activeMasterId).contours;
    const { xMin, xMax, yMin, yMax } = contoursBounds([added]);
    assert.deepEqual([(xMin + xMax) / 2, (yMin + yMax) / 2, xMax - xMin], [350, 350, 120]);
    const less = withoutContour(three, "O", 0);
    for (const { id } of three.masters) assert.deepEqual(layer(less, "O", id).contours, [layer(three, "O", id).contours[1]]);
  });
});

describe("the measures in the Outline panel", () => {
  it("say what is usual in all of the font, whichever letter is chosen", async () => {
    const usual = async (selected) => {
      const view = (shown = await show(OutlineView, one, { selected }));
      const [text] = /Font \d+ \/ \d+/.exec(view.text());
      await view.close();
      return text;
    };
    const { A, O } = one.glyphs;
    assert.notDeepEqual(measureStems(A.contours), measureStems(O.contours));
    assert.equal(await usual("A"), await usual("O"));
    shown = null;
  });

  it("are those of the letter, beside what is usual in the font, and can be typed over", async () => {
    const view = await open();
    assert.match(view.text(), /Measured in A/);
    assert.match(view.text(), /Font \d+ \/ \d+/);
    const others = JSON.stringify(view.font().glyphs.V);
    await view.fill("Vertical stem of A (UPM)", "90");
    assert.equal(measureStems(view.font().glyphs.A.contours).vertical, 90);
    assert.equal(view.field("Vertical stem of A (UPM)").value, "90");
    assert.match(view.state().statusMessage, /Vertical stem 80 → 90 in A/);
    assert.equal(JSON.stringify(view.font().glyphs.V), others);
    await view.run({ type: "UNDO" });
    assert.equal(measureStems(view.font().glyphs.A.contours).vertical, 80);
  });

  it("ask before the median of the font is changed, and say how many letters", async () => {
    const view = await open();
    await view.choose("Selected Glyph", /^All Drawn Glyphs \(\d+\)$/);
    const before = view.font();
    const field = "Vertical stem of the font (median) (UPM)";
    const was = Number(view.field(field).value);
    dialogs.answers.push(false);
    await view.fill(field, String(was + 6));
    await view.settle();
    assert.equal(view.font(), before);
    assert.match(dialogs.shown.at(-1), /Change \d+ Glyphs\?/);
    dialogs.answers.push(true);
    await view.fill(field, String(was + 6));
    await view.settle();
    assert.equal(Number(view.field(field).value), was + 6);
    assert.equal(measureStems(view.font().glyphs.A.contours).vertical, 86);
    assert.equal(view.field("Contours: choose Selected Glyph to change them").disabled, true);
  });

  it("let somebody choose which contour comes, and take none away unasked", async () => {
    const view = await open();
    await view.press("Increase Contours of A");
    assert.equal(view.font().glyphs.A.contours.length, 1);
    await view.choose("Copy of Contour 1 (12 nodes)", "New Rectangle");
    await view.press("Add");
    assert.deepEqual(count(view.font().glyphs.A.contours), [12, 4]);
    await view.press("Decrease Contours of A");
    await view.choose("Contour 2 (4 nodes)", "Contour 1 (12 nodes)");
    await view.press("Cancel");
    assert.deepEqual(count(view.font().glyphs.A.contours), [12, 4]);
    await view.press("Decrease Contours of A");
    await view.press("Remove");
    assert.deepEqual(count(view.font().glyphs.A.contours), [12]);
  });

  it("change nodes with the arrows", async () => {
    const view = await open();
    await view.press("Increase Nodes of A");
    assert.deepEqual(count(view.font().glyphs.A.contours), [13]);
    assert.match(view.state().statusMessage, /Added 1 node/);
    await view.press("Decrease Nodes of A");
    assert.deepEqual(count(view.font().glyphs.A.contours), [12]);
    assert.match(view.state().statusMessage, /less than a unit/);
  });

  it("caps node additions at MAX_NODES without stalling", () => {
    const { MAX_NODES } = edits;
    const result = withNodeCount(one, "A", 999999);
    assert.equal(count(layer(result.project, "A", one.activeMasterId).contours)[0], MAX_NODES);
  });
});
