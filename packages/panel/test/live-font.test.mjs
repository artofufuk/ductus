/** Live font installation and cleanup in Adobe's fonts folder. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { compileTTF } from "@ductus/compiler";
import { loadModules } from "./load.mjs";

const require = createRequire(import.meta.url);
const home = mkdtempSync(join(tmpdir(), "ductus-live-font-"));
const realFs = require("node:fs");
let lockedPath = "";
const fs = {
  ...realFs,
  unlinkSync: (file) => {
    if (file === lockedPath) {
      const error = new Error("busy");
      error.code = "EBUSY";
      throw error;
    }
    return realFs.unlinkSync(file);
  },
};
const os = { ...require("node:os"), homedir: () => home, platform: () => "darwin" };
globalThis.window = Object.assign(globalThis, {
  cep_node: { require: (id) => ({ fs, os })[id] ?? require(`node:${id}`) },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  localStorage: { getItem: () => null, setItem() {} },
  __adobe_cep__: { evalScript() {}, addEventListener() {}, dispatchEvent() {} },
});

const [{ LiveFont }, liveMod, { createBlankProject }] = await loadModules(
  "/src/session/live-font.ts",
  "/src/lib/live-font.ts",
  "/src/state/project-store.tsx"
);
const { listDuctusLiveFonts, pruneOldLiveFonts, removeAllDuctusLiveFonts } = liveMod;
const loadLive = () => Promise.resolve(liveMod);

const fontsDir = join(home, "Library", "Application Support", "Adobe", "Fonts");
const list = () => (existsSync(fontsDir) ? readdirSync(fontsDir).sort() : []);
const fontNamed = (familyName, postscriptName) => ({ ...createBlankProject(), familyName, postscriptName });

describe("live font cleanup", () => {
  after(() => rmSync(home, { recursive: true, force: true }));

  it("replaces an earlier live font for the same document and keeps another document's file", async () => {
    let doc = "doc-a";
    const live = new LiveFont(() => null, () => {}, () => doc, loadLive);
    const first = await live.install(fontNamed("KalemSans", "KalemSans-Regular"));
    assert.equal(first.ok, true);
    assert.deepEqual(list(), ["KalemSans-RegularLive.ttf"]);

    // Renaming the font in doc-a writes the new file and removes the old one.
    const second = await live.install(fontNamed("Kalem", "Kalem-Regular"));
    assert.equal(second.ok, true);
    assert.deepEqual(list(), ["Kalem-RegularLive.ttf"]);

    // A second document keeps its own file alongside doc-a's.
    doc = "doc-b";
    const other = await live.install(fontNamed("Other", "Other-Regular"));
    assert.equal(other.ok, true);
    assert.deepEqual(list(), ["Kalem-RegularLive.ttf", "Other-RegularLive.ttf"]);
  });

  it("keeps the live fonts of all masters, and a file that another document has too", async () => {
    let doc = "doc-masters";
    const live = new LiveFont(() => null, () => {}, () => doc, loadLive);
    const blank = createBlankProject();
    const [regular] = blank.masters;
    const two = {
      ...blank,
      familyName: "Two",
      postscriptName: "Two-Regular",
      axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }],
      masters: [{ ...regular, location: { wght: 400 } }, { ...regular, id: "bold", name: "Bold", location: { wght: 700 } }],
    };
    const files = () => list().filter((name) => /^(Two|Shared|Later)-/.test(name));
    await live.install(two);
    await live.install({ ...two, artboardMasterId: "bold" });
    assert.deepEqual(files(), ["Two-BoldLive.ttf", "Two-RegularLive.ttf"]);
    // One that is deleted has no use for its file
    await live.install({ ...two, masters: [two.masters[0]] });
    assert.deepEqual(files(), ["Two-RegularLive.ttf"]);

    for (doc of ["doc-one", "doc-other"]) await live.install(fontNamed("Shared", "Shared-Regular"));
    await live.install(fontNamed("Later", "Later-Regular"));
    assert.deepEqual(files(), ["Later-RegularLive.ttf", "Shared-RegularLive.ttf", "Two-RegularLive.ttf"]);
    doc = "doc-one";
    await live.install(fontNamed("Later", "Later-Regular"));
    assert.deepEqual(files(), ["Later-RegularLive.ttf", "Two-RegularLive.ttf"]);
  });

  it("does not fail writing when removing a locked earlier file throws EBUSY", async () => {
    let doc = "doc-locked";
    const live = new LiveFont(() => null, () => {}, () => doc, loadLive);
    const first = await live.install(fontNamed("LockedOne", "LockedOne-Regular"));
    assert.equal(first.ok, true);
    lockedPath = first.path;
    const second = await live.install(fontNamed("LockedTwo", "LockedTwo-Regular"));
    lockedPath = "";
    assert.equal(second.ok, true);
    assert.ok(list().includes("LockedOne-RegularLive.ttf"));
    assert.ok(list().includes("LockedTwo-RegularLive.ttf"));
  });

  it("prunes only old Ductus live fonts and never removes a foreign font ending in Live.ttf", () => {
    mkdirSync(fontsDir, { recursive: true });
    // Foreign font whose filename ends in Live.ttf but whose family name does not end in " Live".
    const foreign = compileTTF(fontNamed("ForeignBrand", "ForeignBrand-Regular")).bytes;
    const foreignPath = join(fontsDir, "ForeignBrandLive.ttf");
    realFs.writeFileSync(foreignPath, foreign);
    const oldTime = new Date(Date.now() - 40 * 86_400_000);
    utimesSync(foreignPath, oldTime, oldTime);

    const oldDuctusPath = join(fontsDir, "LockedOne-RegularLive.ttf");
    utimesSync(oldDuctusPath, oldTime, oldTime);

    const pruned = pruneOldLiveFonts(30);
    assert.equal(pruned.removed, 1);
    assert.ok(!existsSync(oldDuctusPath));
    assert.ok(existsSync(foreignPath));
    assert.ok(!listDuctusLiveFonts().includes(foreignPath));

    removeAllDuctusLiveFonts();
    assert.deepEqual(list(), ["ForeignBrandLive.ttf"]);
  });
});
