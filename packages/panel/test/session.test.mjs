/** The main panel and a document: opening a font, what is drawn meanwhile, other masters and what the document keeps. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { bundle } from "../../host-jsx/scripts/build.mjs";
import { illustrator } from "../../host-jsx/test/stand-in.mjs";
import { loadModules } from "./load.mjs";

// It would keep the test from coming to its end
delete globalThis.BroadcastChannel;

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""><xmpMM:DocumentID>one</xmpMM:DocumentID></rdf:Description></rdf:RDF></x:xmpmeta>';
const start = () => {
  const started = illustrator(bundle());
  started.document.XMPString = XMP;
  return started;
};
let ai = start();
const asked = [];
/** How long Illustrator takes for an answer. */
let slowness = () => 0;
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
        done(JSON.stringify({ ok: true, result: ai.call(name, JSON.parse(json || "null")) }));
      } catch (error) {
        done(error.message === "busy" ? "EvalScript error." : JSON.stringify({ ok: false, error: error.message }));
      }
    }, slowness(script)),
    addEventListener() {},
    dispatchEvent() {},
  },
});
const [{ ArtboardSession }, { createBlankProject }, { decodeFontData }, { withSpacing }, { transformedBy }, { isWritingBack, onRefusedLetters, onRevertGlyphs, onRollbackDeletes, onUnboardedLetters, withLettersBack, writeChangesBack }, { deleteLetters }] = await loadModules(
  "/src/session/artboard-session.ts",
  "/src/state/project-store.tsx",
  "/src/lib/font-data.ts",
  "/src/lib/spacing.ts",
  "/src/lib/transform-fields.ts",
  "/src/lib/write-back.ts",
  "/src/lib/letters.ts"
);

const point = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
const box = (x0, y0, x1, y1) => ({ closed: true, nodes: [point(x0, y0), point(x1, y0), point(x1, y1), point(x0, y1)] });
const glyph = (name, unicode, right, bold) => ({
  name, unicode, character: String.fromCodePoint(unicode), status: "draft", advanceWidth: right + 50, contours: [box(50, 0, right, 700)], anchors: [], components: [],
  layers: { bold: { advanceWidth: bold + 50, contours: [box(50, 0, bold, 700)], anchors: [], components: [] } },
});
function font() {
  const blank = createBlankProject();
  const [regular] = blank.masters;
  const letters = [glyph("H", 72, 600, 680), glyph("I", 73, 250, 330), glyph("O", 79, 640, 720)];
  return {
    ...blank,
    familyName: "Test",
    axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }],
    masters: [{ ...regular, location: { wght: 400 } }, { ...regular, id: "bold", name: "Bold", illustratorLayerName: undefined, location: { wght: 700 } }],
    kerning: [{ left: "H", right: "O", value: -12 }],
    glyphs: { ...blank.glyphs, ...Object.fromEntries(letters.map((own) => [own.name, own])) },
  };
}
const wait = async (isDone, ms = 3000) => {
  for (const end = Date.now() + ms; !isDone(); ) {
    if (Date.now() > end) assert.fail("It took too long");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};
/** The path on the artboard of a letter. */
const pathOf = (name) => {
  const [left, , end] = ai.document.artboards.find((board) => board.name === name).artboardRect;
  return ai.layer("Master_Regular").list.find(({ geometricBounds: [from, , to] }) => from >= left - 1 && to <= end + 1);
};
/** Somebody pulls the first point of the top of a letter up, by 200 units. */
const pullUp = (name) =>
  ai.edit(() => {
    const letter = pathOf(name);
    const [, top] = letter.geometricBounds;
    const point = letter.list[0].pathPoints.find(({ anchor }) => anchor[1] === top);
    for (const key of ["anchor", "leftDirection", "rightDirection"]) point[key] = [point[key][0], point[key][1] + 36];
  });
const top = ({ contours }) => Math.round(Math.max(...contours.flatMap(({ nodes }) => nodes.map(({ y }) => y))));
const right = ({ contours }) => Math.max(...contours.flatMap(({ nodes }) => nodes.map(({ x }) => x)));

/** A session with a panel that shows what it is told to. */
function open(project = createBlankProject()) {
  const actions = [];
  const session = new ArtboardSession(project, (action) => {
    actions.push(action);
    if (action.project) session.font = action.project;
  });
  // Another test has the compiler
  session.liveFont.installLater = () => {};
  // It looks at the artboards once more in a moment
  const idle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    await wait(() => !session.isBusyNow());
  };
  return { session, actions, idle };
}

describe("the main panel and its document", () => {
  afterEach(() => {
    ai = start();
    asked.length = 0;
  });

  it("waits on Home until the first letter and keeps it in the new document", async (t) => {
    const requests = [];
    window.__adobe_cep__.requestOpenExtension = (id) => requests.push(id);
    t.after(() => { delete window.__adobe_cep__.requestOpenExtension; });
    ai = illustrator(bundle(), { callMs: 1 });
    ai.document.close();
    const { session } = open();
    await session.begin();
    assert.equal(ai.app.documents.length, 0);
    assert.deepEqual(requests, []);
    const slot = { name: "B", char: "B", unicode: 66, drawn: false };
    const first = await session.openArtboard(slot, session.font);
    assert.equal(ai.app.documents.length, 1);
    assert.equal(ai.document.artboards[first.index].name, "B");
    assert.equal(session.documentName(), ai.call("readFontData", { isNameOnly: true }).document);
    // The document opens while Home is still in front. A request made then is lost.
    assert.deepEqual(requests, []);
    await session.follow(ai.call("getDocumentSignature", {}));
    assert.deepEqual(requests, ["com.artofufuk.ductus.panel"]);
    assert.equal((await session.openArtboard(slot, session.font)).action, "focused");
    await open().session.begin();
    assert.equal(ai.app.documents.length, 1);
    assert.equal(requests.length, 1);
  });

  it("keeps the other letters of a font whose document is closed when one of them gets a new one", async () => {
    ai = illustrator(bundle(), { callMs: 1 });
    const { session, idle } = open();
    const look = async () => {
      await session.follow(ai.call("getDocumentSignature", {}));
      await idle();
    };
    await session.draw(font(), undefined, true);
    await look();
    while (ai.app.documents.length > 0) ai.document.close();
    await look();
    await session.openArtboard({ name: "H", char: "H", unicode: 72, drawn: true }, session.font);
    for (let i = 0; i < 2; i++) await look();
    assert.deepEqual(ai.document.artboards.map(({ name }) => name), ["H"]);
    const { glyphs, kerning } = session.font;
    assert.deepEqual(["H", "I", "O"].map((name) => [Boolean(glyphs[name]?.sourceDrawing), glyphs[name]?.contours.length]), [[true, 1], [false, 1], [false, 1]]);
    assert.equal(kerning.length, 1);
    assert.equal(ai.layer("Ductus_Metrics").locked, true);
  });

  it("lets a font be saved and exported while no document is open, and keeps it when another one comes", async (t) => {
    const home = mkdtempSync(join(tmpdir(), "ductus-home-"));
    const require = createRequire(import.meta.url);
    const own = { fs: require("node:fs"), os: { ...require("node:os"), homedir: () => home, platform: () => "darwin" } };
    globalThis.cep_node = { require: (id) => own[id] ?? require(`node:${id}`) };
    t.after(() => {
      delete globalThis.cep_node;
      rmSync(home, { recursive: true });
    });
    ai = illustrator(bundle(), { callMs: 1 });
    ai.document.close();
    const { session } = open();
    await session.begin();
    await session.sync();
    await session.upToDate();
    const edited = { ...session.font, familyName: "Mine", kerning: [{ left: "A", right: "V", value: -50 }] };
    session.font = edited;
    ai.app.documents.addDocument("Print", { title: "Poster" });
    await session.follow(ai.call("getDocumentSignature", {}));
    assert.notEqual(session.font.familyName, "Mine");
    assert.equal(ai.layer("Ductus_Metrics"), undefined);
    const folder = join(home, "Library", "Application Support", "Ductus", "Recovery");
    const [copy] = readdirSync(folder);
    assert.match(copy, /^Mine_without_a_document/);
    const { familyName, kerning } = decodeFontData(readFileSync(join(folder, copy), "utf8"));
    assert.deepEqual([familyName, kerning], ["Mine", edited.kerning]);
    await wait(() => ai.dialogs.shown.some((text) => text.startsWith("Your Last Font Is Kept")));
  });

  it("leaves a visible panel alone after the first artboard", async (t) => {
    const cep = window.__adobe_cep__;
    const requests = [];
    cep.invokeSync = (name) => name === "isWindowVisible" ? "true" : "";
    cep.requestOpenExtension = (id) => requests.push(id);
    t.after(() => {
      delete cep.requestOpenExtension;
      delete cep.invokeSync;
    });
    ai = illustrator(bundle(), { callMs: 1 });
    ai.document.close();
    const { session } = open();
    await session.begin();
    await session.openArtboard({ name: "A", char: "A", unicode: 65, drawn: false }, session.font);
    await session.follow(ai.call("getDocumentSignature", {}));
    assert.deepEqual(requests, []);
  });

  it("draws a font, and trusts what it has drawn", async () => {
    const { session, idle } = open();
    const { drawn, artboards, left } = await session.draw(font());
    assert.deepEqual([drawn, left], [3, undefined]);
    assert.equal(ai.document.artboards.length, artboards);
    assert.deepEqual(["H", "I", "O"].map((name) => Boolean(session.font.glyphs[name].sourceDrawing)), [true, true, true]);
    await idle();
    const before = session.font;
    await session.sync(true);
    assert.equal(session.font, before);
    assert.equal(session.font.kerning[0].value, -12);
  });

  it("takes in what somebody draws, and only that letter", async () => {
    const { session, idle } = open();
    await session.draw(font());
    await idle();
    const { H, O } = session.font.glyphs;
    ai.edit(() => {
      const [left, , right] = ai.document.artboards.find(({ name }) => name === "H").artboardRect;
      const letter = ai.layer("Master_Regular").list.find(({ geometricBounds: [from, , to] }) => from >= left - 1 && to <= right + 1);
      const [from] = letter.geometricBounds;
      letter.change(([x, y]) => [from + (x - from) / 2, y]);
    });
    await session.sync(true);
    assert.equal(Math.round(right(session.font.glyphs.H)), 325);
    assert.equal(right(H), 600);
    assert.equal(session.font.glyphs.O, O);
  });

  it("never puts an older outline in the place of one that was just drawn", async () => {
    const plain = { wh: 0, wv: 0, sx: 100, sy: 100, sl: 0, rot: 0, dx: 0, dy: 0 };
    const edits = {
      spacing: [(font) => withSpacing(font, "I", { width: 340, deltaLsb: 20 }), [900, 340, 270]],
      width: [(font) => withSpacing(font, "I", { width: 420 }), [900, 420, 250]],
      scale: [(font) => transformedBy(font, font, ["I"], false, { ...plain, sx: 200, sy: 50 }), [450, 600, 500]],
      // No matrix says what this does, so that the drawing stays as it is
      points: [(font) => ({ ...font, glyphs: { ...font.glyphs, I: { ...font.glyphs.I, contours: [{ closed: true, nodes: [point(50, 0), point(250, 0), point(150, 700)] }] } } }), [900, 300, 250]],
    };
    for (const [name, [edit, expected]] of Object.entries(edits)) {
      ai = start();
      const { session, idle } = open();
      await session.draw(font());
      await idle();
      pullUp("I");
      const before = session.font;
      session.font = edit(before);
      writeChangesBack(before, session.font);
      await idle();
      await session.sync(true);
      const { I } = session.font.glyphs;
      assert.deepEqual([top(I), I.advanceWidth, Math.round(right(I))], expected, name);
      assert.equal(session.font.glyphs.H.advanceWidth, 650);
      // Once the panel has it, its own edits count again
      const now = session.font;
      session.font = transformedBy(now, now, ["I"], false, { ...plain, wh: 40 });
      writeChangesBack(now, session.font);
      await idle();
      await session.sync(true);
      assert.ok(right(session.font.glyphs.I) > expected[2] + 5, name);
    }
  });

  it("draws what was edited in the panel once a busy Illustrator has time, and says when it cannot be drawn", async () => {
    for (const [reason, isDrawn] of [["busy", true], ["The layer is gone", false]]) {
      ai = start();
      const refused = [];
      onRefusedLetters((why) => refused.push(why));
      const { session, idle } = open();
      await session.draw(font());
      await idle();
      const { call } = ai;
      let isBusy = true;
      ai.call = (name, opts) => {
        if (name === "replaceOutlines" && isBusy) throw new Error(reason);
        return call(name, opts);
      };
      const before = session.font;
      session.font = withSpacing(before, "I", { width: 420 });
      writeChangesBack(before, session.font);
      // Longer than five attempts took
      if (isDrawn) await new Promise((resolve) => setTimeout(resolve, 5000));
      else await wait(() => refused.length > 0, 8000);
      isBusy = false;
      await wait(() => !session.isBusyNow(), 8000);
      await session.sync(true);
      assert.equal(session.font.glyphs.I.advanceWidth, isDrawn ? 420 : 300, reason);
      assert.deepEqual(refused, isDrawn ? [] : ["The layer is gone."]);
    }
  });

  it("keeps moving other letters when one letter is locked and reverts the locked one", async () => {
    ai = start();
    const refused = [];
    onRefusedLetters((why) => refused.push(why));
    const { session, idle } = open();
    onRevertGlyphs((reverted) => {
      const glyphs = { ...session.font.glyphs };
      for (const [name, previous] of Object.entries(reverted)) if (previous) glyphs[name] = previous;
      session.font = { ...session.font, glyphs };
    });
    await session.draw(font());
    await idle();
    const locked = pathOf("H");
    locked.locked = true;
    const plain = { wh: 0, wv: 0, sx: 50, sy: 100, sl: 0, rot: 0, dx: 0, dy: 0 };
    const before = session.font;
    session.font = transformedBy(before, before, ["H", "I", "O"], false, plain);
    writeChangesBack(before, session.font);
    await wait(() => refused.length > 0, 5000);
    await wait(() => !session.isBusyNow(), 5000);
    await session.sync(true);
    assert.equal(Math.round(right(session.font.glyphs.H)), 600);
    assert.ok(right(session.font.glyphs.I) < 200);
    assert.ok(right(session.font.glyphs.O) < 400);
    assert.match(refused[0], /H is locked/);
  });

  it("reads what is drawn right after the letters were put on the artboards", async () => {
    for (const isNew of [false, true]) {
      ai = start();
      const { session, idle } = open();
      const { call } = ai;
      ai.call = (name, opts) => (name === "newDocument" ? { document: "" } : call(name, opts));
      await session.draw(font(), undefined, isNew);
      pullUp("H");
      await idle();
      assert.deepEqual([top(session.font.glyphs.H), top(session.font.glyphs.I)], [900, 700]);
    }
  });

  it("keeps data that it cannot read, unless somebody wants to begin anew", async () => {
    for (const yes of [false, true]) {
      ai = start();
      const { session, idle } = open();
      await session.draw(font());
      await idle();
      const { document } = session.keeper;
      ai.call("writeFontData", { document, data: "z:damaged" });
      const { call } = ai;
      ai.call = (name, opts) => (name === "askUser" ? { yes } : call(name, opts));
      const next = open();
      const stop = next.session.watch();
      await wait(() => next.session.keeper.document === document);
      await next.idle();
      stop();
      next.session.font = { ...next.session.font, familyName: "New" };
      await next.session.save();
      const { data } = ai.call("readFontData", null);
      if (yes) assert.equal(decodeFontData(data).familyName, "New");
      else assert.equal(data, "z:damaged");
    }
  });

  it("reads the data of a large font once, however long that takes", async () => {
    ai = start();
    const { session, idle } = open();
    const long = { ...font(), description: "0123456789".repeat(250_000) };
    await session.draw(long);
    await idle();
    await session.save();
    const { document } = session.keeper;
    const { call } = ai;
    let questions = 0;
    ai.call = (name, opts) => (name === "askUser" ? (questions++, { yes: false }) : call(name, opts));
    // The look at the document comes round while the pieces are on their way
    slowness = (script) => (/readFontData/.test(script) ? 600 : 0);
    asked.length = 0;
    const next = open();
    const stop = next.session.watch();
    await wait(() => next.session.keeper.document === document, 8000);
    stop();
    slowness = () => 0;
    await next.idle();
    assert.equal(questions, 0);
    assert.equal(next.session.font.description, long.description);
    assert.equal(asked.filter((name) => name === "readFontData").length, 4);
  });

  it("leaves a document alone that has no font, until somebody wants to have it read", async (t) => {
    const { artboards, layers } = ai.document;
    Object.assign(artboards[0], { name: "Cover", artboardRect: [0, 0, 400, -600] });
    artboards.add([410, 0, 810, -600]).name = "Back";
    const rectangle = (from, to) => ai.layer("Layer 1").pathItems.add().setEntirePath([[from, 9], [to, 9], [to, -609], [from, -609]]);
    // With bleed, as every poster has it
    rectangle(-9, 409);
    rectangle(420, 800);
    const looks = () => JSON.stringify([artboards.map(({ name, artboardRect }) => [name, artboardRect]), layers.map(({ name, list }) => [name, list.map(({ geometricBounds }) => geometricBounds)]), ai.document.XMPString]);
    const before = looks();
    const { session, idle } = open();
    const stop = session.watch();
    t.after(stop);
    await wait(() => session.keeper.document !== "");
    await idle();
    // Somebody goes on with the poster
    ai.edit(() => ai.layer("Layer 1").list[0].translate(3, 0));
    const after = looks();
    asked.length = 0;
    await wait(() => asked.includes("pullArtboards"), 6000);
    await idle();
    await session.save();
    assert.notEqual(after, before);
    assert.equal(looks(), after);
    assert.deepEqual(Object.keys(session.font.glyphs), ["space"]);
    // The Sync button is for artboards that were made by hand
    await session.sync();
    assert.deepEqual(Object.keys(session.font.glyphs), ["space", "Cover", "Back"]);
    assert.equal(looks(), after);
  });

  it("puts another master on the artboards, and keeps both", async () => {
    const { session, actions, idle } = open();
    await session.draw(font());
    await idle();
    await session.showMaster("bold");
    await idle();
    assert.deepEqual([session.font.activeMasterId, session.font.artboardMasterId], ["bold", "bold"]);
    assert.deepEqual([right(session.font.glyphs.H), right(session.font.glyphs.H.layers.bold)], [600, 680]);
    const { artboards } = ai.call("pullArtboards", { unitsPerEm: 1000, descender: session.font.metrics.descender, layerName: "Master_Bold", otherLayers: ["Master_Regular"] });
    assert.equal(artboards.filter(({ drawing }) => drawing?.paths.length > 0).length, 3);
    await session.deleteMaster("bold");
    await idle();
    assert.deepEqual([session.font.masters.length, session.font.activeMasterId], [1, session.font.masters[0].id]);
    assert.ok(!actions.some(({ message }) => /not be/.test(message ?? "")));
  });

  it("keeps the letters of both masters when an earlier version has saved one layer for them", async () => {
    const { session, idle } = open();
    const own = font();
    await session.draw(own);
    await idle();
    session.font = { ...session.font, masters: session.font.masters.map((master) => ({ ...master, illustratorLayerName: "Master_Regular" })) };
    await session.showMaster("bold");
    await idle();
    await session.showMaster(session.font.masters[0].id);
    await idle();
    assert.deepEqual([right(session.font.glyphs.H), right(session.font.glyphs.H.layers.bold)], [600, 680]);
    await session.deleteMaster("bold");
    await session.sync(false);
    await idle();
    assert.deepEqual(["H", "I", "O"].map((name) => right(session.font.glyphs[name])), [600, 250, 640]);
    assert.equal(ai.layer("Master_Regular").list.length, 3);
  });

  it("saves the font once for each change, and reads it back", async () => {
    const { session, idle } = open();
    await session.draw(font());
    await idle();
    await session.save();
    const writes = () => asked.filter((name) => name === "writeFontData").length;
    const count = writes();
    await session.save();
    assert.equal(writes(), count);
    session.font = { ...session.font, familyName: "Renamed" };
    await session.save();
    assert.equal(writes(), count + 1);
    const { data } = ai.call("readFontData", null);
    assert.deepEqual([decodeFontData(data).familyName, decodeFontData(data).kerning[0].value], ["Renamed", -12]);
  });

  it("saves once more what a busy Illustrator has refused, without another edit", async (t) => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ ...glyph(`g${i}`, 0x4e00 + i, 0, 0), contours: [], layers: {} }));
    const large = { ...font(), glyphs: { ...font().glyphs, ...Object.fromEntries(many.map((own) => [own.name, own])) } };
    for (const [own, write] of [[font(), "writeFontData"], [large, "writeFontParts"]]) {
      ai = start();
      const { session, actions, idle } = open();
      const stop = session.watch();
      t.after(stop);
      await wait(() => session.keeper.document !== "");
      await idle();
      await session.draw(own);
      await idle();
      await session.save();
      const { call } = ai;
      let refused = 0;
      ai.call = (name, opts) => {
        if (name !== write || refused > 0) return call(name, opts);
        refused++;
        throw new Error("Illustrator is busy");
      };
      const kerning = () => decodeFontData(call("readFontData", null).data).kerning[0].value;
      session.font = { ...session.font, kerning: [{ left: "H", right: "O", value: -40 }] };
      await session.save();
      assert.deepEqual([refused, kerning()], [1, -12], write);
      await wait(() => !session.keeper.isOverdue && kerning() === -40, 8000);
      await idle();
      stop();
      const said = actions.flatMap(({ message }) => (/saved/i.test(message ?? "") ? [message] : []));
      assert.deepEqual(said, ["Not saved in the document yet: Illustrator is busy.", "Saved in the document"], write);
    }
  });

  it("restores a deleted letter's artboard on undo and removes it again on redo", async () => {
    ai = start();
    const { session, idle } = open();
    onUnboardedLetters((names) => {
      const glyphs = { ...session.font.glyphs };
      for (const name of names) if (glyphs[name]?.sourceDrawing) {
        const { sourceDrawing: _, ...without } = glyphs[name];
        glyphs[name] = without;
      }
      session.font = { ...session.font, glyphs };
    });
    const base = { ...font(), kerning: [{ left: "H", right: "I", value: -18 }, { left: "H", right: "O", value: -12 }] };
    await session.draw(base);
    await idle();
    const beforeDelete = session.font;
    const afterDelete = deleteLetters(beforeDelete, ["I"]);
    session.font = afterDelete;
    writeChangesBack(beforeDelete, afterDelete);
    await wait(() => !isWritingBack(), 5000);
    await idle();
    assert.deepEqual(ai.document.artboards.map((b) => b.name), ["H", "O"]);

    // Undo brings I back with its outline, kerning, and artboard.
    session.font = beforeDelete;
    writeChangesBack(afterDelete, beforeDelete);
    await wait(() => !isWritingBack(), 5000);
    await idle();
    await session.sync(true);
    assert.ok(session.font.glyphs.I);
    assert.ok(ai.document.artboards.some((b) => b.name === "I"));
    assert.equal(session.font.kerning.find((k) => k.left === "H" && k.right === "I")?.value, -18);

    // Redo deletes the restored artboard again.
    session.font = afterDelete;
    writeChangesBack(beforeDelete, afterDelete);
    await wait(() => !isWritingBack(), 5000);
    await idle();
    assert.deepEqual(ai.document.artboards.map((b) => b.name), ["H", "O"]);

    // At the 1000-artboard limit, drawGlyphs returns the letter in `left`: drop sourceDrawing so it stays.
    const { call } = ai;
    ai.call = (name, opts) => (name === "drawGlyphs" ? { drawn: 0, artboards: 1000, left: opts.glyphs.map((g) => g.glyphName), reason: "full" } : call(name, opts));
    session.font = beforeDelete;
    writeChangesBack(afterDelete, beforeDelete);
    await wait(() => !isWritingBack(), 5000);
    await idle();
    await session.sync(true);
    assert.ok(session.font.glyphs.I);
    assert.equal(session.font.glyphs.I.sourceDrawing, undefined);
  });

  it("retries busy artboard deletions and rolls back on permanent failure", async () => {
    ai = start();
    const { session, idle } = open();
    const refused = [];
    onRefusedLetters((why) => refused.push(why));
    onRollbackDeletes((names, snapshot) => (session.font = withLettersBack(session.font, names, snapshot)));
    const base = { ...font(), kerning: [{ left: "H", right: "I", value: -24 }] };
    await session.draw(base);
    await idle();
    const { call } = ai;
    let busyCount = 0;
    ai.call = (name, opts) => {
      if (name === "deleteGlyphArtboards" && busyCount < 2) {
        busyCount++;
        throw new Error("busy");
      }
      return call(name, opts);
    };
    const beforeDelete = session.font;
    const afterDelete = deleteLetters(beforeDelete, ["I"]);
    session.font = afterDelete;
    writeChangesBack(beforeDelete, afterDelete);
    await wait(() => !isWritingBack(), 8000);
    await idle();
    await session.sync(true);
    assert.equal(busyCount, 2);
    assert.equal(session.font.glyphs.I, undefined);
    assert.deepEqual(ai.document.artboards.map((b) => b.name), ["H", "O"]);

    // Permanent script failure keeps H and its kerning intact in the font.
    ai.call = (name, opts) => {
      if (name === "deleteGlyphArtboards") throw new Error("Cannot delete artboard");
      return call(name, opts);
    };
    const beforeH = session.font;
    const afterH = deleteLetters(beforeH, ["H"]);
    session.font = afterH;
    writeChangesBack(beforeH, afterH);
    await wait(() => refused.length > 0, 8000);
    await wait(() => !isWritingBack(), 8000);
    assert.ok(session.font.glyphs.H);
    assert.match(refused[0], /Cannot delete artboard/);
  });

  it("draws what was edited while a letter was on its way back to its artboard", async () => {
    const { session, idle } = open();
    await session.draw(font());
    await idle();
    const change = (next) => {
      const before = session.font;
      session.font = next;
      writeChangesBack(before, next);
    };
    const whole = session.font;
    change(deleteLetters(whole, ["I"]));
    await idle();
    asked.length = 0;
    slowness = (script) => (/drawGlyphs/.test(script) ? 300 : 0);
    change(whole);
    // The call is out by then, and has not been answered
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.ok(isWritingBack() && !asked.includes("drawGlyphs"));
    change(withSpacing(session.font, "I", { width: 420 }));
    await idle();
    slowness = () => 0;
    await session.sync(true);
    assert.equal(session.font.glyphs.I.advanceWidth, 420);
  });

  it("keeps drawings, later kerning and waiting edits when artboards cannot be deleted", async () => {
    const { session, idle } = open();
    const refused = [];
    onRefusedLetters((why) => refused.push(why));
    onRollbackDeletes((names, snapshot) => (session.font = withLettersBack(session.font, names, snapshot)));
    await session.draw({ ...font(), kerning: [{ left: "H", right: "I", value: -24 }] });
    await idle();
    // I goes, and O has lost its drawing by the time that its artboard refuses
    ai.document.artboards.find(({ name }) => name === "O").remove = () => {
      throw new Error("Cannot delete artboard");
    };
    const before = session.font;
    session.font = deleteLetters(before, ["I", "O"]);
    writeChangesBack(before, session.font);
    const deleted = session.font;
    session.font = { ...withSpacing(deleted, "H", { width: 800 }), kerning: [{ left: "H", right: "H", value: -5 }] };
    writeChangesBack(deleted, session.font);
    await wait(() => refused.length > 0, 8000);
    await idle();
    await session.sync(true);
    const { H, I, O } = session.font.glyphs;
    assert.deepEqual([H.advanceWidth, Math.round(right(I)), Math.round(right(O))], [800, 250, 640]);
    assert.deepEqual(session.font.kerning.map(({ left, right, value }) => [left, right, value]), [["H", "H", -5], ["H", "I", -24]]);
    assert.deepEqual(ai.document.artboards.map(({ name }) => name).sort(), ["H", "I", "O"]);
  });

  it("gives a locked letter another width, for which its paths stay as they are", async () => {
    const { session, idle } = open();
    const refused = [];
    onRefusedLetters((why) => refused.push(why));
    await session.draw(font());
    await idle();
    pathOf("H").locked = true;
    const before = session.font;
    session.font = withSpacing(before, "H", { width: 800 });
    writeChangesBack(before, session.font);
    await idle();
    await session.sync(true);
    assert.deepEqual([session.font.glyphs.H.advanceWidth, refused], [800, []]);
  });

  it("says which letters of another master are locked, and shows them as they are drawn", async () => {
    const { session, actions, idle } = open();
    await session.draw(font());
    await idle();
    await session.showMaster("bold");
    await idle();
    await session.showMaster("regular");
    await idle();
    const { glyphs } = session.font;
    const { H } = glyphs;
    session.font = { ...session.font, glyphs: { ...glyphs, H: { ...H, layers: { bold: { ...H.layers.bold, contours: [box(50, 0, 400, 700)] } } } } };
    for (const item of ai.document.layers.find(({ name }) => /bold/i.test(name)).list) item.locked = true;
    actions.length = 0;
    await session.showMaster("bold");
    await idle();
    assert.ok(actions.some(({ message }) => /H is locked and stays as it was/.test(message ?? "")));
    assert.equal(Math.round(right(session.font.glyphs.H.layers.bold)), 680);
  });
});
