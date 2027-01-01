/** The views of the panel, used as somebody does: buttons are pressed, fields filled in and menus opened. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, describe, it } from "node:test";
import { compileTTF, compileVariableTTF, readFont } from "@ductus/compiler";
import { clipboard, dialogs, loadViews, show } from "./dom.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

const NAMES = ["Accents", "Alternates", "Anchors", "Diagnostics", "Features", "Glyphs", "Kerning", "Languages", "Masters", "Metrics", "OpenType", "Outline", "Proof", "Spacing", "Unicode", "Export"];
const { act, createElement, useState } = createRequire(import.meta.url)("react");
const [{ createBlankProject }, engine, { StudioShell }, { placeOfList, widestList }, { MenuSelect }, { KerningStage }, { DetachedPanel }, ...modules] = await loadViews(
  "@ductus/font-engine", "/src/components/StudioShell.tsx", "/src/lib/menu-place.ts", "/src/components/MenuSelect.tsx",
  "/src/components/KerningStage.tsx", "/src/views/DetachedPanel.tsx", ...NAMES.map((name) => `/src/views/${name}View.tsx`)
);
const views = Object.fromEntries(NAMES.map((name, i) => [name, modules[i][`${name}View`]]));
const { contoursBounds, decomposeGlyph, generateFeatures, getKerningValue, getSidebearings, transformContours } = engine;
const one = smallFont(createBlankProject());
const three = withMasters(engine, one);
const nothing = () => {};

let shown = null;
const open = async (name, font = one, options = {}) => (shown = await show(views[name], font, { selected: "A", ...options }));
afterEach(async () => {
  await shown?.close();
  shown = null;
});

it("shows class validation errors in a detached kerning panel", async () => {
  shown = await show(DetachedPanel, one, { props: { view: "kerning" } });
  await shown.settle(300);
  await shown.press("Classes");
  await shown.press("New Class");
  await shown.fill("Letters of the New Class", "A Q");
  assert.equal(shown.all(".ai-status-notice")[0]?.textContent, "The font has no Q");
});

it("shows an identical notice again after the first one expires", async (t) => {
  shown = await show(StudioShell, one);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const notice = { type: "SET_STATUS", message: "The font has no Q" };
  await shown.run(notice);
  assert.equal(shown.all(".ai-status-notice")[0].textContent, notice.message);
  await act(() => { t.mock.timers.tick(4001); });
  assert.equal(shown.all(".ai-status-notice").length, 0);
  await shown.run(notice);
  assert.equal(shown.all(".ai-status-notice")[0]?.textContent, notice.message);
});

it("keeps the dock, full notices and both kinds of drawers accessible at narrow widths", async () => {
  const previous = window.innerWidth;
  try {
    window.innerWidth = 320;
    shown = await show(StudioShell, one);
    const shell = shown.all(".ai-split-shell")[0];
    const dock = shown.all(".ai-native-footer")[0];
    const resize = async (width) => {
      window.innerWidth = dock.clientWidth = width;
      await act(() => { window.dispatchEvent({ type: "resize" }); });
    };
    dock.clientWidth = 320;
    const message = "Live hot-install works inside Adobe Illustrator.";
    await shown.run({ type: "SET_STATUS", message });
    assert.equal(shown.all(".ai-status-notice")[0].textContent, message);
    for (const name of ["Sync", "Problems Log", "Metadata", "Open Font", "Export"]) {
      assert.ok(!shown.button(name).hidden, name);
    }
    for (const [name, width] of [["Export", 320], ["Metadata", 360], ["Unicode List", 440]]) {
      await resize(width);
      await shown.press(name);
      await shown.settle(300);
      assert.ok(shell.classList.contains("is-drawer-only"), name);
      assert.equal(shown.all(".ai-side-drawer").length, 1);
      await resize(640);
      assert.ok(!shell.classList.contains("is-drawer-only"));
      await resize(width);
      assert.ok(shell.classList.contains("is-drawer-only"));
      await shown.press("Close");
      await shown.settle(30);
      assert.ok(!shell.classList.contains("is-drawer-only"));
    }
  } finally {
    window.innerWidth = previous;
  }
});

it("the drawer on the left stays open beside the export in a wide panel", async () => {
  shown = await show(StudioShell, one);
  await shown.press("Unicode List");
  await shown.settle(300);
  await shown.press("Export");
  await shown.settle(30);
  assert.equal(shown.all(".ai-side-drawer").length, 2);
});

it("the letter that the sheet marks at first is the chosen one, also when a font comes into an empty document", async () => {
  shown = await show(StudioShell, createBlankProject(), {});
  assert.equal(shown.state().selectedGlyphName, "A");
  await shown.run({ type: "LOAD_PROJECT", project: one });
  assert.equal(shown.state().selectedGlyphName, "A");
  await shown.run({ type: "SELECT_GLYPH", name: "space" });
  await shown.run({ type: "LOAD_PROJECT", project: one });
  assert.equal(shown.state().selectedGlyphName, "space");
  const { A, space, ...others } = one.glyphs;
  await shown.run({ type: "SELECT_GLYPH", name: "A" });
  await shown.run({ type: "LOAD_PROJECT", project: { ...one, glyphs: { space, ...others } } });
  assert.equal(shown.state().selectedGlyphName, Object.keys(others)[0]);
});

describe("automatic outline fixes", () => {
  function reversed(...names) {
    const glyphs = { ...one.glyphs };
    for (const name of names) glyphs[name] = { ...glyphs[name], contours: glyphs[name].contours.map(engine.reverseContour) };
    return { ...one, glyphs };
  }
  const problems = (font) => open("Diagnostics", font, { props: { onSelectGlyph: nothing } });
  const select = (view, code) => view.pressOn(view.rows().find((row) => row.title.includes(code)));
  const areas = (font) => font.masters.map(({ id }) => engine.contourArea(engine.masterLayer(font, "V", id).contours[0]));

  it("identifies letters in the log by character, and in tooltips and the clipboard by name", async () => {
    const font = reversed("A", "V", "e", "zero");
    const view = await problems(font);
    const rows = view.rows().filter((row) => row.title.includes("W101"));
    assert.deepEqual(rows.map((row) => row.childNodes[2].textContent), ["A", "V", "e", "0"]);
    assert.match(rows[3].title, /zero/);
    await view.press("Copy Log");
    const lines = clipboard.text.split("\n").filter((line) => line.includes("W101"));
    assert.deepEqual(lines.map((line) => line.split("\t")[2]), ["A", "V", "e", "zero"]);
  });

  it("shows the letter in the warnings menu and falls back to the glyph name", async () => {
    const font = reversed("V", "zero");
    font.glyphs.V = { ...font.glyphs.V, character: undefined, unicode: null };
    shown = await show(StudioShell, font);
    await shown.press(/\d Warnings?$/);
    const letters = shown.all(".ai-warning-letter");
    assert.deepEqual(letters.map((el) => el.textContent), ["V", "0"]);
    assert.equal(letters[1].title, "zero");
  });

  it("blocks edits and copying from a pending audit until the new findings arrive", async (t) => {
    const view = await problems(reversed("V"));
    await select(view, "W101");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    // Exhaust the first slice before the first new outline can be checked.
    let now = performance.now();
    const clock = t.mock.method(performance, "now", () => (now += 100));
    await view.run({ type: "LOAD_PROJECT", project: reversed("A") });
    clock.mock.restore();
    for (const name of ["Auto-Fix Selected", "Auto-Fix All", "Copy Log"]) assert.ok(view.button(name).disabled, name);
    assert.ok(!view.rows().some((row) => row.title.includes("W101")));
    await act(() => { t.mock.timers.tick(100); });
    assert.ok(!view.button("Auto-Fix All").disabled);
    assert.ok(!view.button("Copy Log").disabled);
    assert.equal(view.rows().find((row) => row.title.includes("W101")).childNodes[2].textContent, "A");
  });

  it("requires a fresh selection for the same warning in another font", async () => {
    const view = await problems(reversed("V"));
    await select(view, "W101");
    assert.ok(!view.button("Auto-Fix Selected").disabled);
    await view.run({ type: "LOAD_PROJECT", project: reversed("V") });
    assert.ok(view.button("Auto-Fix Selected").disabled);
  });

  it("drops a hidden selection and never fixes the next row or the letter on the sheet", async () => {
    const view = await problems(reversed("A", "V", "e"));
    const fix = () => view.button("Auto-Fix Selected");
    assert.ok(fix().disabled);
    await view.pressOn(view.rows()[2]);
    assert.ok(!fix().disabled);
    await view.press("Filter");
    await view.fill("Code (W101) or words…", "V", null);
    assert.ok(fix().disabled);
    await view.key("Escape");
    assert.ok(fix().disabled);
    await view.pressOn(view.rows()[0]);
    await view.press("Auto-Fix Selected");
    assert.ok(fix().disabled);
    assert.ok(areas(view.font())[0] < 0);
    await view.pressOn(view.rows()[0]);
    await view.press("Auto-Fix Selected");
    assert.ok(areas(view.font())[0] > 0);
    assert.ok(fix().disabled);
  });

  // Two cubic sides. Either can bulge, without changing the number or kind of nodes.
  const arch = (side) => {
    const contour = structuredClone(one.glyphs.O.contours[0]);
    const [a, b, c, d] = contour.nodes;
    a.degree = c.degree = 3;
    if (side === "bottom") a.outY = b.inY = a.y - 100;
    if (side === "top") c.outY = d.inY = c.y + 100;
    return contour;
  };
  function curved(other) {
    const font = reversed("V");
    font.glyphs.O = { ...font.glyphs.O, contours: [arch("bottom")] };
    const variable = withMasters(engine, font);
    for (const layer of Object.values(variable.glyphs.O.layers)) layer.contours = [arch("bottom")];
    variable.glyphs.O.layers[variable.masters[1].id].contours = [arch(other)];
    return variable;
  }

  it("corrects the selected contour in every master, preserving the midpoint and one undo", async () => {
    const view = await problems(withMasters(engine, reversed("V")));
    const before = areas(view.font());
    const midpoint = () => engine.contourArea(engine.interpolateGlyph(view.font(), "V", { wght: 550 }).contours[0]);
    const original = midpoint();
    assert.ok(before.every((area) => area < 0));
    await select(view, "W101");
    await view.press("Auto-Fix Selected");
    assert.deepEqual(areas(view.font()), before.map((area) => -area));
    assert.equal(midpoint(), -original);
    assert.ok(midpoint() >= Math.min(...areas(view.font())));
    await view.run({ type: "UNDO" });
    assert.deepEqual(areas(view.font()), before);
  });

  it("adds matching extrema in all masters and still compiles the variable font", async () => {
    const view = await problems(curved("bottom"));
    assert.ok(compileVariableTTF(view.font()).bytes.length);
    await select(view, "W104");
    await view.press("Auto-Fix Selected");
    const font = view.font();
    for (const { id } of font.masters) assert.equal(engine.masterLayer(font, "O", id).contours[0].nodes.length, 5);
    assert.deepEqual(engine.checkCompatibility(font, "O"), []);
    assert.ok(compileVariableTTF(font).bytes.length);
    assert.ok(areas(font).every((area) => area < 0));
  });

  it("skips an extremum missing in a single master without claiming a fix or adding undo", async () => {
    const view = await problems(curved("neither"));
    const before = view.font();
    await select(view, "W104");
    await view.press("Auto-Fix Selected");
    assert.equal(view.font(), before);
    assert.equal(view.state().past.newest, null);
    assert.match(view.state().statusMessage, /^No letters changed.*Left 1 unchanged/);
  });

  for (const where of ["Problems", "warnings menu"]) {
    it(`fixes winding but leaves mismatched segments alone in the ${where}`, async () => {
      const font = curved("top");
      const view = where === "Problems" ? await problems(font) : (shown = await show(StudioShell, font));
      const before = view.font();
      assert.ok(compileVariableTTF(before).bytes.length);
      if (where === "Problems") await view.press("Auto-Fix All");
      else {
        await view.press(/\d Warnings?$/);
        await view.press("Fix All");
      }
      assert.equal(view.font().glyphs.O, before.glyphs.O);
      assert.ok(areas(view.font()).every((area) => area > 0));
      assert.match(view.state().statusMessage, /^Fixed 1 letter.*Left 1 unchanged/);
      assert.ok(compileVariableTTF(view.font()).bytes.length);
      await view.run({ type: "UNDO" });
      assert.deepEqual(areas(view.font()), areas(before));
    });
  }

  it("turns a letter in every master where points at the extremes cannot be added", async () => {
    const font = curved("neither");
    const turned = (layer) => ({ ...layer, contours: layer.contours.map(engine.reverseContour) });
    font.glyphs.O = { ...turned(font.glyphs.O), layers: Object.fromEntries(Object.entries(font.glyphs.O.layers).map(([id, layer]) => [id, turned(layer)])) };
    const areaOf = (own) => own.masters.map(({ id }) => engine.contourArea(engine.masterLayer(own, "O", id).contours[0]));
    assert.ok(areaOf(font).every((area) => area < 0));
    const view = await problems(font);
    await view.pressOn(view.rows().find((row) => row.childNodes[2].textContent === "O" && row.title.includes("W101")));
    await view.press("Auto-Fix Selected");
    assert.ok(areaOf(view.font()).every((area) => area > 0));
    assert.equal(view.font().glyphs.O.contours[0].nodes.length, 4);
    assert.deepEqual(engine.checkCompatibility(view.font(), "O"), []);
    assert.equal(view.state().statusMessage, "Fixed 1 letter");
  });

  it("corrects a negative width also where the points of the letter have to stay", async () => {
    const font = curved("neither");
    font.glyphs.O = { ...font.glyphs.O, advanceWidth: -5 };
    const view = await problems(font);
    await view.press("Auto-Fix All");
    assert.equal(view.font().glyphs.O.advanceWidth, 0);
    assert.equal(view.font().glyphs.O.contours[0].nodes.length, 4);
  });

  it("fixes a letter that another master does not have yet", async () => {
    const font = curved("bottom");
    font.glyphs.O.layers[font.masters[1].id].contours = [];
    font.glyphs.V.layers[font.masters[1].id].contours = [];
    const view = await problems(font);
    await view.press("Auto-Fix All");
    const [regular, , italic] = font.masters;
    for (const { id } of [regular, italic]) {
      assert.ok(engine.contourArea(engine.masterLayer(view.font(), "V", id).contours[0]) > 0);
      assert.equal(engine.masterLayer(view.font(), "O", id).contours[0].nodes.length, 5);
    }
    assert.equal(view.state().statusMessage, "Fixed 2 letters");
  });

  it("names a letter whose character belongs to another one", async () => {
    const view = await problems({ ...one, glyphs: { ...one.glyphs, V: { ...one.glyphs.V, unicode: 65, character: "A" } } });
    assert.equal(view.rows().find((row) => row.title.includes("W301")).childNodes[2].textContent, "V");
  });

  it("keeps the list while the same font is checked again", async (t) => {
    const view = await problems(reversed("A", "V"));
    await select(view, "W101");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let now = performance.now();
    const clock = t.mock.method(performance, "now", () => (now += 100));
    const { glyphs } = view.font();
    await view.run({ type: "COMMIT_PROJECT", project: { ...view.font(), glyphs: Object.fromEntries(Object.entries(glyphs).map(([name, own]) => [name, { ...own }])) } });
    clock.mock.restore();
    assert.equal(view.rows().filter((row) => row.title.includes("W101")).length, 2);
    assert.ok(view.button("Auto-Fix All").disabled);
    await act(() => { t.mock.timers.tick(100); });
    assert.ok(!view.button("Auto-Fix Selected").disabled);
  });

  it("fixes a single master and leaves no further winding warning", async () => {
    const view = await problems(reversed("V"));
    await view.press("Auto-Fix All");
    assert.ok(areas(view.font())[0] > 0);
    assert.doesNotMatch(view.text(), /W101/);
  });
});

describe("the kerning value on the stage", () => {
  const field = "Pair Kerning";
  const stage = async () => (shown = await show(KerningStage, one, { props: { sequence: ["A", "V"], activePairIndex: 0, onSelectPairIndex: nothing } }));
  const value = () => getKerningValue(shown.font(), "A", "V").value;

  it("discards a pending value for the same pair in another font", async () => {
    const view = await stage();
    await view.fill(field, "-125", null);
    await view.run({ type: "LOAD_PROJECT", project: { ...one, kerning: [{ left: "A", right: "V", value: -40 }] } });
    assert.equal(view.field(field).value, "-40");
    await view.leave();
    assert.equal(value(), -40);
    assert.equal(view.state().past.newest, null);
  });

  it("keeps the minus and commits a whole value as one undo step", async () => {
    const view = await stage();
    for (const text of ["", "-", "-1", "-12", "-125"]) {
      await view.typeIn(view.field(field), text);
      assert.equal(view.field(field).value, text);
      assert.equal(value(), -60);
      assert.equal(view.state().past.newest, null);
    }
    await view.key("Enter");
    assert.equal(value(), -125);
    await view.run({ type: "UNDO" });
    assert.equal(value(), -60);
    assert.equal(view.state().past.newest, null);
  });

  it("discards empty, invalid and cancelled values, and steps immediately", async () => {
    const view = await stage();
    for (const text of ["", "-", "NaN", "Infinity"]) {
      await view.fill(field, text);
      assert.equal(view.field(field).value, "-60");
    }
    await view.fill(field, "30", "Escape");
    assert.equal(view.field(field).value, "-60");
    assert.equal(view.state().past.newest, null);
    await view.key("ArrowUp");
    assert.equal(value(), -59);
    await view.key("ArrowDown", { shiftKey: true });
    assert.equal(value(), -69);
    await view.leave();
    await view.run({ type: "UNDO" });
    assert.equal(value(), -59);
  });

  it("steps from the value committed on blur even when the click follows at once", async () => {
    const view = await stage();
    await view.fill(field, "-125.4", null);
    await view.press("Loosen (+10)");
    assert.equal(value(), -115);
    await view.press("Tighten (-10)");
    assert.equal(value(), -125);
  });

  it("does not apply an open draft to the next pair", async () => {
    let choose;
    function Stage() {
      const [index, select] = useState(0);
      choose = select;
      return createElement(KerningStage, { sequence: ["A", "V", "O"], activePairIndex: index, onSelectPairIndex: select });
    }
    shown = await show(Stage, one);
    await shown.fill(field, "-125", null);
    await act(() => choose(1));
    assert.equal(shown.field(field).value, "0");
    await shown.leave();
    assert.equal(getKerningValue(shown.font(), "V", "O").value, 0);
  });
});

describe("the kerning panel", () => {
  const values = ({ rows }) => Object.fromEntries(rows().map((row) => row.title.match(/^(\S+) \/ (\S+) · (\S+)/).slice(1)).map(([left, right, value]) => [`${left} ${right}`, value]));
  const row = (view, name) => view.rows().find(({ title }) => title.startsWith(`${name} · `));

  it("adds a pair by its letters or names, and says what the font does not have", async () => {
    const view = await open("Kerning");
    await view.press("Add Pair");
    await view.fill("A", "O", null);
    await view.fill("V", "A");
    assert.equal(getKerningValue(view.font(), "O", "A").value, -20);
    assert.equal(view.state().statusMessage, "O/A: -20");
    await view.press("Add Pair");
    await view.fill("A", "zero", null);
    await view.fill("V", "Q");
    assert.equal(view.state().statusMessage, "The font has no Q");
    assert.equal(view.font().kerning.length, 2);
    await view.fill("V", "V");
    assert.equal(getKerningValue(view.font(), "zero", "V").value, -20);
  });

  it("kerns with what is typed and with the arrow keys, and Escape leaves it", async () => {
    const view = await open("Kerning");
    const edit = () => view.pressOn(row(view, "A / V").childNodes[2]);
    await edit();
    const field = () => row(view, "A / V").querySelector("input");
    await view.typeIn(field(), "-75");
    await view.key("Enter");
    assert.equal(getKerningValue(view.font(), "A", "V").value, -75);
    await edit();
    await view.key("ArrowUp");
    await view.key("ArrowDown", { shiftKey: true });
    assert.equal(getKerningValue(view.font(), "A", "V").value, -84);
    await view.typeIn(field(), "5");
    await view.key("Escape");
    assert.equal(getKerningValue(view.font(), "A", "V").value, -84);
  });

  it("takes kerning away, hides an offered pair, and never deletes a letter", async () => {
    const view = await open("Kerning");
    await view.pressOn(row(view, "A / V"));
    await view.press("Remove Pair");
    assert.equal(view.font().kerning.length, 0);
    assert.equal(values(view)["A V"], "0");
    await view.pressOn(row(view, "A / A"));
    await view.press("Remove Pair");
    assert.equal(row(view, "A / A"), undefined);
    assert.deepEqual(view.font().glyphs, one.glyphs);
  });

  it("finds pairs by letters and by value", async () => {
    const view = await open("Kerning");
    await view.press("Filter");
    await view.fill("Search pair (e.g. AV or -20)...", "-60");
    assert.deepEqual(values(view), { "A V": "-60" });
    await view.key("Escape");
    assert.ok(view.rows().length > 20);
  });

  it("copies code that has the classes it names", async () => {
    const classes = { left: { "@MMK_L_A": ["A", "Aacute"] }, right: {} };
    const view = await open("Kerning", { ...one, kerningClasses: classes, kerning: [{ left: "@MMK_L_A", right: "V", value: -50 }] });
    await view.press("Copy FEA");
    assert.match(clipboard.text, /^@MMK_L_A = \[A Aacute\];\n\nfeature kern \{\n(  .*\n)*  enum pos @MMK_L_A V -50;\n\} kern;\n$/);
    assert.equal(view.state().statusMessage, "Copied kerning FEA");
  });

  it("sets two letters apart from their classes, and shows the chosen ones alone", async () => {
    const font = { ...one, kerningClasses: { left: { "@MMK_L_A": ["A", "Aacute"] }, right: {} }, kerning: [{ left: "@MMK_L_A", right: "V", value: -50 }] };
    const chosen = [];
    const view = await open("Kerning", font, { props: { selectedSequence: ["Aacute", "V"], onSelectPair: (...pair) => chosen.push(pair) } });
    assert.deepEqual(values(view), { "Aacute V": "-50" });
    assert.deepEqual(chosen, [["Aacute", "V"]]);
    await view.press("Kerning Exception");
    await view.pressOn(row(view, "Aacute / V").childNodes[2]);
    await view.key("ArrowDown");
    assert.deepEqual(["A", "Aacute"].map((name) => getKerningValue(view.font(), name, "V").value), [-50, -51]);
  });

  it("makes, changes and deletes classes", async () => {
    const view = await open("Kerning");
    await view.press("Classes");
    await view.press("New Class");
    await view.fill("Letters of the New Class", "AÁ");
    assert.deepEqual(view.font().kerningClasses.left, { "@MMK_L_A": ["A", "Aacute"] });
    await view.fill("Letters of @A", "A V");
    assert.deepEqual(view.font().kerningClasses.left, { "@MMK_L_A": ["A", "V"] });
    await view.press("Delete Class");
    assert.deepEqual(view.font().kerningClasses.left, {});
  });

  const classFont = {
    ...one,
    glyphs: {
      ...one.glyphs,
      comma: { ...one.glyphs.e, name: "comma", character: ",", unicode: 44 },
      "A.alt": { ...one.glyphs.A, name: "A.alt" },
    },
    kerningClasses: { left: { "@MMK_L_punct": ["comma", "A.alt"] }, right: { "@MMK_R_gap": ["space", "A"] } },
    kerning: [{ left: "@MMK_L_punct", right: "V", value: -90 }, { left: "V", right: "@MMK_R_gap", value: -40 }],
  };

  it("discards an unfinished class when opening another font", async () => {
    const view = await open("Kerning");
    await view.press("Classes");
    await view.press("New Class");
    await view.fill("Letters of the New Class", "AÁ", null);
    await view.run({ type: "LOAD_PROJECT", project: { ...one } });
    await view.leave();
    assert.deepEqual(view.font().kerningClasses, one.kerningClasses);
    assert.equal(view.state().past.newest, null);
  });

  it("keeps a member that the font does not have, and never takes its name for letters", async () => {
    const font = { ...classFont, kerningClasses: { ...classFont.kerningClasses, left: { "@MMK_L_punct": ["A", "AVe"] } } };
    const view = await open("Kerning", font);
    await view.press("Classes");
    await view.pressOn(view.rows()[0]);
    assert.equal(view.field("Letters of @punct").value, "A AVe");
    await view.fill("Letters of @punct", "A AVe O");
    assert.deepEqual(view.font().kerningClasses.left["@MMK_L_punct"], ["A", "AVe", "O"]);
  });

  it("keeps both glyphs when an alternate maps to a single-letter glyph name", async () => {
    const font = {
      ...classFont,
      glyphOrder: ["A.alt", "A"],
      kerningClasses: { ...classFont.kerningClasses, left: { "@MMK_L_punct": ["A", "A.alt", "comma"] } },
    };
    const view = await open("Kerning", font);
    await view.press("Classes");
    await view.pressOn(view.rows()[0]);
    const label = "Letters of @punct";
    await view.fill(label, view.field(label).value + " e");
    assert.deepEqual(view.font().kerningClasses.left["@MMK_L_punct"], ["A", "A.alt", "comma", "e"]);
    assert.equal(getKerningValue(view.font(), "A", "V").value, -90);
  });

  it("keeps commas, spaces and alternates in edited classes on both sides", async () => {
    const view = await open("Kerning", classFont);
    await view.press("Classes");
    await view.pressOn(view.rows()[0]);
    assert.equal(view.field("Letters of @punct").value, "comma A.alt");
    await view.fill("Letters of @punct", ", , A.alt");
    assert.equal(view.state().past.newest, null);
    await view.fill("Letters of @punct", ", A.alt e");
    assert.deepEqual(view.font().kerningClasses.left["@MMK_L_punct"], ["comma", "A.alt", "e"]);
    assert.equal(getKerningValue(view.font(), "comma", "V").value, -90);
    await view.press("Second Letter");
    await view.pressOn(view.rows()[0]);
    assert.equal(view.field("Letters of @gap").value, "space A");
    await view.fill("Letters of @gap", "space AÁ");
    assert.deepEqual(view.font().kerningClasses.right["@MMK_R_gap"], ["space", "A", "Aacute"]);
    assert.equal(getKerningValue(view.font(), "V", "space").value, -40);
  });

  it("leaves the class and kerning alone on empty or unknown input and keeps the draft for correction", async () => {
    const view = await open("Kerning", classFont);
    const before = view.font();
    await view.press("Classes");
    await view.pressOn(view.rows()[0]);
    for (const text of ["comma A.alt", "", "Q", "A Å"]) {
      await view.fill("Letters of @punct", text);
      assert.equal(view.font(), before);
      assert.equal(view.state().past.newest, null);
    }
    assert.equal(view.state().statusMessage, "The font has no Å");
    assert.equal(view.field("Letters of @punct").value, "A Å");
    await view.press("New Class");
    await view.fill("Letters of the New Class", "A Q");
    assert.equal(view.field("Letters of the New Class").value, "A Q");
    assert.equal(view.state().statusMessage, "The font has no Q");
    assert.equal(view.font(), before);
    await view.fill("Letters of the New Class", "AÁ");
    assert.deepEqual(view.font().kerningClasses.left["@MMK_L_A"], ["A", "Aacute"]);
  });
});

describe("the metrics panel", () => {
  const sides = (view, name) => getSidebearings(view.font(), name);

  it("spaces letters by their kind, and those that are made of them go along", async () => {
    const view = await open("Metrics");
    await view.fill("Base Sidebearing — straight stems (UPM)", "100");
    assert.deepEqual([sides(view, "e").lsb, sides(view, "O").rsb, sides(view, "A").lsb, sides(view, "acute").lsb], [68, 68, 38, 100]);
    assert.deepEqual(sides(view, "Aacute"), sides(view, "A"));
    assert.equal(view.font().glyphs.A.anchors[0].x - 300, sides(view, "A").lsb - 50);
    const [letter, accent] = decomposeGlyph(view.font(), "Aacute").map((contour) => contoursBounds([contour]).xMin);
    assert.equal(accent - letter, 200);
  });

  it("changes only the letters that are chosen, in steps", async () => {
    const view = await open("Metrics");
    await view.choose("All Drawn Glyphs", "Figures (0–9)");
    await view.press("Grid Snap");
    await view.press("Grid Snap");
    await view.fill("Base Sidebearing — straight stems (UPM)", "63");
    for (const name of ["A", "e", "O"]) assert.equal(view.font().glyphs[name], view.state().past.newest.glyphs[name]);
    assert.equal(sides(view, "zero").lsb % 5, 0);
    await view.press("Reset Defaults");
    assert.equal(view.field("Base Sidebearing — straight stems (UPM)").value, "60");
  });

  it("takes a key when it is typed to its end, and leaves the letter alone when it is taken away", async () => {
    const view = await open("Metrics");
    const title = "Left Sidebearing Metrics Key (=H, =O*0.95, =|n)";
    await view.fill(title, "=O*0.5", null);
    assert.equal(view.state().past.newest, null);
    await view.key("Enter");
    assert.equal(view.font().glyphs.A.leftMetricsKey, "=O*0.5");
    assert.equal(sides(view, "A").lsb, 30);
    assert.equal(view.state().past.steps.length, 0);
    await view.fill(title, "");
    assert.equal(view.font().glyphs.A.leftMetricsKey, undefined);
    assert.equal(sides(view, "A").lsb, 30);
    await view.fill("Advance Width Metrics Key (=H, =O, =n)", "=-30");
    assert.equal(view.font().glyphs.A.advanceWidth, 0);
  });

  it("puts letters in the middle, and sets the width of one", async () => {
    const view = await open("Metrics");
    await view.press("Equalize Sidebearings");
    assert.deepEqual([sides(view, "V").lsb, sides(view, "V").rsb], [20, 20]);
    await view.fill("A — Advance Width (UPM)", "640");
    assert.deepEqual([view.font().glyphs.A.advanceWidth, view.font().glyphs.Aacute.advanceWidth, view.font().glyphs.V.advanceWidth], [640, 640, 620]);
  });
});

describe("the masters panel", () => {
  const openMasters = async (font) => {
    const asked = [];
    const view = await open("Masters", font, { props: { onMaster: (...what) => asked.push(what) } });
    return { ...view, asked };
  };

  it("adds a master with its styles, from a copy or a draft", async () => {
    const view = await openMasters(one);
    await view.press("New Master");
    await view.choose("Bold", "Black");
    await view.press("Add Black");
    const { masters, axes, instances } = view.font();
    assert.deepEqual([masters.map(({ name }) => name), axes.map(({ tag, max }) => [tag, max])], [["Regular", "Black"], [["wght", 900]]]);
    assert.ok(instances.some(({ name }) => name === "Bold"));
    assert.deepEqual(view.asked, [["show", masters[1].id]]);
    assert.notDeepEqual(view.font().glyphs.O.layers[masters[1].id].contours, one.glyphs.O.contours);
  });

  it("changes the name, the heights and the em of a master", async () => {
    const view = await openMasters(three);
    await view.fill("Name of the Master", "Book");
    assert.equal(view.font().masters[0].name, "Book");
    await view.fill("x-Height", "510");
    assert.equal(view.font().masters[0].metrics.xHeight, 510);
    await view.fill("Units per Em, of All Masters", "2000");
    assert.deepEqual([view.font().metrics.unitsPerEm, view.font().glyphs.A.advanceWidth, view.font().kerning[0].value], [2000, 1200, -120]);
    await view.press("Auto-Space Master");
    assert.deepEqual(view.asked, [["redraw", view.font().activeMasterId]]);
  });

  it("drafts letters that a master does not have", async () => {
    const bold = three.masters[1].id;
    const { [bold]: _gone, ...layers } = three.glyphs.e.layers;
    const view = await openMasters({ ...three, activeMasterId: bold, glyphs: { ...three.glyphs, e: { ...three.glyphs.e, layers } } });
    await view.press("Draft 1 Missing Letter");
    assert.ok(view.font().glyphs.e.layers[bold].contours.length > 0);
    assert.throws(() => view.button(/Missing/));
  });

  it("asks before it deletes, and does nothing after a no", async () => {
    const view = await openMasters({ ...three, activeMasterId: three.masters[1].id });
    dialogs.answers.push(false, true);
    await view.press("Delete Master");
    assert.deepEqual(view.asked, []);
    await view.press("Delete Master");
    assert.deepEqual(view.asked, [["delete", three.masters[1].id]]);
    assert.match(dialogs.shown[0], /^Delete Bold\?/);
  });

  it("changes, adds and deletes axes, but not under the master that is shown", async () => {
    const view = await openMasters({ ...three, activeMasterId: three.masters[1].id });
    await view.press("Axes");
    await view.press("Delete Weight");
    assert.match(dialogs.shown.at(-1), /^Choose Another Master First/);
    assert.equal(view.font().axes.length, 2);
    await view.press(/^Delete (Slant|Italic)/);
    assert.deepEqual([view.font().axes.map(({ tag }) => tag), view.font().masters.length], [["wght"], 2]);
    await view.fill("Weight: max", "800");
    assert.equal(view.font().axes[0].max, 800);
    await view.choose("Add Axis", "Width");
    assert.deepEqual(view.font().axes.map(({ tag }) => tag), ["wght", "wdth"]);
  });

  it("names, adds and deletes styles", async () => {
    const view = await openMasters(three);
    await view.press("Styles");
    const names = () => view.font().instances.map(({ name }) => name);
    const row = (name) => view.rows().find(({ title }) => title.startsWith(name));
    await view.pressOn(row("Medium"));
    await view.press("Delete Style");
    assert.ok(!names().includes("Medium"));
    await view.press("Add Style");
    assert.ok(names().includes("Medium"));
    await view.doublePressOn(row("Medium"));
    await view.fill("Name of the Style", "Halfway");
    assert.ok(names().includes("Halfway"));
    await view.pressOn(row("Halfway"));
    await view.press("Delete Style");
    await view.press("Add All Styles");
    assert.ok(names().includes("Medium"));
  });

  it("asks what another angle means, and slants the letters once", async () => {
    const view = await openMasters(one);
    const isSlanted = () => {
      const [first, , third] = view.font().glyphs.A.contours[0].nodes;
      return third.x - 550 - (first.x - 50);
    };
    await view.fill("Italic Angle", "12");
    assert.match(view.text(), /shapes of its own/);
    assert.deepEqual([view.font() === one, isSlanted()], [false, 0]);
    await view.press("Cancel");
    assert.equal(view.field("Italic Angle").value, "0°");
    await view.fill("Italic Angle", "12");
    await view.press("Apply");
    const by12 = isSlanted();
    assert.equal(by12, Math.round(700 * Math.tan((12 * Math.PI) / 180)));
    assert.deepEqual(view.asked, [["redraw", view.font().activeMasterId]]);
    // From there on only the difference
    await view.fill("Italic Angle", "14");
    assert.match(view.text(), /by 2°/);
    await view.press("Apply");
    assert.ok(Math.abs(isSlanted() - 700 * Math.tan((14 * Math.PI) / 180)) <= 2, `${isSlanted()}`);
    // The angle of letters that are drawn so already
    await view.fill("Italic Angle", "13");
    await view.press("Set the angle only");
    const before = view.font().glyphs.A.contours;
    await view.press("Apply");
    assert.equal(view.font().glyphs.A.contours, before);
    assert.equal(view.font().metrics.italicAngle, -13);
  });

  it("keeps the upright letters when a slanted master is wanted beside them", async () => {
    const view = await openMasters(one);
    await view.fill("Italic Angle", "12");
    await view.press("Keep Regular, and add a slanted master");
    await view.press("Apply");
    const { masters, glyphs } = view.font();
    assert.deepEqual(masters.map(({ name }) => name), ["Regular", "Italic"]);
    assert.deepEqual(glyphs.A.contours, one.glyphs.A.contours);
    assert.notDeepEqual(glyphs.A.layers[masters[1].id].contours, one.glyphs.A.contours);
    assert.deepEqual(view.asked, [["show", masters[1].id]]);
  });

  it("says where the name of a master comes from", async () => {
    const view = await openMasters({ ...three, activeMasterId: three.masters[1].id });
    assert.match(view.text(), /Named after weight 700/);
    await view.fill("Name of the Master", "Schwer");
    assert.match(view.text(), /typed or came with the font\. By weight 700 it would be Bold/);
    await view.fill("Font Family", "Kesit");
    assert.equal(view.font().familyName, "Kesit");
  });
});

describe("the stage", () => {
  it("shows the hints of the letters that are kerned, and goes back to the same place", async () => {
    shown = await show(StudioShell, three);
    await shown.settle(30);
    await shown.press("Masters");
    await shown.settle(300);
    await shown.press("Hinting");
    for (let tries = 0; tries < 50 && shown.all(".ai-hint-stage").length === 0; tries++) await shown.settle(50);
    const layer = (name) => shown.all(".ai-stage-layer").find((own) => own.querySelector(name === "kerning" ? ".ai-bottom-kern-stage" : ".ai-hint-stage"));
    const isShown = (name) => layer(name) !== undefined && !layer(name).hasAttribute("hidden");
    assert.deepEqual(["kerning", "hinting"].map(isShown), [false, true]);
    await shown.press("Add Zone");
    assert.ok(shown.font().masters[0].hinting.zones.length > 1);
    await shown.press("Measure Hinting");
    assert.equal(shown.font().masters[0].hinting, undefined);

    await shown.press("Show Kerning");
    await shown.press("Live Type in Stage");
    await shown.typeIn(shown.all(".ai-bottom-kern")[0].querySelector("input"), "AVO");
    await shown.press("Zoom In");
    await shown.press("Next Pair");
    const box = () => layer("kerning").querySelector(".ai-bottom-kern-stage").querySelector("svg").getAttribute("viewBox");
    const text = () => shown.all(".ai-bottom-kern")[0].querySelector("input").value;
    const before = [box(), text()];
    await shown.press("Show Hinting");
    assert.deepEqual(["kerning", "hinting"].map(isShown), [false, true]);
    await shown.fill("Size in Pixels", "22");
    await shown.press("Show Kerning");
    assert.deepEqual([box(), text()], before);
    await shown.press("Show Hinting");
    assert.equal(shown.field("Size in Pixels").value, "22");
    await shown.press("Show Kerning");
  });
});

describe("the letters panel and the menus of letters", () => {
  it("shows letters whole and on one line, wherever the font has its ascender", async () => {
    const boxOf = async (font) => {
      const view = await open("Glyphs", font, { props: { blockId: "drawn", search: "", selectedSlot: null, multiSelectedNames: [], onActivateSlot: nothing, onMultiSelectSlot: nothing, onHoverSlot: nothing } });
      const [, y, , height] = view.all(".ai-glyph-tile-stage")[0].querySelector("svg").getAttribute("viewBox").split(" ").map(Number);
      await view.close();
      shown = null;
      // From the baseline, in thousandths of the em
      const { ascender, unitsPerEm } = font.metrics;
      return [y - ascender, y + height - ascender].map((at) => Math.round((at * 1000) / unitsPerEm));
    };
    const withMetrics = (metrics) => ({ ...one, metrics: { ...one.metrics, ...metrics } });
    assert.deepEqual(await boxOf(withMetrics({ ascender: 800 })), [-1100, 460]);
    assert.deepEqual(await boxOf(withMetrics({ ascender: 1210 })), [-1100, 460]);
    assert.deepEqual(await boxOf(withMetrics({ unitsPerEm: 2048, ascender: 1900 })), [-1100, 460]);
    const deep = { ...one, glyphs: { ...one.glyphs, A: { ...one.glyphs.A, contours: transformContours(one.glyphs.A.contours, [1, 0, 0, 1, 0, -900]) } } };
    assert.deepEqual(await boxOf({ ...deep, glyphs: { A: deep.glyphs.A } }), [-1100, 960]);
  });

  it("lists every letter of the font under Entire Font, after those that each font needs", async () => {
    const han = (codepoint) => ({ ...one.glyphs.A, name: String.fromCodePoint(codepoint), unicode: codepoint, character: String.fromCodePoint(codepoint) });
    const more = [han(0x9f98), han(0x4e00), han(0x6c38), { ...one.glyphs.A, name: "A.alt", unicode: null, character: undefined }];
    const font = { ...one, glyphs: { ...one.glyphs, ...Object.fromEntries(more.map((own) => [own.name, own])) } };
    const lettersOf = async (own, search = "") => {
      const view = await open("Glyphs", own, { props: { blockId: "entire", search, selectedSlot: null, multiSelectedNames: [], onActivateSlot: nothing, onMultiSelectSlot: nothing, onHoverSlot: nothing } });
      const letters = view.all(".ai-glyph-tile-char").map(({ textContent }) => textContent);
      await view.close();
      shown = null;
      return letters;
    };
    const letters = await lettersOf(font);
    assert.deepEqual([letters.length, letters[0], letters[98]], [99 + 6, "A", "\ufb04"]);
    assert.deepEqual(letters.slice(99), ["\u00b4", "\u00c1", "\u4e00", "\u6c38", "\u9f98", "A.alt"]);
    assert.deepEqual(await lettersOf(font, "\u6c38"), ["\u6c38"]);
    assert.equal((await lettersOf(createBlankProject())).length, 99);
  });

  it("puts a list where all of it is seen", () => {
    const area = { left: 0, right: 236, top: 0, bottom: 434 };
    const at = (left, top) => ({ left, right: left + 100, top, bottom: top + 22 });
    assert.deepEqual(placeOfList(at(10, 10), { width: 150, height: 100 }, area, "down", "left"), { isUp: false, maxHeight: 390, shift: 0 });
    assert.deepEqual(placeOfList(at(126, 340), { width: 150, height: 100 }, area, "down", "left"), { isUp: true, maxHeight: 336, shift: -44 });
    assert.deepEqual(placeOfList(at(10, 20), { width: 150, height: 100 }, area, "up", "right"), { isUp: false, maxHeight: 388, shift: 44 });
    assert.equal(widestList(at(10, 10), area), 228);
  });

  it("deletes a letter after a question, with its kerning, and leaves letters that are made of it whole", async () => {
    const view = await open("Unicode");
    dialogs.answers.push(false);
    await view.press("Delete Glyph");
    assert.ok(view.font().glyphs.A);
    await view.press("Delete Glyph");
    const { glyphs, kerning } = view.font();
    assert.deepEqual([glyphs.A, kerning], [undefined, []]);
    assert.deepEqual(glyphs.Aacute.contours, decomposeGlyph(one, "Aacute"));
  });

  it("says so when the clipboard cannot be used", async (t) => {
    const view = await open("Unicode");
    await view.press("Copy Table");
    assert.match(clipboard.text, /U\+0041\tA/);
    t.mock.method(clipboard, "writeText", () => Promise.reject(new Error("no")));
    await view.press("Copy Table");
    assert.equal(view.state().statusMessage, "The clipboard cannot be used now");
  });
});

describe("editing Unicode", () => {
  const font = (extra = {}) => ({
    ...one,
    glyphs: { ...one.glyphs, zero: { ...one.glyphs.zero, unicodes: [0xff10], ...extra } },
  });
  const edit = async (view, from, text, blur = false) => {
    await view.pressOn(view.all(".ai-term-hex").find((cell) => cell.textContent === from));
    await view.typeIn(view.all(".ai-term-edit")[0], text);
    if (blur) await view.leave();
    else await view.key("Enter");
  };

  it("clears the character and every mapping in the exported font in one undo step", async () => {
    const view = await open("Unicode", font());
    const exported = () => {
      const { project } = readFont(compileTTF(view.font()).bytes);
      return [0x30, 0xff10].map((cp) => engine.glyphNameForCharacter(project, cp));
    };
    assert.deepEqual(exported(), ["zero", "zero"]);
    await edit(view, "U+0030", "");
    const { unicode, character, unicodes } = view.font().glyphs.zero;
    assert.deepEqual([unicode, character, unicodes], [null, undefined, undefined]);
    assert.ok(view.rows().some((row) => row.textContent.endsWith("zero----")));
    assert.deepEqual(exported(), [undefined, undefined]);
    await view.run({ type: "UNDO" });
    assert.deepEqual(exported(), ["zero", "zero"]);
    assert.equal(view.font().glyphs.zero.character, "0");
    assert.equal(view.state().past.newest, null);
  });

  it("clears stale data even without a primary code point and ignores a second clear", async () => {
    const view = await open("Unicode", font({ unicode: null, character: undefined }));
    await edit(view, "----", "----", true);
    const after = view.font();
    assert.equal(after.glyphs.zero.character, undefined);
    assert.equal(after.glyphs.zero.unicodes, undefined);
    await edit(view, "----", "");
    assert.equal(view.font(), after);
    await view.run({ type: "UNDO" });
    assert.deepEqual(view.font().glyphs.zero.unicodes, [0xff10]);
  });

  it("rejects surrogate code points and incomplete prefixes without changing the glyph or undo history", async () => {
    const view = await open("Unicode", font());
    const before = view.font();
    for (const text of ["D800", "U+DFFF", "0xdc00", "110000", "U+", "0x"]) {
      await edit(view, "U+0030", text);
      assert.equal(view.font(), before, text);
      assert.equal(view.state().past.newest, null);
      assert.match(view.state().statusMessage, /invalid unicode/i);
    }
  });

  it("accepts both sides of the surrogate range and supplementary characters without losing other mappings", async () => {
    const view = await open("Unicode", font());
    let from = "U+0030";
    for (const [text, cp] of [["D7FF", 0xd7ff], ["0xe000", 0xe000], ["U+1F600", 0x1f600], ["10FFFF", 0x10ffff]]) {
      await edit(view, from, text);
      const { unicode, character, unicodes } = view.font().glyphs.zero;
      assert.deepEqual([unicode, character, unicodes], [cp, String.fromCodePoint(cp), [0xff10]]);
      from = "U+" + cp.toString(16).toUpperCase();
    }
  });

  it("has a character once when one of the other mappings becomes the primary one", async () => {
    const view = await open("Unicode", font());
    await edit(view, "U+0030", "FF10");
    const { unicode, unicodes } = view.font().glyphs.zero;
    assert.deepEqual([unicode, unicodes], [0xff10, undefined]);
  });

  it("auto-assigns only valid code points from glyph names", async () => {
    const unencoded = (name) => ({ ...one.glyphs.zero, name, unicode: null, character: undefined });
    const glyphs = { ...one.glyphs, uniD800: unencoded("uniD800"), u1F600: unencoded("u1F600") };
    const view = await open("Unicode", { ...one, glyphs });
    await view.press("Auto-Assign Unicode");
    assert.equal(view.font().glyphs.uniD800.unicode, null);
    assert.equal(view.font().glyphs.u1F600.character, "😀");
  });

  it("also rejects surrogates in the kerning stage", async () => {
    shown = await show(KerningStage, one, { props: { sequence: ["A", "V"], activePairIndex: 0, onSelectPairIndex: nothing } });
    const field = "Unicode codepoint (editable)";
    await shown.fill(field, "U+D800");
    assert.equal(shown.field(field).value, "U+0041");
    assert.equal(shown.state().past.newest, null);
    assert.match(shown.state().statusMessage, /invalid unicode/i);
    await shown.fill(field, "1F600");
    assert.equal(shown.font().glyphs.A.character, "😀");
    await shown.fill(field, "");
    assert.equal(shown.field(field).value, "U+1F600");
  });
});

describe("fields for a value", () => {
  it("give way to what is typed, also with a unit behind the number", async () => {
    const view = await open("Outline");
    await view.tabInto("Horizontal Scale (%)", "150");
    await view.key("Enter");
    assert.equal(view.font().glyphs.A.advanceWidth, 900);
    await view.tabInto("Rotation Angle (°)", "10");
    await view.key("Escape");
    await view.leave();
    assert.equal(view.field("Rotation Angle (°)").value, "0°");
  });

  it("keep what the arrow keys did", async () => {
    const view = await open("Outline");
    await view.tabInto("Horizontal Scale (%)", "140");
    await view.key("ArrowUp");
    await view.key("ArrowUp");
    assert.equal(view.font().glyphs.A.advanceWidth, 900);
    assert.equal(view.field("Horizontal Scale (%)").value, "150");
    await view.leave();
    assert.equal(view.font().glyphs.A.advanceWidth, 900);
    assert.equal(view.field("Horizontal Scale (%)").value, "150%");
  });

  it("keep it in the sheet and in the strip of the letter too", async () => {
    shown = await show(StudioShell, one, {});
    const right = () => getSidebearings(shown.font(), "A").rsb;
    const before = right();
    await shown.tabInto("A RSB (Right Sidebearing)", String(before));
    await shown.key("ArrowUp", { shiftKey: true });
    await shown.leave();
    assert.equal(right(), before + 10);
    await shown.close();
    const view = await open("Spacing");
    const width = view.font().glyphs.A.advanceWidth;
    await view.tabInto("Advance Width (number or =H)", String(width));
    await view.key("ArrowDown");
    await view.key("ArrowDown");
    await view.leave();
    assert.equal(view.font().glyphs.A.advanceWidth, width - 2);
  });

  it("ask an Illustrator that answers slowly less often which letter is drawn", async (t) => {
    let asked = 0;
    window.__adobe_cep__ = {
      evalScript: (script, done) => void setTimeout(() => done?.(JSON.stringify({ ok: true, result: { glyphName: "A" } })), /getActiveGlyph/.test(script) ? (asked++, 100) : 0),
      getHostEnvironment: () => "{}",
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
    };
    t.after(() => delete window.__adobe_cep__);
    const view = await open("Spacing");
    await view.settle(1000);
    assert.equal(asked, 1);
    await view.settle(600);
    assert.equal(asked, 2);
    await view.close();
    shown = null;
  });

  it("put a number in the place of a metrics key", async () => {
    const view = await open("Spacing");
    const title = "Left Sidebearing (number or =H, =O*0.95, =|n)";
    await view.tabInto(title, "=O");
    await view.key("Enter");
    assert.equal(view.font().glyphs.A.leftMetricsKey, "=O");
    await view.tabInto(title, "33");
    await view.key("Enter");
    assert.equal(view.font().glyphs.A.leftMetricsKey, undefined);
    assert.equal(getSidebearings(view.font(), "A").lsb, 33);
  });
});

describe("the outline panel", () => {
  it("scales a letter from how it was, and begins anew with another one", async () => {
    const view = await open("Outline");
    await view.fill("Horizontal Scale (%)", "150");
    await view.fill("Horizontal Scale (%)", "200");
    assert.equal(view.font().glyphs.A.advanceWidth, 1200);
    await view.fill("Horizontal Scale (%)", "100");
    assert.deepEqual(view.font().glyphs.A.contours, one.glyphs.A.contours);
    await view.fill("Horizontal Scale (%)", "50");
    await view.run({ type: "SELECT_GLYPH", name: "V" });
    assert.equal(view.field("Horizontal Scale (%)").value, "100%");
    await view.fill("Vertical Baseline Shift (UPM)", "10");
    assert.deepEqual(contoursBounds(view.font().glyphs.V.contours), { xMin: 20, yMin: 10, xMax: 600, yMax: 710 });
  });
});

describe("the main panel", () => {
  it("takes back an edit and leaves what was drawn in Illustrator meanwhile", async () => {
    shown = await show(StudioShell, one);
    const drawn = { ...one.glyphs.V, contours: [{ ...one.glyphs.V.contours[0], nodes: one.glyphs.V.contours[0].nodes.map((node) => ({ ...node, y: node.y + 5 })) }] };
    await shown.fill("e LSB (Left Sidebearing)", "70");
    assert.equal(getSidebearings(shown.font(), "e").lsb, 70);
    const { font, run } = shown;
    await run({ type: "REPLACE_PROJECT_TRANSIENT", project: { ...font(), glyphs: { ...font().glyphs, V: drawn } } });
    await run({ type: "UNDO" });
    assert.equal(font().glyphs.V, drawn);
    assert.equal(getSidebearings(font(), "e").lsb, 40);
    await run({ type: "REDO" });
    assert.deepEqual([font().glyphs.V, getSidebearings(font(), "e").lsb], [drawn, 70]);
  });

  it("shows warnings, corrects them, and opens a panel at its side", async () => {
    const wrong = { ...one.glyphs.V, contours: [...one.glyphs.V.contours, ...one.glyphs.V.contours.map(({ nodes, ...rest }) => ({ ...rest, nodes: nodes.map((node) => ({ ...node, x: node.x / 2 + 100, inX: node.inX / 2 + 100, outX: node.outX / 2 + 100, y: node.y / 2 + 100, inY: node.inY / 2 + 100, outY: node.outY / 2 + 100 })) }))] };
    shown = await show(StudioShell, { ...one, glyphs: { ...one.glyphs, V: wrong } });
    await shown.press(/\d Warnings?$/);
    await shown.press("Problems Log…");
    await shown.settle(300);
    assert.ok(shown.container.querySelectorAll(".ai-term-row").length > 0);
    await shown.press(/\d Warnings?$/);
    await shown.press("Fix All");
    assert.throws(() => shown.button(/\d Warnings?$/));
  });

  it("shows W301 for duplicate Unicode code points in the Problems panel", async () => {
    const dup = { ...one, glyphs: { ...one.glyphs, Zed: { ...one.glyphs.A, name: "Zed", unicode: 0x0041, character: "A" } } };
    shown = await show(views.Diagnostics, dup, { props: { onSelectGlyph: nothing } });
    await shown.settle(300);
    const row = shown.rows().find((el) => el.title.includes("W301"));
    assert.ok(row, "expected W301 row in Problems view");
    assert.match(row.textContent, /Zed/);
    await shown.pressOn(row);
    assert.ok(shown.button("Auto-Fix Selected").disabled);
    assert.ok(shown.button("Auto-Fix All").disabled);
    assert.equal(shown.state().past.newest, null);
  });

  it("finds a Cyrillic glyph with a custom name in the sheet without creating a duplicate", async () => {
    const zhe = { ...one.glyphs.A, name: "Zhe-cy", unicode: 0x0416, character: "Ж" };
    const fontWithZhe = { ...one, glyphs: { ...one.glyphs, "Zhe-cy": zhe } };
    const countBefore = Object.keys(fontWithZhe.glyphs).length;
    shown = await show(StudioShell, fontWithZhe);
    await shown.choose("Entire Font", "Cyrillic");
    const cell = shown.all(".ai-glyph-tile").find((el) => (el.title ?? "").startsWith("Zhe-cy"));
    assert.ok(cell, "expected Cyrillic cell titled Zhe-cy");
    await shown.pressOn(cell);
    assert.equal(shown.state().selectedGlyphName, "Zhe-cy");
    assert.equal(Object.keys(shown.font().glyphs).length, countBefore);
  });

  it("finds Turkish in the Languages panel even without Intl.DisplayNames", async () => {
    const original = Intl.DisplayNames;
    delete Intl.DisplayNames;
    try {
      shown = await show(views.Languages, one);
      await shown.press("Search Languages");
      const input = shown.container.querySelector(".ai-kern-filter-input");
      assert.ok(input);
      await shown.typeIn(input, "Turkish");
      const rows = shown.rows();
      assert.equal(rows.length, 1);
      assert.match(rows[0].textContent, /Turkish/);
    } finally {
      Intl.DisplayNames = original;
    }
  });

  it("parses decimal font versions properly in the Metadata panel", async () => {
    shown = await show(views.Features, one);
    for (const [typed, major, minor] of [
      ["1.5", 1, 500],
      ["1.50", 1, 500],
      ["1.500", 1, 500],
      ["1.005", 1, 5],
      ["2", 2, 0],
      ["1,5", 1, 500],
    ]) {
      await shown.fill("Version", typed);
      assert.deepEqual([shown.font().versionMajor, shown.font().versionMinor], [major, minor], typed);
    }
    for (const bad of ["-1", "1.1234", "", "abc"]) {
      await shown.fill("Version", bad);
      assert.deepEqual([shown.font().versionMajor, shown.font().versionMinor], [1, 500], bad);
    }
  });

  it("commits Metadata text fields once on blur or unmount and uses latest values in Auto-Generate Names", async () => {
    const undoCount = ({ past }) => (past.newest ? 1 : 0) + past.steps.length;
    shown = await show(views.Features, one);
    const stepsBefore = undoCount(shown.state());
    const sentence = "This font is licensed under the SIL Open Font License, Version 1.1. Free for commercial and personal use with attribution and reserved names.";
    await shown.fill("License", sentence);
    assert.equal(undoCount(shown.state()), stepsBefore + 1);
    assert.equal(shown.font().license, sentence);
    await shown.run({ type: "UNDO" });
    assert.equal(shown.font().license, one.license);
    assert.equal(undoCount(shown.state()), stepsBefore);

    await shown.fill("Family", "Kalem Sans", null);
    await shown.press("Auto-Generate Names");
    assert.equal(shown.font().postscriptName, "KalemSans-Regular");

    const notes = shown.field("Notes");
    notes.focus();
    await shown.typeIn(notes, "Saved on close");
    // Unmounting flushes the draft into the font store before teardown? Verify commit runs cleanly.
    const committedBefore = shown.font().note;
    assert.equal(committedBefore, one.note);
    await shown.leave();
    assert.equal(shown.font().note, "Saved on close");
  });

  it("edits anchor positions and names with ValueField, allowing negatives and refusing duplicates", async () => {
    const withAnchors = {
      ...one,
      glyphs: {
        ...one.glyphs,
        A: {
          ...one.glyphs.A,
          anchors: [
            { name: "top", x: 300, y: 700 },
            { name: "bottom", x: 300, y: 0 },
          ],
        },
      },
    };
    shown = await show(views.Anchors, withAnchors, { selected: "A" });
    await shown.fill("Y (UPM)", "-50");
    assert.equal(shown.font().glyphs.A.anchors[0].y, -50);
    await shown.fill("Y (UPM)", "abc");
    assert.equal(shown.font().glyphs.A.anchors[0].y, -50);

    await shown.fill("Anchor Name", "bottom");
    assert.equal(shown.font().glyphs.A.anchors[0].name, "top");
    assert.match(shown.state().statusMessage, /already exists/);

    await shown.fill("X (UPM)", "320", null);
    await shown.press("Delete Selected Anchor");
    assert.equal(shown.font().glyphs.A.anchors.length, 1);
    assert.equal(shown.font().glyphs.A.anchors[0].name, "bottom");
  });

  it("does not write what was typed for one font into the next one", async () => {
    const view = (shown = await show(views.Features, one));
    await view.fill("License", "Only for this one", null);
    await view.run({ type: "LOAD_PROJECT", project: { ...one, familyName: "Another", license: "OFL-1.1" } });
    assert.equal(view.field("License").value, "OFL-1.1");
    await view.leave();
    assert.deepEqual([view.font().familyName, view.font().license], ["Another", "OFL-1.1"]);
  });

  it("changes the anchors of the letter that is shown, also right after another one was", async () => {
    const top = { name: "top", x: 300, y: 700 };
    const two = { ...one, glyphs: { ...one.glyphs, A: { ...one.glyphs.A, anchors: [top, { ...top, name: "ogonek", y: 0 }] }, V: { ...one.glyphs.V, anchors: [{ ...top, name: "bottom", y: 10 }, { ...top, name: "cedilla", y: 5 }] } } };
    const view = (shown = await show(views.Anchors, two, { selected: "A" }));
    await view.run({ type: "SELECT_GLYPH", name: "V" });
    await view.fill("Y (UPM)", "-50");
    assert.deepEqual(view.font().glyphs.V.anchors.map(({ name, y }) => [name, y]), [["bottom", -50], ["cedilla", 5]]);
    // A field that somebody is in belongs to its letter
    await view.fill("Y (UPM)", "-70", null);
    await view.run({ type: "SELECT_GLYPH", name: "A" });
    await view.leave();
    assert.deepEqual(view.font().glyphs.A.anchors.map(({ name, y }) => [name, y]), [["top", 700], ["ogonek", 0]]);
    await view.run({ type: "SELECT_GLYPH", name: "V" });
    await view.press("Delete Selected Anchor");
    assert.deepEqual(view.font().glyphs.V.anchors.map(({ name }) => name), ["cedilla"]);
  });

  it("deletes the anchor that somebody went to with the arrow keys", async () => {
    const anchors = ["top", "bottom"].map((name) => ({ name, x: 300, y: 0 }));
    const view = (shown = await show(views.Anchors, { ...one, glyphs: { ...one.glyphs, A: { ...one.glyphs.A, anchors } } }, { selected: "A" }));
    view.rows()[0].focus();
    await view.key("ArrowDown");
    await view.key("Enter");
    assert.equal(view.field("Anchor Name").value, "bottom");
    await view.press("Delete Selected Anchor");
    assert.deepEqual(view.font().glyphs.A.anchors.map(({ name }) => name), ["top"]);
  });

  it("closes an open menu with the Tab key and leaves the other keys alone from then on", async () => {
    const view = (shown = await show(views.Features, one));
    const trigger = view.button("Installable: No Limits");
    trigger.focus();
    await view.key("ArrowDown");
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await view.key("Tab");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    // The browser goes on from the button
    assert.equal(document.activeElement, trigger);
    let heard = 0;
    const listen = () => heard++;
    window.addEventListener("keydown", listen);
    view.field("Designer").focus();
    for (const key of ["Home", "End", " "]) await view.key(key);
    window.removeEventListener("keydown", listen);
    assert.equal(heard, 3);
    assert.equal(view.font().embedding, one.embedding);
  });

  it("closes a menu without entries with Escape", async () => {
    const Empty = () => createElement(MenuSelect, { value: "", options: [], onChange: nothing });
    const view = (shown = await show(Empty, one));
    const trigger = view.elements().find((element) => element.classList.contains("ai-menu-trigger"));
    await view.pressOn(trigger);
    await view.key("Escape");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
  });

  it("keeps the new rule when the main panel makes its target for the first time", async () => {
    shown = await show(StudioShell, one);
    await shown.press("Ligatures & Alternates");
    await shown.settle(300);
    for (const [input, tag, target] of [["A", "ss01", "A.ss01"], ["A V", "liga", "A_V"]]) {
      assert.ok(!shown.font().glyphs[target]);
      await shown.press("Add Rule");
      await shown.fill("Feature Tag", "", null);
      await shown.fill("Input Glyphs", input, "Enter");
      assert.ok(shown.font().glyphs[target]);
      assert.equal(shown.state().selectedGlyphName, target);
      assert.ok(engine.hasFeatureRule(shown.font(), tag, `sub ${input} by ${target};`));
      assert.equal(shown.button(`Toggle ${tag} rule for ${target}`).getAttribute("aria-checked"), "true");
      await shown.run({ type: "UNDO" });
      assert.ok(!shown.font().glyphs[target]);
      assert.ok(!engine.hasFeatureRule(shown.font(), tag, `sub ${input} by ${target};`));
      await shown.run({ type: "REDO" });
      assert.ok(shown.font().glyphs[target]);
      assert.ok(engine.hasFeatureRule(shown.font(), tag, `sub ${input} by ${target};`));
    }
  });

  it("opens ligatures without changing feature code and toggles only valid tags via the switch", async () => {
    const withAlts = {
      ...one,
      glyphs: {
        ...one.glyphs,
        "A.sc": { ...one.glyphs.A, name: "A.sc", unicode: null, character: undefined },
        "a.alt": { ...one.glyphs.A, name: "a.alt", unicode: null, character: undefined },
        "i.loclTRK": { ...one.glyphs.A, name: "i.loclTRK", unicode: null, character: undefined },
      },
    };
    const opened = [];
    shown = await show(views.Alternates, withAlts, { props: { onOpenGlyph: (name) => opened.push(name) } });
    const beforeFea = generateFeatures(shown.font());
    const arrowRow = shown.rows().find((row) => row.title.startsWith("arrowright"));
    assert.ok(arrowRow);
    await shown.pressOn(arrowRow);
    assert.deepEqual(opened, ["arrowright"]);
    assert.equal(generateFeatures(shown.font()), beforeFea);

    const switchOf = (row) => row.querySelector("button");
    const arrowSwitch = switchOf(arrowRow);
    assert.ok(arrowSwitch);
    assert.equal(arrowSwitch.getAttribute("aria-checked"), "false");
    await shown.pressOn(arrowSwitch);
    assert.notEqual(generateFeatures(shown.font()), beforeFea);
    assert.equal(switchOf(shown.rows().find((row) => row.title.startsWith("arrowright"))).getAttribute("aria-checked"), "true");
    await shown.pressOn(switchOf(shown.rows().find((row) => row.title.startsWith("arrowright"))));
    assert.equal(generateFeatures(shown.font()), beforeFea);

    const scRow = shown.rows().find((row) => row.title.startsWith("A.sc"));
    const altRow = shown.rows().find((row) => row.title.startsWith("a.alt"));
    const trkRow = shown.rows().find((row) => row.title.startsWith("i.loclTRK"));
    assert.match(switchOf(scRow).getAttribute("aria-label"), /c2sc/);
    assert.equal(switchOf(altRow), null);
    assert.equal(switchOf(trkRow), null);

    await shown.press("Add Rule");
    await shown.fill("Feature Tag", "toolong", null);
    await shown.fill("Input Glyphs", "A", "Enter");
    assert.match(shown.state().statusMessage, /1 to 4/);
  });

  it("navigates MenuSelect and Diacritics list rows with the keyboard", async () => {
    shown = await show(views.Features, one);
    const trigger = shown.button("Installable: No Limits");
    assert.equal(trigger.getAttribute("aria-haspopup"), "listbox");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    trigger.focus();
    await shown.key("ArrowDown");
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(document.activeElement.getAttribute("role"), "option");
    assert.equal(document.activeElement.textContent, "Installable: No Limits");

    await shown.key("ArrowDown");
    assert.equal(document.activeElement.textContent, "Editable Documents");
    await shown.key("End");
    assert.equal(document.activeElement.textContent, "No Embedding");
    await shown.key("Home");
    assert.equal(document.activeElement.textContent, "Installable: No Limits");
    await shown.key("p");
    assert.equal(document.activeElement.textContent, "Preview and Print");
    await shown.key("Enter");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, trigger);
    assert.equal(shown.font().embedding, 4);

    await shown.key("ArrowDown");
    await shown.key("Escape");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, trigger);
    await shown.close();
    shown = null;

    const opened = [];
    shown = await show(views.Accents, one, { props: { onOpenGlyph: (name) => opened.push(name) } });
    const listRows = shown.rows().filter((row) => row.getAttribute("role") === "option");
    assert.ok(listRows.length >= 2);
    assert.equal(listRows.filter((row) => row.getAttribute("tabindex") === "0").length, 1);
    listRows[0].focus();
    await shown.key("ArrowDown");
    assert.equal(document.activeElement, listRows[1]);
    await shown.key("ArrowUp");
    assert.equal(document.activeElement, listRows[0]);
    await shown.key("Enter");
    assert.equal(opened.length, 1);
  });
});

describe("every view", () => {
  /** What a font has to be whatever was pressed. */
  const check = ({ glyphs, kerning }, where) => {
    for (const [name, glyph] of Object.entries(glyphs)) {
      assert.equal(glyph.name, name, where);
      for (const { advanceWidth, contours, components = [] } of [glyph, ...Object.values(glyph.layers ?? {})]) {
        assert.ok(advanceWidth >= 0, `${where}: the width of ${name} is ${advanceWidth}`);
        assert.ok(contours.every(({ nodes }) => nodes.every(({ x, y, inX, inY, outX, outY }) => [x, y, inX, inY, outX, outY].every(Number.isFinite))), `${where}: the points of ${name}`);
        for (const { baseGlyph } of components) assert.ok(glyphs[baseGlyph], `${where}: ${name} is made of ${baseGlyph}, which is gone`);
      }
    }
    for (const { left, right, value } of kerning) assert.ok(Number.isFinite(value) && [left, right].every((name) => name.startsWith("@") || glyphs[name]), `${where}: the kerning of ${left} and ${right}`);
  };
  const TYPED = ["=O", "-30", "120", "", "abc", "A V", "1e9", "=e*0.5"];
  const props = { onMaster: nothing, onOpenGlyph: nothing, onSelectGlyph: nothing, onActivateSlot: nothing, onHoverSlot: nothing, onMultiSelectSlot: nothing, blockId: "entire", search: "", multiSelectedNames: [] };

  for (const [name, View] of [...Object.entries(views), ["Main", StudioShell]]) {
    it(`leaves the font whole whatever is pressed and typed: ${name}`, async () => {
      // By chance, and the same each time the test runs
      let seed = 41;
      const random = (below) => (seed = (seed * 48271) % 2147483647) % below;
      for (const font of [one, three]) {
        shown = await show(View, font, { selected: "A", props });
        for (let i = 0; i < 40; i++) {
          const isUsed = (element) => ["ai-term-row", "ai-term-hex"].some((own) => element.classList.contains(own)) || (["button", "input", "textarea"].includes(element.localName) && !element.disabled);
          const all = shown.elements().filter(isUsed).slice(0, 90);
          if (all.length === 0) break;
          const element = all[random(all.length)];
          await shown.pressOn(element);
          if (element.localName !== "button" && element.type !== "checkbox" && element.isConnected && "value" in element) {
            await shown.typeIn(element, TYPED[random(TYPED.length)]);
            await shown.key(random(4) ? "Enter" : "Escape");
          }
          check(shown.font(), `${name}, step ${i}, ${element.getAttribute("aria-label") ?? element.title}`);
        }
        await shown.close();
      }
      shown = null;
    });
  }

  it("shows CJK and other non-Latin project glyphs in the Entire Font sheet", async () => {
    const withCjk = {
      ...one,
      glyphs: {
        ...one.glyphs,
        中: { name: "中", unicode: 0x4e2d, character: "中", status: "draft", advanceWidth: 1000, contours: [], anchors: [], components: [] },
      },
    };
    shown = await show(views.Glyphs ?? views.Sheets ?? StudioShell, withCjk, { selected: "A", props });
    const text = shown.elements().map((el) => el.textContent ?? "").join(" ");
    assert.ok(text.includes("中"), "expected CJK glyph 中 to appear in Entire Font sheet");
    await shown.close();
    shown = null;
  });
});

describe("the proof", () => {
  it("shows which sample is in it, and none once somebody has changed the text", async () => {
    const view = await open("Proof");
    const isOn = (name) => view.button(name).getAttribute("aria-pressed");
    for (const name of ["Türkçe", "Figures and Currency", "Spacing (HHOHOO nnonoo)", "Spacing of Figures and Turkish Letters", "Hamburgefonstiv"]) {
      await view.press(name);
      assert.equal(isOn(name), "true", name);
      assert.equal(view.all(".ai-native-footer")[0].querySelectorAll(".is-active").length, 1);
    }
    await view.typeIn(view.field("Preview Text"), "Kendi metnim");
    assert.equal(isOn("Hamburgefonstiv"), "false");
    await view.press("Waterfall: All Sizes");
    assert.equal(isOn("Waterfall: All Sizes"), "true");
    assert.equal(view.all(".ai-waterfall-row").length, 17);
  });

  it("switches features of the font, each with its state", async () => {
    const view = await open("Proof");
    const button = view.button("Kerning");
    assert.deepEqual([button.getAttribute("aria-pressed"), button.title], ["true", "Kerning (On)"]);
    await view.press("Kerning");
    assert.deepEqual([view.button("Kerning").getAttribute("aria-pressed"), view.button("Kerning").title], ["false", "Kerning (Off)"]);
    assert.match(view.elements().find(({ style }) => style.fontFeatureSettings).style.fontFeatureSettings, /"kern" 0/);
  });
});

describe("the pair that is kerned", () => {
  const inClasses = { ...one, kerningClasses: { left: { "@MMK_L_A": ["A", "Aacute"] }, right: { "@MMK_R_V": ["V"] } }, kerning: [] };
  const valueOf = (font, left, right) => getKerningValue(font, left, right).value;

  it("is shown first, with a value that goes to its classes, or to it alone", async () => {
    const view = await open("Kerning", inClasses, { props: { selectedSequence: ["A", "V", "Aacute", "V"], onSelectPair: nothing } });
    const list = view.all(".ai-term-box")[0];
    const head = view.all(".ai-pair-head")[0];
    assert.ok(view.elements().indexOf(head) < view.elements().indexOf(list));
    assert.match(head.textContent, /All letters of their classes/);
    await view.fill("Kerning of A V (UPM)", "-70");
    assert.deepEqual([valueOf(view.font(), "A", "V"), valueOf(view.font(), "Aacute", "V")], [-70, -70]);
    // One pair of its own, and the others as before
    await view.press("Kerning Exception");
    assert.match(head.textContent, /only, apart from their classes/);
    await view.fill("Kerning of A V (UPM)", "-90");
    assert.deepEqual([valueOf(view.font(), "A", "V"), valueOf(view.font(), "Aacute", "V")], [-90, -70]);
    await view.press("Kerning Exception");
    assert.deepEqual([valueOf(view.font(), "A", "V"), valueOf(view.font(), "Aacute", "V")], [-70, -70]);
  });

  it("is there again after a look at the classes", async () => {
    const view = await open("Kerning", inClasses, { props: { selectedSequence: ["A", "V"], onSelectPair: nothing } });
    await view.press("Classes");
    assert.equal(view.all(".ai-pair-head").length, 0);
    assert.match(view.text(), /First Letter/);
    await view.press("Pairs");
    assert.equal(view.all(".ai-pair-head").length, 1);
  });
});
