/** Fonts with more letters than Illustrator has artboards for, and letters that are made of others. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { bundle } from "../../host-jsx/scripts/build.mjs";
import { illustrator } from "../../host-jsx/test/stand-in.mjs";
import { loadModules } from "./load.mjs";

delete globalThis.BroadcastChannel;
const start = () => {
  const started = illustrator(bundle());
  started.document.XMPString = "<xmpMM:DocumentID>one</xmpMM:DocumentID>";
  return started;
};
let ai = start();
let asked = [];
globalThis.window = Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem() {} },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  __adobe_cep__: {
    evalScript: (script, done) => setTimeout(() => {
      const [, name, json] = /^DuctusHost\.(\w+)\((.*)\)$/s.exec(script) ?? [];
      if (!name) return done("");
      asked.push(name);
      try {
        // Without a history: a thousand artboards are slow to compare
        done(ai.answer(name, JSON.parse(json || "null")));
      } catch (error) {
        done(JSON.stringify({ ok: false, error: error.message }));
      }
    }, 0),
    addEventListener() {},
    dispatchEvent() {},
  },
});
const [{ ArtboardSession }, { createBlankProject }, { nextLetters, lettersToBeginWith, drawableLetters, hasMoreLetters }, { behindByLetter, nextBehind }, { chartOf }] = await loadModules(
  "/src/session/artboard-session.ts",
  "/src/state/project-store.tsx",
  "/src/lib/letters.ts",
  "/src/lib/behind.ts",
  "/src/lib/chart.ts"
);

const point = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
const box = (x0, y0, x1, y1) => ({ closed: true, nodes: [point(x0, y0), point(x1, y0), point(x1, y1), point(x0, y1)] });
const glyph = (name, unicode, right, more = {}) => ({ name, unicode, ...(unicode && { character: String.fromCodePoint(unicode) }), status: "draft", advanceWidth: right + 50, contours: [box(50, 0, right, 700)], anchors: [], components: [], ...more });
const fontOf = (letters) => {
  const blank = createBlankProject();
  return { ...blank, familyName: "Large", masters: [{ ...blank.masters[0], location: {} }], axes: [], glyphs: { ...blank.glyphs, ...Object.fromEntries(letters.map((own) => [own.name, own])) } };
};
/** Turkish and Latin letters, some made of others, some without a character, and Han. */
function mixed(count) {
  const letters = [glyph("A", 0x41, 600), glyph("acute", 0xb4, 200), glyph("Aacute", 0xc1, 600, { contours: [], components: [{ baseGlyph: "A", xOffset: 0, yOffset: 0 }, { baseGlyph: "acute", xOffset: 200, yOffset: 100 }] }), glyph("Gbreve", 0x11e, 620), glyph("dotlessi", 0x131, 240), glyph("A.sc", null, 480), glyph("f_f_j", null, 900)];
  for (let i = 0; letters.length < count; i++) letters.push(glyph(`uni${(0x4e00 + i).toString(16).toUpperCase()}`, 0x4e00 + i, 700 + (i % 9) * 30));
  return fontOf(letters);
}
const slotOf = (font, name) => ({ name, unicode: font.glyphs[name].unicode, char: font.glyphs[name].character ?? name, drawn: true });
const names = () => ai.document.artboards.map(({ name }) => name).filter((name) => !/^Artboard/.test(name));

function open() {
  const said = [];
  const session = new ArtboardSession(createBlankProject(), (action) => {
    if (action.message !== undefined) said.push(action.message);
    if (action.project) session.font = action.project;
  });
  session.liveFont.installLater = () => {};
  const idle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const end = Date.now() + 60_000; session.isBusyNow(); ) {
      assert.ok(Date.now() < end, "It took too long");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  return { session, said, idle };
}
/** Every letter as it is but for its artboard, in one order. */
const withoutBoards = ({ glyphs }) => Object.keys(glyphs).sort().map((name) => {
  const { sourceDrawing: _drawing, status: _status, ...own } = glyphs[name];
  // A point that is not smooth is read with a word about it
  return JSON.stringify(own, (key, value) => (key === "smooth" && !value ? undefined : value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));
});

describe("letters that are made of others", () => {
  afterEach(() => { ai = start(); asked = []; });

  it("get an artboard as high and wide as their parts, and stay made of them", async () => {
    const { session, idle } = open();
    const { drawn, left } = await session.draw(mixed(12));
    assert.deepEqual([drawn, left], [12, undefined]);
    assert.ok(names().includes("Aacute"));
    await idle();
    assert.equal(session.font.glyphs.Aacute.components.length, 2);
    assert.equal(session.font.glyphs.Aacute.contours.length, 0);
    assert.equal(session.font.glyphs.Aacute.advanceWidth, 650);
  });

  it("show their parts, and only what has changed is drawn again", async () => {
    const { session } = open();
    await session.draw(mixed(12));
    const wanted = behindByLetter(session.font, "");
    assert.deepEqual([...wanted.keys()], ["Aacute"]);
    assert.deepEqual(nextBehind(new Map(), wanted), { names: ["Aacute"], gone: [] });
    assert.equal(nextBehind(wanted, behindByLetter(session.font, "")), null);
    assert.deepEqual(nextBehind(new Map([...wanted, ["B", []]]), wanted), { names: [], gone: ["B"] });
    const moved = { ...session.font, glyphs: { ...session.font.glyphs, acute: { ...session.font.glyphs.acute, contours: [box(60, 0, 180, 720)] } } };
    assert.deepEqual(nextBehind(wanted, behindByLetter(moved, "")), { names: ["Aacute"], gone: [] });
  });
});

describe("a font with more letters than artboards", () => {
  afterEach(() => { ai = start(); asked = []; });

  it("begins with the common ones, and the next ones follow without a gap", () => {
    const font = mixed(2300);
    const first = lettersToBeginWith(drawableLetters(font));
    assert.equal(first.length, 1000);
    assert.deepEqual(first.slice(0, 5), ["A", "acute", "Aacute", "Gbreve", "dotlessi"]);
    const on = (list) => ({ ...font, glyphs: Object.fromEntries(Object.entries(font.glyphs).map(([name, own]) => [name, list.includes(name) ? { ...own, sourceDrawing: { paths: [] } } : own])) });
    const second = nextLetters(on(first));
    const third = nextLetters(on(second));
    assert.deepEqual([second.length, third.length, new Set([...first, ...second, ...third]).size], [1000, 300, 2300]);
    assert.deepEqual(nextLetters(on(third)), first);
    assert.equal(hasMoreLetters(on(first)), true);
    assert.equal(hasMoreLetters(on([...first, ...second, ...third])), false);
  });

  it("gives the 1,001st letter an artboard, for which one makes room that nobody has worked on", async () => {
    const { session, idle } = open();
    const font = mixed(1003);
    const first = lettersToBeginWith(drawableLetters(font));
    await session.draw(font, first);
    await idle();
    assert.equal(names().length, 1000);
    const missing = drawableLetters(font).map(({ name }) => name).filter((name) => !first.includes(name));
    assert.equal(missing.length, 3);
    const before = withoutBoards(session.font);
    session.use("uni4E05");
    const { action, putAway } = await session.openArtboard(slotOf(session.font, missing[0]), session.font);
    assert.equal(action, "created");
    assert.equal(putAway.length, 1);
    assert.ok(names().includes(missing[0]) && !names().includes(putAway[0]));
    assert.equal(names().length, 1000);
    assert.ok(names().includes("uni4E05"));
    await idle();
    // Every letter is what it was, with and without an artboard
    assert.deepEqual(withoutBoards(session.font), before);
    assert.equal(session.font.glyphs[putAway[0]].sourceDrawing, undefined);
    // It can come back, and another one goes
    const back = await session.openArtboard(slotOf(session.font, putAway[0]), session.font);
    assert.equal(back.action, "created");
    assert.notDeepEqual(back.putAway, [missing[0]]);
    await idle();
    assert.deepEqual(withoutBoards(session.font), before);
  });

  it("shows the next letters in the place of the first ones, and loses none", async () => {
    const { session, idle, said } = open();
    const font = mixed(1400);
    await session.draw(font, lettersToBeginWith(drawableLetters(font)));
    await idle();
    const before = withoutBoards(session.font);
    await session.changeLetters(nextLetters(session.font));
    await idle();
    assert.equal(names().length, 400);
    assert.ok(!names().includes("A") && names().includes("f_f_j"));
    assert.deepEqual(withoutBoards(session.font), before);
    assert.match(said.filter(Boolean).at(-1), /400 of 1400 glyphs are on artboards/);
  });

  it("can be stopped while it is drawn, and opened again after that", async () => {
    const { session, idle } = open();
    const font = mixed(60);
    session.beginStoppable();
    const drawing = session.draw(font);
    while (!asked.filter((name) => name === "drawGlyphs").at(1)) await new Promise((resolve) => setTimeout(resolve, 1));
    session.stop();
    const { isStopped, drawn } = await drawing;
    assert.equal(isStopped, true);
    assert.ok(drawn > 0 && drawn < 60, `${drawn}`);
    await idle();
    assert.equal(Object.keys(session.font.glyphs).length, 61);
    assert.equal(names().length, drawn);
    const again = await session.draw(font, undefined, true);
    assert.deepEqual([again.drawn, again.isStopped], [60, undefined]);
  });
});

describe("the places of the usual letters", () => {
  it("are one for each, in rows that end on the canvas", () => {
    const usual = Array.from({ length: 0x500 }, (_, i) => ({ name: `u${i}`, unicode: i + 0x20 }));
    const { seats, rows } = chartOf({ glyphs: {} }, usual);
    const places = Object.values(seats).map(String);
    assert.equal(new Set(places).size, places.length);
    assert.ok(Object.values(seats).every(([row, column]) => row < rows && column < 32));
    assert.deepEqual(chartOf({ glyphs: {} }, [{ name: "A", unicode: 65 }, { name: "D", unicode: 68 }, { name: "f_i", unicode: null }]).seats, { A: [0, 0], D: [0, 3] });
  });
});
