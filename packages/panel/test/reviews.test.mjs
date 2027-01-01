/** Problems that lead to their letter, labels, and what the team writes about a letter. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { dialogs, loadViews, localStorage, show } from "./dom.mjs";
import { box, smallFont, withMasters } from "./letters-for-tests.mjs";

const [{ createBlankProject }, engine, { DiagnosticsView }, { NotesView }, { StudioShell }, reviews, letters] = await loadViews(
  "@ductus/font-engine", "/src/views/DiagnosticsView.tsx", "/src/views/NotesView.tsx", "/src/components/StudioShell.tsx", "/src/lib/reviews.ts", "/src/lib/letters.ts"
);
const one = smallFont(createBlankProject());
let shown = null;
afterEach(async () => {
  await shown?.close();
  shown = null;
  delete window.__adobe_cep__;
  localStorage.removeItem("ductus.author.v1");
});

/** Windows of Illustrator, and what the user answers. */
function inIllustrator(answers = []) {
  const asked = [];
  window.__adobe_cep__ = {
    addEventListener() {},
    dispatchEvent() {},
    getSystemPath: () => "",
    evalScript(script, done) {
      const [, name, json] = /DuctusHost\.(\w+)\((.*)\)/s.exec(script) ?? [];
      if (name === "askUser" || name === "showAlert") asked.push([name, JSON.parse(json)]);
      done?.(JSON.stringify({ ok: true, result: { yes: answers.shift() ?? true } }));
    }
  };
  return asked;
}

describe("a problem", () => {
  const twice = { ...one, glyphs: { ...one.glyphs, V: { ...one.glyphs.V, contours: [box(20, 0, 200, 700), box(300, 0, 600, 700)].map(engine.reverseContour) } } };
  const open = async (font) => {
    const went = [];
    shown = await show(DiagnosticsView, font, { props: { onSelectGlyph: (name) => went.push(["select", name]), onOpenGlyph: (...slot) => went.push(["open", ...slot]) } });
    for (let tries = 0; tries < 50 && !row(); tries++) await shown.settle(20);
    assert.ok(row(), "The winding warning should be in the list");
    return went;
  };
  const row = () => shown.rows().find((own) => own.title.includes("W101"));

  it("is one row for all of its places in a letter, in plain words, and changes nothing when it is clicked", async () => {
    const went = await open(twice);
    assert.equal(shown.rows().filter((own) => own.title.includes("W101")).length, 1);
    assert.match(row().textContent, /The path runs the wrong way in 2 places/);
    await shown.pressOn(row());
    assert.deepEqual(went, [["select", "V"]]);
    const text = dialogs.shown.at(-1);
    for (const part of [/^Warning in V\n/, /Where: path 1; path 2\./, /Details: W101\. Contour #0/, /Auto-Fix turns it around/]) assert.match(text, part);
    assert.deepEqual(shown.font().glyphs.V.contours, twice.glyphs.V.contours);
    assert.equal(shown.state().past.newest, null);
  });

  it("offers an artboard for a letter that has none, and opens it only after a yes", async () => {
    const went = await open(twice);
    const asked = inIllustrator([false, true]);
    await shown.pressOn(row());
    await shown.settle(5);
    assert.deepEqual(went, [["select", "V"]]);
    assert.equal(asked[0][0], "askUser");
    assert.match(asked[0][1].message, /V has no artboard in this document\. Open one/);
    assert.doesNotMatch(asked[0][1].message, /1000 artboards/);
    await shown.pressOn(row());
    await shown.settle(5);
    assert.deepEqual(went.at(-1), ["open", "V", "V", 0x56]);
  });

  it("only goes there when the letter has one, and says when the document is full", async () => {
    const drawing = { unitsPerPoint: 1, paths: [] };
    await open({ ...twice, glyphs: { ...twice.glyphs, V: { ...twice.glyphs.V, sourceDrawing: drawing } } });
    let asked = inIllustrator();
    await shown.pressOn(row());
    await shown.settle(5);
    assert.deepEqual(asked.map(([name]) => name), ["showAlert"]);
    await shown.close();
    delete window.__adobe_cep__;
    const many = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`x${i}`, { ...one.glyphs.A, name: `x${i}`, unicode: null, character: `x${i}`, sourceDrawing: drawing }]));
    await open({ ...twice, glyphs: { ...many, ...twice.glyphs } });
    asked = inIllustrator();
    await shown.pressOn(row());
    await shown.settle(5);
    assert.match(asked[0][1].message, /1000 artboards, so a letter that nobody has worked on makes room/);
  });
});

describe("labels", () => {
  it("are three with a mark each, and those of earlier versions are shown and can be cleared", async () => {
    shown = await show(StudioShell, { ...one, glyphs: { ...one.glyphs, A: { ...one.glyphs.A, label: 4 }, V: { ...one.glyphs.V, label: 8 } } });
    const tiles = () => shown.all(".ai-glyph-label").map((own) => [own.getAttribute("aria-label"), own.textContent]);
    assert.deepEqual(tiles(), [["Label: Blue", "B"], ["Label: Approved", "✓"]]);
    await shown.pressOn(shown.all(".ai-glyph-tile").find((own) => own.title.startsWith("A ")));
    // Selected, which is a frame and no label
    assert.ok(shown.all(".ai-glyph-tile")[0].classList.contains("selected"));
    await shown.press("Letters");
    assert.deepEqual(shown.all(".ai-flyout-item").slice(0, 4).map((own) => own.textContent), ["✓Approved", "×Rejected", "!Warning", "Clear Label"]);
    await shown.press("Clear Label");
    assert.deepEqual(tiles(), [["Label: Approved", "✓"]]);
    assert.equal(new Set(letters.LABELS.map(({ mark }) => mark)).size, 3);
  });

  it("leave every letter in the exported font", () => {
    const labelled = letters.labelLetters(one, ["A", "V", "O"], 7);
    const names = (font) => Object.keys(engine.importFont ? font.glyphs : font.glyphs).filter((name) => font.glyphs[name].export !== false);
    assert.deepEqual(names(labelled), names(one));
  });
});

describe("notes", () => {
  const text = "The lower bowl is too heavy";
  const S = { ...one.glyphs.O, name: "S", character: "S", unicode: 0x53 };
  const font = { ...one, glyphs: { ...one.glyphs, S } };
  const open = (own, selected = "S") => show(NotesView, own, { selected, props: { onSelectGlyph: (name) => void shown.run({ type: "SELECT_GLYPH", name }) } });
  const write = async (field, own) => {
    await shown.typeIn(shown.field(field), own);
  };

  it("are written, answered on another computer, settled and opened again", async () => {
    shown = await open(font);
    assert.ok(shown.button("Add Note").disabled);
    await write("What about S?", text);
    assert.ok(shown.button("Add Note").disabled, "nobody writes without a name");
    await write("Your Name", "Ada");
    await shown.press("Add Note");
    assert.match(shown.text(), /1 open, 0 resolved/);
    const [thread] = shown.font().glyphs.S.reviews;
    assert.deepEqual([thread.comments[0].author, thread.comments[0].text], ["Ada", text]);
    assert.ok(Math.abs(Date.parse(thread.comments[0].at) - Date.now()) < 5000);
    const file = new TextEncoder().encode([...engine.projectFileLines(shown.font(), "a test")].join(""));
    await shown.close();

    // Another computer, which has the project file and nothing else
    localStorage.removeItem("ductus.author.v1");
    const reading = engine.readProjectFile(file);
    let step = reading.next();
    while (!step.done) step = reading.next();
    const { project } = step.value;
    shown = await open(project);
    assert.match(shown.text(), new RegExp(`Ada.*${text}`));
    assert.equal(shown.field("Your Name").value, "");
    await write("Your Name", "Kaya");
    await shown.press("Reply");
    await write("Write a reply...", "Thinner by 8 units now");
    await shown.press("Send Reply");
    await shown.press("Resolve");
    const { resolved, comments, id } = shown.font().glyphs.S.reviews[0];
    assert.deepEqual([resolved.author, comments.map(({ author }) => author), id], ["Kaya", ["Ada", "Kaya"], thread.id]);
    assert.match(shown.text(), /0 open, 1 resolved/);
    await shown.pressOn(shown.all(".ai-note")[0]);
    await shown.press("Reopen");
    assert.equal(shown.font().glyphs.S.reviews[0].resolved, undefined);
    await shown.run({ type: "UNDO" });
    assert.equal(shown.font().glyphs.S.reviews[0].resolved.author, "Kaya");
  });

  it("show on the tile and in a list of all letters that have some", async () => {
    const noted = reviews.addNote(reviews.addNote(font, "S", "Ada", text, new Date("2026-12-30T10:00:00Z")), "A", "Kaya", "Apex", new Date("2026-12-31T10:00:00Z"));
    shown = await open(noted);
    assert.deepEqual(shown.rows().map((row) => row.textContent), ["AApex1", `S${text}1`]);
    await shown.pressOn(shown.rows()[0]);
    assert.equal(shown.state().selectedGlyphName, "A");
    await shown.close();
    shown = await show(StudioShell, noted);
    assert.deepEqual(shown.all(".ai-glyph-notes").map((own) => own.getAttribute("aria-label")), ["1 open note", "1 open note"]);
    assert.ok(shown.button("Notes").title.includes("2 Open"));
  });

  it("are deleted after a question, and leave nothing behind", async () => {
    shown = await open(reviews.addNote(font, "S", "Ada", text));
    dialogs.answers.push(false, true);
    await shown.press("Delete");
    assert.equal(shown.font().glyphs.S.reviews.length, 1);
    await shown.press("Delete");
    assert.ok(!("reviews" in shown.font().glyphs.S));
  });

  it("stay in the project when the letter is drawn again, and out of every font and source", async () => {
    const noted = withMasters(engine, reviews.addNote(font, "S", "Ada", text));
    const { compileTTF, compileOTF, readFont } = await import("@ductus/compiler");
    for (const bytes of [compileTTF(noted).bytes, compileOTF(noted).bytes]) {
      assert.ok(!Buffer.from(bytes).includes(text));
      assert.ok(!Buffer.from(bytes).includes(Buffer.from(text, "utf16le").swap16()));
      assert.ok(Object.values(readFont(bytes).project.glyphs).every((glyph) => !glyph.reviews));
    }
    const sources = [engine.serializeGlyphs(noted), [...engine.serializeUfoSources(noted).values()].join("\n")];
    assert.ok(sources.every((source) => source.length > 500 && !source.includes(text)));
    const { project } = engine.mergeArtboards(noted, [{ glyphName: "S", advanceWidthPt: 500, key: "k", drawing: { unitsPerPoint: 1, paths: [] } }]);
    assert.equal(project.glyphs.S.reviews[0].comments[0].text, text);
  });
});
