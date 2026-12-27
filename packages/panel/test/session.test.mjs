/** The main panel and a document: opening a font, what is drawn meanwhile, other masters and what the document keeps. */
import assert from "node:assert/strict";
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
        done(JSON.stringify({ ok: false, error: error.message }));
      }
    }, 0),
    addEventListener() {},
    dispatchEvent() {},
  },
});
const [{ ArtboardSession }, { createBlankProject }, { decodeFontData }] = await loadModules("/src/session/artboard-session.ts", "/src/state/project-store.tsx", "/src/lib/font-data.ts");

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
});
