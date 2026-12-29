/** The main panel and a document with hundreds of artboards, in an Illustrator that is slow, busy or somewhere else. */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { bundle } from "../../host-jsx/scripts/build.mjs";
import { illustrator } from "../../host-jsx/test/stand-in.mjs";
import { loadModules } from "./load.mjs";

// It would keep the test from coming to its end
delete globalThis.BroadcastChannel;

const COUNT = 999;
const letterAt = (i) => String.fromCodePoint(0x4e00 + i);
/** Artboards that somebody has made by hand, each with a letter of two strokes. */
function start({ count = COUNT, callMs = 0.16, nameOf = letterAt } = {}) {
  const own = illustrator(bundle(), { callMs });
  const { document } = own;
  document.artboards.length = 0;
  for (let i = 0; i < count; i++) {
    const [x, y] = [-7000 + (i % 40) * 220, 7000 - Math.floor(i / 40) * 220];
    document.artboards.add([x, y, x + 200, y - 200]).name = nameOf(i);
    const compound = own.layer("Layer 1").compoundPathItems.add();
    for (const at of [30, 110]) compound.pathItems.add().setEntirePath([[x + at, y - 20], [x + at + 50, y - 20 - (i % 50)], [x + at + 50, y - 150]]);
  }
  return own;
}

let ai = start({ count: 1 });
/** Runs before Illustrator answers a call, with its name and arguments. What it throws is the answer. */
let before = () => {};
let alerts = [];
let longest = 0;
globalThis.window = Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem() {} },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  __adobe_cep__: {
    evalScript: (script, done) => setImmediate(() => {
      const [, name, json] = /^DuctusHost\.(\w+)\((.*)\)$/s.exec(script) ?? [];
      const opts = JSON.parse(json || "null");
      if (name === "showAlert") {
        alerts.push(opts);
        return done('{"ok":true,"result":{}}');
      }
      const from = ai.clock.now;
      try {
        before(name, opts);
        done(JSON.stringify({ ok: true, result: ai.call(name, opts) }));
      } catch (error) {
        done(error.message === "busy" ? "EvalScript error." : JSON.stringify({ ok: false, error: error.message }));
      }
      longest = Math.max(longest, ai.clock.now - from);
    }),
    addEventListener() {},
    dispatchEvent() {},
  },
});
// The pauses between two parts are for a person
const { setTimeout: later } = globalThis;
globalThis.setTimeout = (run, ms, ...more) => later(run, ms / 20, ...more);

const [{ ArtboardSession }, { createBlankProject }, { pullArtboardsFromIllustrator }] = await loadModules("/src/session/artboard-session.ts", "/src/state/project-store.tsx", "/src/lib/illustrator.ts");

function open() {
  const [messages, shown] = [[], []];
  const session = new ArtboardSession(createBlankProject(), ({ message, project }) => {
    if (message) messages.push(message);
    if (!project) return;
    session.font = project;
    shown.push(Object.values(project.glyphs).filter(({ contours }) => contours.length > 0).length);
  });
  session.liveFont.installLater = () => {};
  session.liveFont.install = async () => ({ ok: false });
  const idle = async () => {
    const end = Date.now() + 20_000;
    do {
      if (Date.now() > end) assert.fail(`It does not come to its end: ${messages.at(-1)}`);
      await new Promise((resolve) => later(resolve, 5));
    } while (session.isBusyNow());
  };
  const drawn = () => Object.values(session.font.glyphs).filter(({ contours }) => contours.length > 0);
  return { session, messages, shown, idle, drawn };
}
const counts = (messages) => messages.flatMap((message) => (/^Reading (\d+) of/.exec(message) ? [Number(/\d+/.exec(message)[0])] : []));

describe("a document with 999 artboards", () => {
  beforeEach(() => {
    before = () => {};
    alerts = [];
    longest = 0;
  });

  it("is read to its end, and shown while it is read, with a character for each letter", async () => {
    ai = start();
    const { session, messages, shown, idle, drawn } = open();
    await session.sync();
    await idle();
    assert.equal(drawn().length, COUNT);
    assert.ok(drawn().every(({ name, unicode, character }) => unicode === name.codePointAt(0) && character === name));
    const steps = counts(messages);
    assert.ok(steps.length > 10 && steps.every((count, i) => i === 0 || count > steps[i - 1]), "every part gets on");
    assert.ok(shown[0] > 0 && shown[0] < 100, "the first letters come at once");
    assert.equal(messages.at(-1), "Synced 999 glyph(s)");
    assert.ok(longest < 1100, `Illustrator stood still for ${longest} ms`);
    assert.deepEqual(alerts, []);
  });

  it("goes on where it was after Illustrator was busy or a part went wrong", async () => {
    for (const reason of ["busy", "an Illustrator error occurred: 1346458189 ('PARM')"]) {
      ai = start({ count: 300 });
      const { session, messages, idle, drawn } = open();
      let parts = 0;
      const read = new Map();
      before = (name, opts) => {
        if (name !== "pullArtboards" || !messages.some((message) => /^Reading/.test(message))) return;
        if (++parts === 3 || parts === 4) throw new Error(reason);
      };
      const { call } = ai;
      ai.call = (name, opts) => {
        const answer = call(name, opts);
        for (const { glyphName, drawing } of answer.artboards ?? []) if (drawing) read.set(glyphName, (read.get(glyphName) ?? 0) + 1);
        return answer;
      };
      await session.sync();
      await idle();
      assert.ok(parts > 4);
      assert.equal(drawn().length, 300, reason);
      assert.deepEqual([...read.values()].filter((times) => times > 1), [], "no letter is read twice");
      assert.equal(messages.at(-1), "Synced 300 glyph(s)");
    }
  });

  it("keeps what was read when it has to give up, and says why. Sync goes on from there", async () => {
    ai = start({ count: 300 });
    const { session, messages, idle, drawn } = open();
    let isBroken = true;
    before = (name) => {
      if (name === "pullArtboards" && isBroken && counts(messages).length > 3) throw new Error("Out of memory");
    };
    await session.sync();
    await idle();
    const kept = drawn().length;
    assert.ok(kept > 30 && kept < 300, `${kept}`);
    assert.equal(messages.at(-1), "Out of memory");
    isBroken = false;
    await session.sync();
    await idle();
    assert.equal(drawn().length, 300);
  });

  it("keeps what is changed in a panel meanwhile", async () => {
    ai = start({ count: 300 });
    const { session, messages, idle, drawn } = open();
    let isChanged = false;
    before = (name) => {
      if (isChanged || name !== "pullArtboards" || counts(messages).length < 4) return;
      isChanged = true;
      session.font = { ...session.font, familyName: "Song", kerning: [{ left: letterAt(0), right: letterAt(1), value: -20 }] };
    };
    await session.sync();
    await idle();
    assert.ok(isChanged);
    assert.deepEqual([drawn().length, session.font.familyName, session.font.kerning.length], [300, "Song", 1]);
  });

  it("stops for another document, and takes nothing from it", async () => {
    ai = start({ count: 300 });
    const { app } = ai;
    const other = { ...ai.document, name: "Poster.ai", artboards: Object.assign([{ name: "Cover", artboardRect: [0, 0, 100, -100] }], { getActiveArtboardIndex: () => 0 }), layers: [] };
    const { session, messages, idle, drawn } = open();
    session.keeper.document = ai.call("readFontData", { isNameOnly: true }).document;
    before = (name) => {
      if (name === "pullArtboards" && counts(messages).length === 4) app.activeDocument = other;
    };
    await session.sync();
    await idle();
    assert.ok(drawn().length > 0 && drawn().length < 300);
    assert.equal(session.font.glyphs.Cover, undefined);
    assert.match(messages.at(-1), /^Read \d+ of 300\. Sync goes on$/);
  });

  it("goes on when the document gets another name meanwhile", async (t) => {
    ai = start({ count: 300 });
    const { session, messages, idle, drawn } = open();
    t.after(session.watch());
    await new Promise((resolve) => later(resolve, 50));
    await idle();
    before = (name) => {
      if (name === "pullArtboards" && counts(messages).length === 4) ai.document.name = "Song.ai";
    };
    await session.sync();
    const end = Date.now() + 15_000;
    while (messages.at(-1) !== "Synced 300 glyph(s)" && Date.now() < end) await new Promise((resolve) => later(resolve, 20));
    assert.equal(drawn().length, 300);
    assert.match(session.keeper.document, /^Song\.ai/);
  });

  it("says so when the artboards have no names of letters", async () => {
    for (const [nameOf, called] of [[(i) => `画板 ${i + 1}`, "画板 1"], [(i) => String(i + 1), "1"]]) {
      alerts = [];
      ai = start({ count: 40, nameOf });
      const { session, idle } = open();
      await session.sync();
      await idle();
      assert.equal(alerts.length, 1, called);
      assert.match(alerts[0].title, /^\d+ Artboards Have No Character$/);
      assert.ok(alerts[0].message.includes(`"${called}"`) || called === "1", alerts[0].message);
      assert.match(alerts[0].message, /永 or uni6C38/);
      assert.equal(alerts[0].isError, false);
      // Nobody has asked
      await session.sync(true);
      await idle();
      assert.equal(alerts.length, 1);
    }
  });

  it("goes to an MCP client whole", async () => {
    ai = start({ count: 300 });
    const { artboards } = await pullArtboardsFromIllustrator({ unitsPerEm: 1000, descender: -200 });
    assert.deepEqual(artboards.map(({ glyphName, drawing }) => [glyphName, drawing.paths.length]), Array.from({ length: 300 }, (_, i) => [letterAt(i), 2]));
  });
});
