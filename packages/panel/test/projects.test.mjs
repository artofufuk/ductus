/** Projects on the disk: saved with what was drawn last, opened again, kept through errors, and brought back after a crash. */
import assert from "node:assert/strict";
import * as realFiles from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { bundle } from "../../host-jsx/scripts/build.mjs";
import { illustrator } from "../../host-jsx/test/stand-in.mjs";
import { loadModules } from "./load.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

delete globalThis.BroadcastChannel;
const require = createRequire(import.meta.url);
const real = require("node:fs");
const home = realFiles.mkdtempSync(join(tmpdir(), "ductus projeleri şı "));
after(() => realFiles.rmSync(home, { recursive: true, force: true }));

/** Errors that the disk gives, by the name of the function. */
let broken = {};
const fs = { ...real };
for (const name of ["writeSync", "fsyncSync", "renameSync", "openSync", "copyFileSync"]) fs[name] = (...args) => (broken[name]?.(...args), real[name](...args));
const failing = (code) => () => {
  throw Object.assign(new Error(`${code}: it did not work`), { code });
};

let ai = illustrator(bundle());
const stored = new Map();
/** What the dialogs of the system answer with. */
let picked = "";
const asked = [];
globalThis.window = Object.assign(globalThis, {
  localStorage: { getItem: (name) => stored.get(name) ?? null, setItem: (name, value) => stored.set(name, String(value)), removeItem: (name) => stored.delete(name) },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  cep_node: { require: (id) => ({ fs, os: { homedir: () => home, platform: () => "darwin" } })[id] ?? require(`node:${id}`) },
  cep: {
    fs: {
      showOpenDialogEx: (_many, _folder, title, start) => (asked.push([title, start]), { err: 0, data: picked }),
      showSaveDialogEx: (title, start, _types, name) => (asked.push([title, start, name]), { err: 0, data: picked }),
    },
  },
  __adobe_cep__: {
    evalScript: (script, done) => setTimeout(() => {
      const [, name, json] = /^DuctusHost\.(\w+)\((.*)\)$/s.exec(script) ?? [];
      if (!name) return done("");
      try {
        done(JSON.stringify({ ok: true, result: ai.call(name, JSON.parse(json || "null")) }));
      } catch (error) {
        done(JSON.stringify({ ok: false, error: error.message }));
      }
    }),
    addEventListener() {},
    dispatchEvent() {},
  },
});
const [{ ArtboardSession }, { ProjectFiles }, { createBlankProject }, { keepBackup }, { encodeProject }, engine, { versionsFolder }] = await loadModules(
  "/src/session/artboard-session.ts", "/src/session/project-files.ts", "/src/state/project-store.tsx", "/src/lib/backup.ts", "/src/lib/font-data.ts", "@ductus/font-engine", "/src/lib/saved-project.ts"
);

const reviewed = (font) => ({
  ...font,
  familyName: "Kesit Şık",
  glyphs: { ...font.glyphs, A: { ...font.glyphs.A, label: 8, reviews: [{ id: "r1", comments: [{ author: "Ada", at: "2026-12-30T10:00:00.000Z", text: "Sol ayak kalın" }] }] } },
});
const font = () => reviewed(withMasters(engine, smallFont(createBlankProject())));

function start(project = font()) {
  const said = [];
  const session = new ArtboardSession(project, (action) => {
    if (action.project) session.font = action.project;
    if (action.message) said.push(action.message);
  });
  session.liveFont.installLater = () => {};
  return { session, files: new ProjectFiles(session), said };
}
const until = async (isDone, ms = 4000) => {
  for (const end = Date.now() + ms; !isDone(); await new Promise((resolve) => setTimeout(resolve, 5))) if (Date.now() > end) assert.fail("It took too long");
};
const idle = async (session) => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  await until(() => !session.isBusyNow());
};
/** What is in a project apart from where its letters stand. */
const content = (project) => {
  const { artboardMasterId: _a, activeMasterId: _b, ...own } = JSON.parse(JSON.stringify(project));
  for (const glyph of Object.values(own.glyphs)) {
    delete glyph.sourceDrawing;
    delete glyph.status;
  }
  for (const master of own.masters) delete master.illustratorLayerName;
  return own;
};
const folder = join(home, "çok uzun klasör ".repeat(3).trim(), "Fontlar & Şablonlar");
const target = join(folder, "Kesit Şık.ductus");
const read = (file) => engine.drained(engine.readProjectFile(real.readFileSync(file))).project;
/** Files in the folder of the project, hidden ones too. */
const there = () => real.readdirSync(folder).sort();
/** Somebody moves the top of the first path of a letter up, on the artboard. */
const pullUp = (name) => ai.edit(() => {
  const [left, , right] = ai.document.artboards.find((board) => board.name === name).artboardRect;
  const letter = ai.document.layers.flatMap(({ list, name: layer }) => (layer.startsWith("Master_") ? list : [])).find(({ geometricBounds: [from, , to] }) => from >= left - 1 && to <= right + 1);
  const [, top] = letter.geometricBounds;
  for (const point of letter.list[0].pathPoints) if (point.anchor[1] === top) for (const key of ["anchor", "leftDirection", "rightDirection"]) point[key] = [point[key][0], point[key][1] + 18];
});
const topOf = (glyph) => Math.max(...glyph.contours.flatMap(({ nodes }) => nodes.map(({ y }) => y)));

describe("a project", () => {
  let session, files, said;
  beforeEach(async () => {
    ai = illustrator(bundle());
    real.mkdirSync(folder, { recursive: true });
    ({ session, files, said } = start());
    await session.draw(session.font, undefined, true);
    await idle(session);
    picked = target;
  });
  afterEach(() => {
    broken = {};
    stored.clear();
    asked.length = 0;
    real.rmSync(folder, { recursive: true, force: true });
    real.rmSync(join(home, "Library"), { recursive: true, force: true });
  });

  it("is saved, closed and opened again as it was, also in a path with other letters", async () => {
    assert.ok(await files.save());
    assert.deepEqual(asked[0].slice(0, 1).concat(asked[0].slice(2)), ["Save Project", "Kesit Şık.ductus"]);
    assert.deepEqual(there(), ["Kesit Şık.ductus"]);
    const before = content(session.font);
    ai.document.close();

    const other = start(createBlankProject());
    await other.files.open();
    await idle(other.session);
    assert.deepEqual(content(other.session.font), before);
    assert.equal(ai.document.artboards.filter(({ name }) => name === "A").length, 1);
    assert.equal(other.session.font.glyphs.A.reviews[0].comments[0].text, "Sol ayak kalın");
    // It goes on with the same file, without a question
    asked.length = 0;
    assert.ok(await other.files.save());
    assert.deepEqual(asked, []);
    assert.deepEqual(content(read(target)), before);
  });

  it("exports the same font before and after it was saved and opened", async () => {
    const { compileOTF, compileVariableTTF } = await import("@ductus/compiler");
    // Only the time of the export and the checksum of the file may be others
    const bytesOf = ({ bytes }) => {
      const copy = Buffer.from(bytes);
      const head = [...Array(copy.readUInt16BE(4)).keys()].map((i) => 12 + 16 * i).find((at) => copy.toString("latin1", at, at + 4) === "head");
      copy.fill(0, head + 4, head + 8);
      const at = copy.readUInt32BE(head + 8);
      copy.fill(0, at + 8, at + 12);
      copy.fill(0, at + 20, at + 36);
      return copy.toString("base64");
    };
    const options = (own) => ({ features: engine.generateFeatures(own), includeKerning: true, includeMarks: true });
    await files.save();
    const back = read(target);
    const plain = JSON.parse(JSON.stringify(session.font));
    assert.equal(bytesOf(compileOTF(back, options(back))), bytesOf(compileOTF(plain, options(plain))));
    assert.equal(bytesOf(compileVariableTTF(back, options(back))), bytesOf(compileVariableTTF(plain, options(plain))));
  });

  it("has the last stroke that was drawn, although nobody has read it yet", async () => {
    const before = topOf(session.font.glyphs.V);
    pullUp("V");
    await files.save();
    assert.equal(topOf(read(target).glyphs.V), before + 100);
  });

  it("has the letters of the master in front in that master", async () => {
    const bold = session.font.masters[1].id;
    await session.showMaster(bold);
    await idle(session);
    const regular = topOf(session.font.glyphs.V);
    pullUp("V");
    await files.save();
    const saved = read(target);
    assert.equal(topOf(saved.glyphs.V), regular);
    assert.equal(topOf(saved.glyphs.V.layers[bold]), topOf(session.font.glyphs.V.layers[bold]));
    assert.equal(topOf(saved.glyphs.V.layers[bold]), topOf(font().glyphs.V.layers[bold]) + 100);
    assert.equal(saved.artboardMasterId, undefined);
  });

  it("keeps the last file through every error of the disk, and leaves nothing beside it", async () => {
    await files.save();
    const first = real.readFileSync(target);
    pullUp("V");
    for (const [name, code, reason] of [["openSync", "EACCES", /permission/], ["writeSync", "ENOSPC", /disk is full/], ["fsyncSync", "EIO", /EIO/], ["renameSync", "EBUSY", /locked or open/]]) {
      broken = { [name]: failing(code) };
      ai.dialogs.shown.length = 0;
      assert.equal(await files.save(), false, name);
      assert.match(ai.dialogs.shown[0], reason);
      assert.match(ai.dialogs.shown[0], /last saved file is as it was/);
      assert.deepEqual(real.readFileSync(target), first, name);
      assert.deepEqual(there(), ["Kesit Şık.ductus"], name);
    }
    broken = {};
    assert.ok(await files.save());
    assert.notDeepEqual(real.readFileSync(target), first);
  });

  it("notices a disk that keeps something else than what was written", async () => {
    await files.save();
    const first = real.readFileSync(target);
    // Everything arrives but the end
    let count = 0;
    fs.writeSync = (out, line) => (String(line).startsWith("end ") ? count++ : real.writeSync(out, line));
    assert.equal(await files.save(), false);
    fs.writeSync = (...args) => (broken.writeSync?.(...args), real.writeSync(...args));
    assert.equal(count, 1);
    assert.deepEqual(real.readFileSync(target), first);
  });

  it("is not replaced by a file that cannot be opened", async () => {
    await files.save();
    const { font: open } = session;
    const document = ai.document;
    const bytes = real.readFileSync(target);
    const [half, later, none] = ["half", "later", "none"].map((name) => join(folder, `${name}.ductus`));
    real.writeFileSync(half, bytes.subarray(0, bytes.length / 2));
    real.writeFileSync(later, bytes.toString().replace('"format":1', '"format":9'));
    real.writeFileSync(none, "a letter to somebody");
    for (const [file, reason] of [[half, /damaged/], [later, /later version of Ductus/], [none, /not a Ductus project/], [join(folder, "gone.ductus"), /file is gone/]]) {
      picked = file;
      ai.dialogs.shown.length = 0;
      await files.open();
      assert.match(ai.dialogs.shown[0], reason);
      assert.equal(session.font, open);
      assert.equal(ai.document, document);
    }
  });

  it("asks before it replaces what somebody else has saved meanwhile", async () => {
    await files.save();
    const theirs = `${real.readFileSync(target)}`;
    real.writeFileSync(target, theirs);
    real.utimesSync(target, new Date(), new Date(Date.now() + 5000));
    pullUp("V");
    ai.dialogs.answers.push(false);
    assert.equal(await files.save(), false);
    assert.match(ai.dialogs.shown.at(-1), /Was Changed/);
    assert.equal(`${real.readFileSync(target)}`, theirs);
    assert.ok(await files.save());
    assert.notEqual(`${real.readFileSync(target)}`, theirs);
    const versions = versionsFolder({ fs: real, path: require("node:path"), os: { homedir: () => home, platform: () => "darwin" } }, target);
    assert.equal(`${real.readFileSync(join(versions, real.readdirSync(versions)[0]))}`, theirs);
  });

  it("stays behind a link that leads to it, with its earlier versions", { skip: process.platform === "win32" }, async () => {
    await files.save();
    const link = join(folder, "Kısayol.ductus");
    real.symlinkSync(target, link);
    picked = link;
    await files.save(true);
    await files.save();
    assert.ok(real.lstatSync(link).isSymbolicLink());
    asked.length = 0;
    picked = null;
    await files.openVersion();
    assert.equal(asked[0]?.[0], "Open Earlier Version");
    assert.ok(real.readdirSync(asked[0][1]).length > 0);
  });

  it("keeps its ten last files, and opens one without taking its place", async () => {
    await files.save();
    for (let i = 0; i < 12; i++) {
      real.utimesSync(target, new Date(2026, 0, i + 1), new Date(2026, 0, i + 1));
      await files.save();
    }
    const versions = versionsFolder({ fs: real, path: require("node:path"), os: { homedir: () => home, platform: () => "darwin" } }, target);
    const names = real.readdirSync(versions);
    assert.equal(names.length, 10);
    assert.match(names[0], /^2026-01-03 00\.00\.00 Kesit Şık\.ductus$/);
    picked = join(versions, names[0]);
    asked.length = 0;
    await files.openVersion();
    await idle(session);
    assert.deepEqual(asked[0], ["Open Earlier Version", versions]);
    // It has no file yet, so that saving asks for one
    picked = "";
    asked.length = 0;
    assert.equal(await files.save(), false);
    assert.equal(asked[0][0], "Save Project");
  });

  it("does not save half of the letters when Illustrator cannot be read", async () => {
    await files.save();
    const first = real.readFileSync(target);
    const { call } = ai;
    ai.call = (name, opts) => {
      if (name === "pullArtboards") throw new Error("an Illustrator error occurred");
      return call(name, opts);
    };
    pullUp("V");
    assert.equal(await files.save(), false);
    assert.match(ai.dialogs.shown.at(-1), /an Illustrator error occurred/);
    assert.deepEqual(real.readFileSync(target), first);
  });

  it("offers the copy after a crash, once, and in a document of its own", async (t) => {
    files.noteWork(session.font);
    const { document } = session.keeper;
    keepBackup(document, encodeProject(session.font));
    const before = content(session.font);
    // Illustrator starts anew, without the document
    ai = illustrator(bundle());
    t.mock.method(globalThis, "setTimeout", ((later) => (run, ms, ...args) => later(run, ms === 6000 ? 0 : ms, ...args))(globalThis.setTimeout));
    const next = start(createBlankProject());
    next.files.offerRecovery();
    await until(() => Object.keys(next.session.font.glyphs).length > 1 && !next.session.isBusyNow());
    assert.match(ai.dialogs.shown[0], /Recover Unsaved Work/);
    assert.deepEqual(content(next.session.font), before);
    assert.equal(ai.app.documents.length, 2);
    // The copy is no file of somebody: saving asks for one
    picked = "";
    asked.length = 0;
    await next.files.save();
    assert.equal(asked[0][0], "Save Project");

    const again = start(createBlankProject());
    ai.dialogs.shown.length = 0;
    again.files.offerRecovery();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(ai.dialogs.shown, []);
  });

  it("offers nothing after an end that somebody wanted, after saving, or for a document that is back", async (t) => {
    const { document } = session.keeper;
    keepBackup(document, encodeProject(session.font));
    t.mock.method(globalThis, "setTimeout", ((later) => (run, ms, ...args) => later(run, ms === 6000 ? 0 : ms, ...args))(globalThis.setTimeout));
    const asksAfter = async (own) => {
      own.offerRecovery();
      ai.dialogs.shown.length = 0;
      await new Promise((resolve) => setTimeout(resolve, 60));
      return ai.dialogs.shown.length > 0;
    };
    const next = start(createBlankProject());
    files.noteWork(session.font);
    files.leave();
    assert.equal(await asksAfter(next.files), false);
    await files.save();
    files.noteWork(session.font);
    assert.equal(await asksAfter(next.files), false);
    // Illustrator has brought it back, which asks by itself
    const third = start(createBlankProject());
    stored.set("ductus.unsaved.v1", JSON.stringify({ document, family: "Kesit", at: Date.now() }));
    third.session.openDocuments = [document.replace(/#/, " [Recovered]#")];
    assert.equal(await asksAfter(third.files), false);
  });

  it("is not saved outside of Illustrator, and says so", async () => {
    const { cep_node: node } = window;
    window.cep_node = undefined;
    const { require: own } = window;
    window.require = undefined;
    assert.equal(await files.save(), false);
    assert.match(said.at(-1), /in Illustrator/);
    window.cep_node = node;
    window.require = own;
  });
});
