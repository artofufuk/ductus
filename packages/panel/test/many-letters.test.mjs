/** Edits of several letters at once, spacing that is compared first, and the keys of the stage. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { dialogs, loadViews, show } from "./dom.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

const [{ createBlankProject }, engine, { MetricsView }, { OutlineView }, { StudioShell }, keys] = await loadViews(
  "@ductus/font-engine", "/src/views/MetricsView.tsx", "/src/views/OutlineView.tsx", "/src/components/StudioShell.tsx", "/src/lib/stage-keys.ts"
);
const one = smallFont(createBlankProject());
const three = withMasters(engine, one);
let shown = null;
const open = async (View, font, chosenNames, selected = "A") => (shown = await show(View, font, { selected, props: { chosenNames } }));
afterEach(async () => {
  await shown?.close();
  shown = null;
  delete window.__adobe_cep__;
});
const widthsOf = (font) => Object.fromEntries(Object.entries(font.glyphs).map(([name, { advanceWidth }]) => [name, advanceWidth]));
const changedIn = (before, after) => Object.keys(before.glyphs).filter((name) => JSON.stringify(before.glyphs[name]) !== JSON.stringify(after.glyphs[name]));

describe("suggested spacing", () => {
  it("is shown beside the spacing of now, and changes nothing until it is applied", async () => {
    const view = await open(MetricsView, one);
    await view.press("Suggest Spacing");
    const lines = view.all(".ai-compare-line");
    assert.deepEqual(lines.map((own) => own.querySelector("figcaption").textContent), ["Now", "Suggested"]);
    const boxes = lines.map((own) => own.querySelector("svg").getAttribute("viewBox"));
    assert.equal(boxes[0], boxes[1], "in one size");
    assert.deepEqual(widthsOf(view.font()), widthsOf(one));
    await view.press("Cancel");
    assert.equal(view.all(".ai-compare-line").length, 0);
    assert.equal(view.state().past.newest, null);

    await view.press("Suggest Spacing");
    const count = Number(/^Apply to (\d+)/.exec(view.button(/^Apply to/).textContent)[1]);
    await view.press(/^Apply to/);
    const changed = changedIn(one, view.font());
    assert.ok(count > 0 && changed.length >= count, `${count} of ${changed}`);
    await view.run({ type: "UNDO" });
    assert.deepEqual(widthsOf(view.font()), widthsOf(one));
    assert.deepEqual(view.font().glyphs.A.contours, one.glyphs.A.contours);
  });

  it("is for the chosen letters only, and compares another text", async () => {
    const view = await open(MetricsView, one, ["A", "V"]);
    await view.choose("All Drawn Glyphs", "Chosen Letters (2)");
    await view.press("Suggest Spacing");
    await view.typeIn(view.field("Text to Compare"), "VAO");
    assert.equal(view.all(".ai-compare-line")[0].querySelectorAll("path").length, 3);
    await view.press(/^Apply to/);
    const changed = changedIn(one, view.font());
    assert.ok(changed.includes("A") && changed.includes("V"), `${changed}`);
    // What is made of A follows it
    assert.ok(changed.every((name) => ["A", "V", "Aacute"].includes(name)), `${changed}`);
    await view.press("Suggest Spacing");
    assert.match(view.text(), /spaced so already/);
  });

  it("changes figures of one width together, or none of them", () => {
    const figure = (name, unicode, right) => ({ ...one.glyphs.zero, name, unicode, character: String.fromCodePoint(unicode), contours: engine.transformContours(one.glyphs.zero.contours, [right / 510, 0, 0, 1, 0, 0]) });
    const font = { ...one, glyphs: { ...one.glyphs, one: figure("one", 0x31, 300), two: figure("two", 0x32, 480) } };
    const some = engine.autoSpaceProject(font, { names: ["one", "A"] }).project;
    assert.equal(some.glyphs.one.advanceWidth, font.glyphs.one.advanceWidth);
    assert.notEqual(some.glyphs.A.advanceWidth, font.glyphs.A.advanceWidth);
    const all = engine.autoSpaceProject(font, { names: ["zero", "one", "two"] }).project;
    assert.equal(new Set(["zero", "one", "two"].map((name) => all.glyphs[name].advanceWidth)).size, 1);
    assert.equal(all.glyphs.A, font.glyphs.A);
  });
});

describe("an edit of several letters", () => {
  it("says how many it is for, leaves the others alone, and is one step to undo", async () => {
    const view = await open(OutlineView, three, ["A", "V", "A"]);
    await view.choose("Selected Glyph", "Chosen Letters (2)");
    await view.fill("Horizontal Scale (%)", "120");
    const changed = changedIn(three, view.font());
    assert.ok(changed.includes("A") && changed.includes("V"), `${changed}`);
    assert.ok(!changed.includes("O") && !changed.includes("e"), `${changed}`);
    assert.deepEqual(view.font().kerning, three.kerning, "kerning goes along with the whole font only");
    await view.run({ type: "UNDO" });
    assert.deepEqual(view.font().glyphs.A.contours, three.glyphs.A.contours);
    assert.deepEqual(view.font().glyphs.V.contours, three.glyphs.V.contours);
  });

  it("asks before the stems of several letters change", async () => {
    const view = await open(OutlineView, three, ["O", "V"]);
    await view.choose("Selected Glyph", "Chosen Letters (2)");
    dialogs.answers.push(false);
    const field = "Vertical stem of the chosen letters (median) (UPM)";
    const was = Number(view.field(field).value);
    await view.fill(field, String(was + 6));
    await view.settle();
    assert.match(dialogs.shown.at(-1), /^Change 2 Glyphs\?/);
    assert.deepEqual(changedIn(three, view.font()), []);
  });

  it("is for the selected letter again when no others are chosen", async () => {
    const view = await open(OutlineView, three, ["A", "V"]);
    await view.choose("Selected Glyph", "Chosen Letters (2)");
    await view.close();
    shown = await show(OutlineView, three, { selected: "A" });
    assert.ok(!shown.text().includes("Chosen Letters"));
  });

  it("is offered for the letters that are chosen in the sheet", async () => {
    shown = await show(StudioShell, one);
    const tile = (name) => shown.all(".ai-glyph-tile").find((own) => own.title.startsWith(`${name} `));
    const onMac = /Mac/i.test(globalThis.navigator?.platform ?? "");
    const modifier = onMac ? "⌘" : "Ctrl";
    assert.ok(tile("A").title.includes(`${modifier} + click or Shift + click to kern`));
    await shown.pressOn(tile("A"), onMac ? { metaKey: true } : { ctrlKey: true });
    await shown.pressOn(tile("V"), { metaKey: true });
    await shown.press("Outline");
    await shown.settle(300);
    await shown.choose("Selected Glyph", "Chosen Letters (2)");
  });
});

describe("the keys of the stage", () => {
  it("are taken from Illustrator only while the stage has the keyboard, and more of them while somebody types", async () => {
    shown = await show(StudioShell, one);
    const asked = [];
    window.__adobe_cep__ = { registerKeyEventsInterest: (json) => asked.push(json ? JSON.parse(json).length : 0), addEventListener() {}, dispatchEvent() {}, evalScript: (_script, done) => done?.("{}"), getSystemPath: () => "" };
    await shown.press("Kerning Stage");
    for (let tries = 0; tries < 50 && shown.all(".ai-bottom-kern-stage").length === 0; tries++) await shown.settle(50);
    assert.deepEqual(asked, []);
    const stage = shown.all(".ai-bottom-kern-stage")[0];
    stage.focus();
    await shown.settle(1);
    assert.deepEqual(asked, [9]);
    await shown.key("ArrowRight");
    shown.button("Masters").focus();
    await shown.settle(1);
    assert.deepEqual(asked, [9, 0]);
    // In a field the keys are for the text
    const before = shown.font().kerning;
    const field = shown.all(".ai-glyph-sb-input")[0];
    field.focus();
    await shown.key("ArrowLeft");
    await shown.key("0");
    assert.equal(shown.font().kerning, before);
  });

  it("have the numbers of each system, and leave commands to Illustrator", () => {
    const [mac, windows] = [keys.stageKeys(false, true), keys.stageKeys(false, false)];
    assert.deepEqual([mac.length, windows.length], [9, 9]);
    assert.ok(mac.some(({ keyCode }) => keyCode === 123) && windows.some(({ keyCode }) => keyCode === 37));
    for (const key of [...keys.stageKeys(true, true), ...keys.stageKeys(true, false)]) assert.ok(!("metaKey" in key) && !("ctrlKey" in key));
    assert.ok(!keys.stageKeys(true, true).some(({ keyCode }) => keyCode === 36), "Return stays");
  });
});
