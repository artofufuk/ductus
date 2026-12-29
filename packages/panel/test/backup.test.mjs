/** Copies of the font beside the document, for when Illustrator refuses to save it or goes down. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const require = createRequire(import.meta.url);
const home = mkdtempSync(join(tmpdir(), "ductus-home-"));
const files = require("node:fs");
let isFull = false;
const fs = {
  ...files,
  writeFile: undefined,
  writeFileSync: (file, data, options) => {
    files.writeFileSync(file, isFull ? data.slice(0, 4) : data, options);
    if (isFull) throw new Error("ENOSPC");
  },
};
const os = { ...require("node:os"), homedir: () => home, platform: () => "darwin" };
globalThis.window = Object.assign(globalThis, {
  cep_node: { require: (id) => ({ fs, os })[id] ?? require(`node:${id}`) },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  localStorage: { getItem: () => null, setItem() {} },
  __adobe_cep__: {
    evalScript: (_script, done) => queueMicrotask(() => done(JSON.stringify({ ok: false, error: "Illustrator is busy" }))),
    addEventListener() {},
    dispatchEvent() {},
  },
});
const [{ FontKeeper }, { keepBackup, readBackup }, { createBlankProject }] = await loadModules("/src/session/font-keeper.ts", "/src/lib/backup.ts", "/src/state/project-store.tsx");

const folder = join(home, "Library", "Application Support", "Ductus", "Recovery");
const kept = () => (existsSync(folder) ? readdirSync(folder) : []);

describe("the copy beside the document", () => {
  after(() => rmSync(home, { recursive: true, force: true }));

  it("is made of a large font, too, when Illustrator refuses to save it", async () => {
    const blank = createBlankProject();
    const letters = Array.from({ length: 2100 }, (_, i) => ({ name: `g${i}`, unicode: null, status: "draft", advanceWidth: 500, contours: [], anchors: [], components: [] }));
    const font = { ...blank, glyphs: { ...blank.glyphs, ...Object.fromEntries(letters.map((own) => [own.name, own])) } };
    const keeper = new FontKeeper(() => font, () => {});
    keeper.document = "Large.ai#1";
    await keeper.save();
    assert.deepEqual(kept(), ["Large.ductus"]);
  });

  it("is found for the document that Illustrator recovers, whatever letters its name has", () => {
    keepBackup("/Users/m/Yaz%C4%B1%20Tipi.ai", "the font");
    assert.equal(readBackup("Yazı Tipi [Recovered].ai#7"), "the font");
  });

  it("leaves nothing behind that a full disk has cut off", () => {
    isFull = true;
    for (let i = 0; i < 3; i++) keepBackup("Full.ai#1", "the font");
    isFull = false;
    assert.deepEqual(kept().filter((name) => name.endsWith(".new")), []);
  });

  it("escapes Windows reserved device names for recovery backups", () => {
    keepBackup("CON.ai", "con data");
    keepBackup("nul.v1.ai", "nul data");
    assert.equal(readBackup("CON.ai"), "con data");
    assert.equal(readBackup("nul.v1.ai"), "nul data");
    assert.ok(kept().includes("_CON.ductus"));
    assert.ok(kept().includes("_nul.v1.ductus"));
    assert.ok(!kept().includes("CON.ductus"));
    assert.ok(!kept().includes("nul.v1.ductus"));
  });
});
