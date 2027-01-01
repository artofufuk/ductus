/** The panels that show letters by what they are for: anchors, languages, ligatures and accents. */
import { act } from "react";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { clipboard, dialogs, loadViews, pointer, show } from "./dom.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

const NAMES = ["Accents", "Alternates", "Anchors", "Languages", "OpenType"];
const [{ createBlankProject }, engine, ...modules] = await loadViews("@ductus/font-engine", ...NAMES.map((name) => `/src/views/${name}View.tsx`));
const views = Object.fromEntries(NAMES.map((name, i) => [name, modules[i][`${name}View`]]));
const { buildAllComposites, codepointForGlyphName, drawOutComponents } = engine;
const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
const box = (left, bottom, right, top) => ({ closed: true, nodes: [at(left, bottom), at(right, bottom), at(right, top), at(left, top)] });
const letter = (name, unicode, contours, more = {}) => ({ name, unicode, character: unicode === null ? name : String.fromCodePoint(unicode), status: "draft", advanceWidth: 600, contours, anchors: [], components: [], ...more });
const base = smallFont(createBlankProject());
const fontOf = (...glyphs) => ({ ...base, kerning: [], glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.name, glyph])) });
const capital = (char) => letter(char, char.codePointAt(0), [box(50, 0, 550, 700)], { anchors: [{ name: "top", x: 300, y: 720 }] });
const small = (char) => letter(char, char.codePointAt(0), [box(50, 0, 450, 500)], { advanceWidth: 500 });
const mark = (name, unicode, top = 850) => letter(name, unicode, [box(-160, top - 100, -40, top)], { advanceWidth: 0, anchors: [{ name: "_top", x: -100, y: top - 110 }] });
const MARKS = [mark("acutecomb", 0x301), mark("brevecomb", 0x306), mark("dieresiscomb", 0x308), mark("dotaccentcomb", 0x307), letter("cedillacomb", 0x327, [box(-160, -200, -40, 0)], { advanceWidth: 0 })];
const turkish = fontOf(...[..."ACGIOSU"].map(capital), ...[..."acgosu"].map(small), letter("dotlessi", 0x131, [box(50, 0, 150, 500)]), ...MARKS);

let shown = null;
const opened = [];
const open = async (name, font, options = {}) => {
  opened.length = 0;
  return (shown = await show(views[name], font, { props: { onOpenGlyph: (...slot) => opened.push(slot) }, ...options }));
};
afterEach(async () => {
  await shown?.close();
  shown = null;
});

describe("the anchors panel", () => {
  const font = { ...turkish, glyphs: { ...turkish.glyphs, A: { ...turkish.glyphs.A, anchors: [{ name: "top", x: 300, y: 720 }, { name: "bottom", x: 300, y: 0 }] } } };
  const points = () => shown.all(".ai-anchor-point");

  it("moves the point with the numbers, and the numbers with the point, in one step to undo", async () => {
    const view = await open("Anchors", font, { selected: "A" });
    assert.equal(view.all(".ai-term-ln").length, 0);
    const placeOf = (i) => points()[i].getAttribute("transform");
    const before = placeOf(0);
    await view.fill("X (UPM)", "340");
    assert.notEqual(placeOf(0), before);
    const steps = view.state().past?.length;

    await pointer("mousedown", points()[1], 100, 100);
    assert.equal(view.field("Anchor Name").value, "bottom");
    await pointer("mousemove", window, 110, 90);
    await pointer("mousemove", window, 120, 70);
    await pointer("mouseup", window, 120, 70);
    const { x, y } = view.font().glyphs.A.anchors[1];
    assert.ok(x > 300 && y > 0, `${x}, ${y}`);
    assert.ok(Math.abs((x - 300) / y - 20 / 30) < 0.03, "as far across as up, by the pointer");
    assert.deepEqual([view.field("X (UPM)").value, view.field("Y (UPM)").value], [String(x), String(y)]);
    // Nothing moves after the button is up
    await pointer("mousemove", window, 300, 300);
    assert.equal(view.font().glyphs.A.anchors[1].x, x);
    if (steps !== undefined) assert.equal(view.state().past.length, steps + 1);
    await view.run({ type: "UNDO" });
    assert.deepEqual(view.font().glyphs.A.anchors, [{ name: "top", x: 340, y: 720 }, { name: "bottom", x: 300, y: 0 }]);
  });

  it("still filters, adds, places and deletes", async () => {
    const view = await open("Anchors", font, { selected: "A" });
    await view.press("Filter");
    await view.typeIn(view.field("Filter anchors..."), "bot");
    assert.equal(view.rows().length, 1);
    assert.equal(view.field("Anchor Name").value, "bottom");
    // A point that the filter hides from the list can be taken all the same
    await pointer("mousedown", points()[0], 10, 10);
    await pointer("mouseup", window, 10, 10);
    assert.deepEqual([view.rows().length, view.field("Anchor Name").value], [2, "top"]);
    await view.press("Add Anchor");
    await view.typeIn(view.field("top, top_1, bottom, _top..."), "ogonek");
    await view.key("Enter");
    assert.equal(view.field("Anchor Name").value, "ogonek");
    await view.press("Delete Selected Anchor");
    assert.deepEqual(view.font().glyphs.A.anchors.map(({ name }) => name), ["top", "bottom"]);
    await view.press("Auto-Place Anchors");
    assert.equal(view.font().glyphs.A.anchors.length, 2);
  });

  it("deletes the anchor whose field has the keyboard", async () => {
    const view = await open("Anchors", font, { selected: "A" });
    await view.pressOn(view.rows()[1]);
    // The fields are always those of the anchor that is chosen
    const field = view.field("Y (UPM)");
    assert.equal(field.value, "0");
    await act(async () => field.focus());
    await view.press("Delete Selected Anchor");
    assert.deepEqual(view.font().glyphs.A.anchors.map(({ name }) => name), ["top"]);
  });
});

describe("the languages panel", () => {
  const boxes = () => shown.all(".ai-language-letters")[0].childNodes;
  const openLanguage = async (font, words, name) => {
    const view = await open("Languages", font);
    await view.press("Search Languages");
    await view.typeIn(view.field("Language, country or script..."), words);
    await view.pressOn(view.rows().find((row) => row.textContent.includes(name)));
    return view;
  };

  it("shows the letters of a language in place of a sentence, and marks those that are missing", async () => {
    const built = buildAllComposites(turkish).project;
    const view = await openLanguage(built, "Turkish", "Turkish");
    const all = Array.from(boxes());
    assert.ok(all.length > 50, `${all.length}`);
    const named = (char) => all.find((own) => own.getAttribute("aria-label").startsWith(`${char} `));
    assert.match(named("B").getAttribute("aria-label"), /missing/);
    assert.ok(named("B").classList.contains("is-missing"));
    assert.ok(!named("Ç").classList.contains("is-missing"));
    assert.equal(named("Ç").querySelectorAll("path").length, 1, "as the font has it");
    await view.pressOn(named("Ç"));
    await view.pressOn(named("B"));
    assert.deepEqual(opened, [["Ccedilla", "Ç", 0xc7], ["B", "B", 0x42]]);
    await view.press("Show Missing Only");
    assert.ok(Array.from(boxes()).every((own) => own.classList.contains("is-missing")));
    assert.ok(boxes().length < all.length);
  });

  it("shows a complete language in the same way", async () => {
    const letters = [...new Set([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"])].map(capital);
    const view = await openLanguage(fontOf(...letters), "English", "English");
    const missing = view.all(".is-missing").length;
    assert.match(view.text(), missing === 0 ? /All \d+ letters are in the font/ : /letters? (is|are) missing/);
    assert.ok(boxes().length >= 52);
  });

  it("opens the glyph that has the character, whatever its name is", async () => {
    const odd = { ...capital("A"), name: "A.latin" };
    const view = await openLanguage(fontOf(odd), "English", "English");
    await view.pressOn(Array.from(boxes()).find((own) => own.getAttribute("aria-label").startsWith("A ")));
    assert.deepEqual(opened, [["A.latin", "A", 0x41]]);
  });

  it("reaches the letters after the first 240", async () => {
    const view = await openLanguage(turkish, "Japanese", "Japanese");
    assert.equal(boxes().length, 240);
    await view.press(/^Show 240 More/);
    assert.equal(boxes().length, 480);
  });

  it("puts a combining mark on a circle, so that it is seen", async () => {
    const view = await openLanguage(fontOf(capital("A")), "Hindi", "Hindi");
    const marks = Array.from(boxes()).filter((own) => /\p{M}/u.test(own.textContent));
    assert.ok(marks.length > 0 && marks.every((own) => own.textContent.startsWith("\u25cc")), view.text().slice(0, 80));
  });
});

describe("the ligatures panel", () => {
  const rowOf = (text) => shown.rows().find((row) => row.title.startsWith(text));

  it("leaves parts, letters kept out of the font and empty ligature inputs out of the list", async () => {
    const hidden = ["_part.arch", "_part.arch.Width", "_stem_left", "f__b", "f_", "f_.ss01", ".notdef"];
    const font = fontOf(
      ...hidden.map((name) => letter(name, null, [])),
      letter("A.ss02", null, [], { export: false }),
      letter("f_i", 0xfb01, [], { export: false }),
      letter("fl", 0xfb02, [], { export: false }),
      letter("f_b", null, []),
      letter("A.ss01", null, [])
    );
    const view = await open("Alternates", font);
    for (const name of [...hidden, "A.ss02", "f_i", "fl"]) assert.ok(!rowOf(name + " "), name);
    assert.ok(rowOf("f_b (liga)"));
    assert.ok(rowOf("A.ss01 (ss01)"));
    await view.press("Copy FEA");
    assert.match(clipboard.text, /sub f b by f_b;/);
    assert.doesNotMatch(clipboard.text, /_part|_stem|f__b|A\.ss02|by (f_i|fl);/);
    await view.press("Enable Standard");
    assert.ok(!engine.hasFeatureRule(view.font(), "liga", "sub f i by f_i;"));
    assert.ok(!engine.hasFeatureRule(view.font(), "liga", "sub f l by fl;"));
    assert.ok(engine.hasFeatureRule(view.font(), "liga", "sub f f by f_f;"));
  });

  it("leaves out rules whose input is kept out of the font, even when the target has another name", async () => {
    const view = await open("Alternates", fontOf(
      letter("i", 0x69, [], { export: false }),
      letter("fi", 0xfb01, []),
      letter("i.ss01", null, []),
      letter("i_b", null, [])
    ));
    for (const name of ["fi", "i.ss01", "i_b", "i_j"]) assert.ok(!rowOf(name + " "), name);
    await view.press("Copy FEA");
    assert.doesNotMatch(clipboard.text, /sub [^;]*\bi\b/);
    await view.press("Enable Standard");
    assert.ok(!engine.hasFeatureRule(view.font(), "liga", "sub f i by fi;"));
    assert.ok(engine.hasFeatureRule(view.font(), "liga", "sub f l by f_l;"));
  });

  it("refuses a helper or an excluded target in Add Rule and keeps an explicit tag", async () => {
    const view = await open("Alternates", fontOf(capital("A"), letter("A.ss02", null, [], { export: false })));
    await view.press("Add Rule");
    await view.fill("Feature Tag", "ss02", null);
    for (const input of ["_stem_left", "A"]) {
      await view.fill("Input Glyphs", input);
      assert.match(view.state().statusMessage, /cannot be used/);
      assert.deepEqual(opened, []);
    }
    await view.fill("Feature Tag", "salt", null);
    await view.press("Click or press Enter to create artboard & rule");
    assert.equal(opened[0][0], "A.salt");
    assert.ok(engine.hasFeatureRule(view.font(), "salt", "sub A by A.salt;"));
  });

  it("uses the same tag for the suggested name, the artboard and the switch when the tag is cleared", async () => {
    const view = await open("Alternates", fontOf(capital("A"), letter("A.ss01", null, []), letter("f_b", null, [])));
    for (const [input, tag, target] of [["A", "ss01", "A.ss01"], ["f b", "liga", "f_b"]]) {
      await view.press("Add Rule");
      await view.fill("Feature Tag", "", null);
      await view.fill("Input Glyphs", input, null);
      assert.equal(view.field("Feature Tag").getAttribute("placeholder"), tag);
      assert.equal(view.button("Click or press Enter to create artboard & rule").textContent, target);
      await view.key("Enter");
      assert.equal(opened.at(-1)[0], target);
      assert.ok(engine.hasFeatureRule(view.font(), tag, `sub ${input} by ${target};`));
      assert.equal(view.button(`Toggle ${tag} rule for ${target}`).getAttribute("aria-checked"), "true");
    }
  });

  it("finds every ligature by its letters", async () => {
    const view = await open("Alternates", turkish);
    await view.press("Filter");
    for (const [typed, name] of [["fi", "f_i"], ["fl", "f_l"], ["ff", "f_f"], ["ffi", "f_f_i"], ["ffl", "f_f_l"], ["st", "s_t"], ["Th", "T_h"]]) {
      await view.typeIn(view.field("Search ligature or tag..."), typed);
      assert.ok(rowOf(name), `${typed} finds ${name}`);
    }
  });

  it("shows the drawing of the font first, and says when there is none", async () => {
    const drawn = fontOf(small("f"), small("i"), letter("f_i", 0xfb01, [box(50, 0, 700, 700)], { advanceWidth: 760 }));
    await open("Alternates", drawn);
    assert.equal(rowOf("f_i").querySelectorAll("path").length, 1);
    assert.match(rowOf("f_i").title, /opens its artboard/);
    assert.equal(rowOf("f_l").querySelectorAll("path").length, 0);
    assert.match(rowOf("f_l").title, /no drawing yet/);
  });

  it("takes a ligature that the font has under another name, and makes no second one", async () => {
    const own = letter("fi", 0xfb01, [box(50, 0, 700, 700)]);
    const view = await open("Alternates", fontOf(small("f"), small("i"), own));
    assert.equal(rowOf("f_i"), undefined);
    await view.pressOn(rowOf("fi"));
    assert.deepEqual(opened, [["fi", "ﬁ", 0xfb01]]);
    // The rule for it is there already, and the switch knows
    assert.equal(view.button("Toggle liga rule for fi").getAttribute("aria-checked"), "true");
  });

  it("gives no code to what Unicode has none for", async () => {
    const view = await open("Alternates", turkish);
    await view.pressOn(rowOf("T_h"));
    await view.press("Add Rule");
    await view.typeIn(view.field("Input Glyphs"), "f b");
    await view.key("Enter");
    assert.deepEqual(opened[0], ["T_h", "Th", null]);
    assert.deepEqual(opened[1].slice(0, 3), ["f_b", "fb", null]);
    assert.equal(opened[1][3], view.font());
    assert.equal(view.font().glyphs.f_b.unicode, null);
    assert.equal(codepointForGlyphName("f_b"), null);
  });
});

describe("the diacritics panel", () => {
  it("builds the letters of Turkish and Á with their marks in place", () => {
    const { project, built, drawn, incomplete } = buildAllComposites(turkish);
    for (const name of ["Aacute", "Ccedilla", "Gbreve", "Idotaccent", "Odieresis", "Scedilla", "Udieresis", "aacute", "ccedilla", "gbreve", "odieresis", "scedilla", "udieresis"]) {
      assert.ok(built.includes(name), name);
      const [letterBox, markBox] = engine.decomposeGlyph(project, name).map((contour) => engine.contoursBounds([contour]));
      if (/cedilla/.test(name)) assert.ok(markBox.yMax <= letterBox.yMin + 1, `${name}: below`);
      else assert.ok(markBox.yMin >= letterBox.yMax, `${name}: above`);
      assert.ok(Math.abs(markBox.xMin + markBox.xMax - letterBox.xMin - letterBox.xMax) <= 2, `${name}: in the middle`);
    }
    assert.deepEqual(drawn, []);
    assert.deepEqual(incomplete.find(({ name }) => name === "Agrave").needs, ["gravecomb"]);
    assert.deepEqual(incomplete.find(({ name }) => name === "Egrave").needs, ["E", "gravecomb"]);
  });

  it("leaves drawings alone and says how many were built, drawn and incomplete", async () => {
    const own = letter("Aacute", 0xc1, [box(10, 0, 20, 900)]);
    const view = await open("Accents", { ...turkish, glyphs: { ...turkish.glyphs, Aacute: own } });
    await view.press("Build All");
    assert.deepEqual(view.font().glyphs.Aacute.contours, own.contours);
    assert.match(view.state().statusMessage, /^Built \d+ letters\. 1 letter had a drawing and was left as it was\. \d+ letters lack a part$/);
    assert.match(dialogs.shown.at(-1), /gravecomb: .*À/s);
    // A second time there is nothing to build, and nothing to undo
    const before = view.font();
    await view.press("Build All");
    assert.match(view.state().statusMessage, /^No letter was built/);
    assert.equal(view.font(), before);
    await view.run({ type: "UNDO" });
    assert.deepEqual([view.font().glyphs.Gbreve, view.font().glyphs.Aacute], [undefined, own]);
  });

  it("moves an accent with the fields, keeps that, and says before Decompose which masters lose the link", async () => {
    const font = withMasters(engine, buildAllComposites(turkish).project);
    const view = await open("Accents", font, { selected: "Gbreve" });
    const names = font.masters.map(({ name }) => name).join(", ").replace(/, ([^,]*)$/, " and $1");
    assert.ok(view.text().includes(`in ${names}, which no longer follow G and`), view.text().slice(-200));
    const markField = view.elements().find((element) => element.localName === "input" && /: across$/.test(element.getAttribute("aria-label") ?? "") && !element.getAttribute("aria-label").startsWith("G"));
    await view.fill(markField.getAttribute("aria-label"), "444");
    assert.equal(engine.masterLayer(view.font(), "Gbreve", view.font().activeMasterId).components[1].xOffset, 444);
    await view.run({ type: "SELECT_GLYPH", name: "A" });
    assert.equal(view.all(".ai-parts").length, 0);
    await view.run({ type: "SELECT_GLYPH", name: "Gbreve" });
    assert.equal(view.field(markField.getAttribute("aria-label")).value, "444");
    await view.press("Decompose");
    const { Gbreve } = view.font().glyphs;
    assert.deepEqual([Gbreve.components, Gbreve.contours.length], [[], 2]);
    assert.match(view.state().statusMessage, /drawn out/);
    assert.equal(drawOutComponents(view.font(), "Gbreve"), view.font());
    await view.run({ type: "UNDO" });
    assert.equal(view.font().glyphs.Gbreve.components.length, 2);
  });
});
