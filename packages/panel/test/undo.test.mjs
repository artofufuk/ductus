/** Undo, and what Illustrator refuses, in a panel that is not the main one: the artboards and the font of the panel stay the same. */
import assert from "node:assert/strict";
import { after, it } from "node:test";
import { bundle } from "../../host-jsx/scripts/build.mjs";
import { illustrator } from "../../host-jsx/test/stand-in.mjs";
import { loadViews, show } from "./dom.mjs";
import { smallFont } from "./letters-for-tests.mjs";

const [{ createBlankProject }, { isWritingBack, writeChangesBack }, { withSpacing }, { deleteLetters, onArtboard, masterLayer }] = await loadViews("/src/lib/write-back.ts", "/src/lib/spacing.ts", "@ductus/font-engine");
const ai = illustrator(bundle());
let refuses = () => false;
window.__adobe_cep__ = {
  evalScript(script, done) {
    const [, name, json] = /^DuctusHost\.(\w+)\((.*)\)$/s.exec(script) ?? [];
    if (!name) return done("");
    setTimeout(() => {
      try {
        if (refuses(name)) throw new Error("Cannot do that");
        done(JSON.stringify({ ok: true, result: ai.call(name, JSON.parse(json || "null")) }));
      } catch (error) {
        done(JSON.stringify({ ok: false, error: error.message }));
      }
    });
  },
  addEventListener() {},
  dispatchEvent() {},
};
after(() => delete window.__adobe_cep__);

const boards = () => ai.document.artboards.map(({ name }) => name).sort();

it("keeps what was drawn for a letter that an undo takes away, and goes back to what the artboards show", async () => {
  const whole = smallFont(createBlankProject());
  const { A, V, space } = whole.glyphs;
  const room = { above: 700, below: 0, left: 0, right: 600, top: 700, bottom: 0 };
  const draw = (font, names) => ai.call("drawGlyphs", { glyphs: names.map((name) => ({ glyphName: name, advanceWidth: font.glyphs[name].advanceWidth, contours: masterLayer(font, name, font.activeMasterId).contours, room })), metrics: font.metrics, layerName: "Master_Regular" });
  const first = { ...whole, kerning: [], glyphs: { space, A: onArtboard(A) } };
  const view = await show(() => null, first);
  const quiet = async () => {
    for (let i = 0; i < 900 && (i < 3 || isWritingBack()); i++) await view.settle(10);
  };
  const edit = async (font) => {
    writeChangesBack(view.font(), font);
    await view.run({ type: "COMMIT_PROJECT", project: font });
  };
  await view.run({ type: "LOAD_PROJECT", project: first });
  draw(first, ["A"]);

  // An edit adds V, and somebody draws it on an artboard after that
  await edit({ ...first, glyphs: { ...first.glyphs, V: { ...V, contours: [] } } });
  await quiet();
  draw(whole, ["V"]);
  await view.run({ type: "REPLACE_PROJECT_TRANSIENT", project: { ...view.font(), glyphs: { ...view.font().glyphs, V: onArtboard(V) } } });
  await view.run({ type: "UNDO" });
  await quiet();
  assert.equal(view.font().glyphs.V, undefined);
  assert.deepEqual(boards(), ["A", "V"]);
  await view.run({ type: "REDO" });
  await quiet();

  // Undo and redo of a deletion take the artboard with them
  await edit(deleteLetters(view.font(), ["V"]));
  await quiet();
  assert.deepEqual(boards(), ["A"]);
  await view.run({ type: "UNDO" });
  await quiet();
  assert.deepEqual(boards(), ["A", "V"]);
  await view.run({ type: "REDO" });
  await quiet();
  assert.deepEqual(boards(), ["A"]);

  // Refused for good: the letter is back, and a locked one has its earlier outline again
  refuses = (name) => name === "deleteGlyphArtboards";
  await edit(deleteLetters(view.font(), ["A"]));
  await quiet();
  refuses = () => false;
  assert.ok(view.font().glyphs.A);
  assert.deepEqual(boards(), ["A"]);
  assert.match(view.state().statusMessage, /Cannot do that/);
  const { advanceWidth } = view.font().glyphs.A;
  for (const item of ai.layer("Master_Regular").list) item.locked = true;
  await edit(withSpacing(view.font(), "A", { width: advanceWidth + 40, deltaLsb: 40 }));
  await quiet();
  assert.equal(view.font().glyphs.A.advanceWidth, advanceWidth);
  assert.equal(view.state().statusMessage, "A is locked and stays as it was");
  await view.close();
});
