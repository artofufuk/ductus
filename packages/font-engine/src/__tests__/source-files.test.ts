/** What is read of a font that is a folder when there are links in it, and how far away its masters may be. */
import assert from "node:assert/strict";
import disk from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { foldersUp, isNear } from "../import/near.js";
import { filesOfSource, type Disk } from "../import/source-files.js";
import { openFontFile, readDesignspace, readUfoDirectory, writeUfoSources } from "../node/index.js";
import { isNearDesignspace, mayReadSource } from "../ufo/designspace.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

const list = (directory: string) => {
  const leftOut: string[] = [];
  const files = filesOfSource(directory, disk, (link) => leftOut.push(link)).sort();
  return { files, leftOut: leftOut.sort() };
};

// Windows lets only some accounts make links
describe("fonts that are folders", { skip: process.platform === "win32" }, () => {
  let home: string;
  let ufo: string;
  let designspace: string;
  const project = makeBaseProject({ a: makeGlyph("a", 0x61, 500, [rectCCW(50, 0, 450, 700)]) });

  before(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-links-"));
    await fs.mkdir(path.join(home, "private", "deep"), { recursive: true });
    await fs.writeFile(path.join(home, "private", "diary.txt"), "my secret");
    await fs.writeFile(path.join(home, "private", "account.plist"), "<plist><dict><key>familyName</key><string>my secret</string></dict></plist>");
  });
  after(() => fs.rm(home, { recursive: true, force: true }));

  /** A fresh font in work/family/sources. */
  const make = async () => {
    const sources = path.join(home, "work", "family", "sources");
    await fs.rm(path.join(home, "work"), { recursive: true, force: true });
    const written = await writeUfoSources(project, sources);
    [ufo] = written.ufoDirs;
    designspace = written.designspacePath;
    return sources;
  };
  const link = async (target: string, ...name: string[]) => {
    const file = path.join(ufo, ...name);
    await fs.rm(file, { force: true });
    await fs.symlink(target, file);
  };

  it("reads nothing that is linked in from elsewhere, and says so", async () => {
    await make();
    await link(path.join(home, "private", "diary.txt"), "features.fea");
    await link("../../../../private/account.plist", "fontinfo.plist");
    await link(path.join(home, "private", "nothing.plist"), "lib.plist");
    const opened = openFontFile(ufo);
    assert.doesNotMatch(JSON.stringify(opened.project), /my secret/);
    assert.equal(opened.project.glyphs.a.advanceWidth, 500);
    assert.equal(opened.warnings.filter((text) => /^Not read, because these are links .*: features\.fea, fontinfo\.plist, lib\.plist\./.test(text)).length, 1, opened.warnings.join("\n"));

    for (const read of [readUfoDirectory(ufo, []), readDesignspace(designspace)]) assert.doesNotMatch(JSON.stringify(await read), /my secret/);
    const warnings: string[] = [];
    await readUfoDirectory(ufo, warnings);
    assert.match(warnings.join("\n"), /features\.fea, fontinfo\.plist, lib\.plist/);
  });

  it("reads links within the font, and a feature file that masters share", async () => {
    const sources = await make();
    await fs.rename(path.join(ufo, "glyphs", "contents.plist"), path.join(ufo, "names.plist"));
    await link("../names.plist", "glyphs", "contents.plist");
    await fs.mkdir(path.join(sources, "..", "features"));
    await fs.writeFile(path.join(sources, "..", "features", "family.fea"), "feature ss01 { sub a by a; } ss01;");
    await link("../../features/family.fea", "features.fea");
    const opened = openFontFile(ufo);
    assert.deepEqual([opened.project.glyphs.a.advanceWidth, opened.warnings], [500, []]);
    assert.match(JSON.stringify(opened.project), /sub a by a/);

    // As far away as anything else
    await fs.writeFile(path.join(home, "private", "other.fea"), "# my secret");
    await link("../../../../private/other.fea", "features.fea");
    assert.deepEqual(list(ufo).leftOut, ["features.fea"]);
  });

  it("does not run in circles, and does not wait for what is no file", async () => {
    await make();
    await link("..", "again");
    await link(".", "glyphs", "loop");
    const { files, leftOut } = list(ufo);
    assert.deepEqual(leftOut, ["again", "glyphs/loop"]);
    assert.ok(files.includes("glyphs/contents.plist") && files.every((own) => !/again|loop/.test(own)));

    const pipe: Disk = { ...disk, readdirSync: () => ["pipe.plist"], lstatSync: () => ({ isDirectory: () => false, isFile: () => false, isSymbolicLink: () => false }) };
    assert.deepEqual(filesOfSource("/font.ufo", pipe), []);
  });

  it("stops at a folder that holds more than any font", () => {
    const folder = { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
    let looked = 0;
    const endless: Disk = { ...disk, readdirSync: () => (looked++, ["one"]), lstatSync: () => folder };
    assert.deepEqual(filesOfSource("/font.ufo", endless), []);
    assert.ok(looked < 20, `${looked}`);
    const crowded: Disk = { ...disk, readdirSync: () => Array.from({ length: 500_001 }, (_, i) => `${i}.glif`), lstatSync: () => ({ ...folder, isDirectory: () => false, isFile: () => true }) };
    assert.throws(() => filesOfSource("/font.ufo", crowded), /more than 500,000 files/);
  });

  it("opens a font by a link to it, and a designspace whose masters are linked from nearby", async () => {
    const sources = await make();
    const shortcut = path.join(home, "work", "Shortcut.ufo");
    await fs.symlink(ufo, shortcut);
    assert.deepEqual(openFontFile(shortcut).warnings, []);

    const masters = path.join(sources, "..", "masters");
    await fs.mkdir(masters);
    const moved = path.join(masters, path.basename(ufo));
    await fs.rename(ufo, moved);
    await fs.symlink(moved, ufo);
    assert.deepEqual(openFontFile(designspace).warnings, []);
    assert.equal(Object.keys((await readDesignspace(designspace)).glyphs).length, 1);
  });

  it("does not follow a designspace to a master far away, whether by its name or by a link", async () => {
    await make();
    const far = path.join(home, "private", "Far.ufo");
    await fs.rename(ufo, far);
    await fs.symlink(far, ufo);
    assert.throws(() => openFontFile(designspace), /too far away from it: .*\.ufo\. Put them beside it/);
    await assert.rejects(() => readDesignspace(designspace), /escapes its folder/);

    // One master that is there and one that is not may be read
    const xml = await fs.readFile(designspace, "utf8");
    await fs.unlink(ufo);
    await fs.cp(far, ufo, { recursive: true });
    await fs.writeFile(designspace, xml.replace("</sources>", '<source filename="../../../private/Far.ufo" name="far"/></sources>'));
    const { warnings } = openFontFile(designspace);
    assert.deepEqual(warnings.filter((text) => text.includes("Far.ufo")), ["Too far away from the designspace and not read: ../../../private/Far.ufo. Put it beside the designspace"]);
    await fs.rm(far, { recursive: true });
  });
});

describe("how far away a source may be", () => {
  it("counts the folders that a name leads up", () => {
    for (const [name, up] of Object.entries({ "Bold.ufo": 0, "../Bold.ufo": 1, "..\\..\\masters\\Bold.ufo": 2, "a/../../../../Bold.ufo": 3, "a/b/../../Bold.ufo": 0, "./../Bold.ufo": 1 })) assert.equal(foldersUp(name), up, name);
    assert.ok(mayReadSource("../../masters/Bold.ufo"));
    for (const name of ["../../../Bold.ufo", "a/../../../../Bold.ufo", "..\\..\\..\\Bold.ufo"]) assert.ok(!mayReadSource(name), name);
  });

  it("compares places on both systems", () => {
    assert.ok(isNear("/w/family/sources", "/w/family/masters/B.ufo") && isNear("/w/family/sources", "/w/B.ufo"));
    assert.ok(!isNear("/w/family/sources", "/x/B.ufo") && !isNear("/w/family", "/w/family-2/B.ufo", 0));
    assert.ok(!isNear("/sources", "/etc/B.ufo"), "all of a disk is not near");
    assert.ok(isNear("C:\\Work\\Family", "c:\\work\\family\\glyphs\\a.glif", 0) && !isNear("C:\\Work\\Family", "D:\\Work\\Family\\a.glif"));
    assert.ok(isNear("\\\\server\\fonts\\Family", "\\\\server\\fonts\\Family\\a.glif", 0));
    assert.ok(isNearDesignspace("/w/family", "/w/family/masters") && !isNearDesignspace("/w/family", "/w/other"));
  });
});
