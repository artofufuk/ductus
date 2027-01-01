/** Fonts on their way to another panel and pages of the web test: for this user alone, and gone after a day. */
import assert from "node:assert/strict";
import * as files from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { smallFont } from "./letters-for-tests.mjs";
import { loadModules } from "./load.mjs";

const require = createRequire(import.meta.url);
const home = files.mkdtempSync(join(tmpdir(), "ductus-private-"));
after(() => files.rmSync(home, { recursive: true, force: true }));

let platform = "darwin";
const opened = [];
const real = require("node:fs");
let write = real.writeSync;
const fs = { ...real, writeSync: (...args) => write(...args) };
globalThis.window = Object.assign(globalThis, {
  cep_node: { require: (id) => ({ fs, os: { homedir: () => home, platform: () => platform }, child_process: { execFile: (...command) => opened.push(command) } })[id] ?? require(`node:${id}`) },
});
const [{ handOver, takeOver }, { leaveProject, readLeftProject }, { removeOldPrivateFiles }, { openWebTest }, { createBlankProject }] = await loadModules(
  "/src/lib/handover.ts",
  "/src/lib/project-file.ts",
  "/src/lib/private-files.ts",
  "/src/lib/web-test.ts",
  "/src/state/project-store.tsx"
);
const font = smallFont(createBlankProject());

const folder = join(home, "Library", "Application Support", "Ductus", "Temporary");
const modeOf = (path) => files.statSync(path).mode & 0o777;
const isWindows = process.platform === "win32";

describe("files for this user alone", () => {
  beforeEach(() => {
    platform = "darwin";
    write = real.writeSync;
    opened.length = 0;
    files.rmSync(join(home, "Library"), { recursive: true, force: true });
  });

  it("hand a font over once, where nobody else can read it", () => {
    assert.ok(handOver(font));
    const [name, ...others] = files.readdirSync(folder);
    assert.deepEqual(others, []);
    if (!isWindows) assert.deepEqual([modeOf(folder), modeOf(join(folder, name))], [0o700, 0o600]);
    assert.deepEqual(takeOver().glyphs, JSON.parse(JSON.stringify(font.glyphs)));
    assert.deepEqual([takeOver(), files.readdirSync(folder)], [null, []]);
  });

  it("close a folder that others could read", { skip: isWindows }, () => {
    files.mkdirSync(folder, { recursive: true });
    files.chmodSync(folder, 0o777);
    assert.ok(leaveProject("sync", font, "a:1"));
    assert.equal(modeOf(folder), 0o700);
  });

  it("follow no link, neither to write nor to read", { skip: isWindows }, () => {
    const diary = join(home, "diary.txt");
    files.writeFileSync(diary, "mine");
    files.mkdirSync(folder, { recursive: true });
    files.symlinkSync(diary, join(folder, "sync"));
    assert.ok(leaveProject("sync", font, "a:1"));
    assert.equal(files.readFileSync(diary, "utf8"), "mine");
    assert.ok(files.lstatSync(join(folder, "sync")).isFile());
    assert.ok(readLeftProject("sync", "a:1"));
    assert.equal(readLeftProject("sync", "a:2"), null);

    files.renameSync(join(folder, "sync"), join(home, "left"));
    files.symlinkSync(join(home, "left"), join(folder, "sync"));
    assert.equal(readLeftProject("sync", "a:1"), null);
  });

  it("are not put into a folder that is a link", { skip: isWindows }, () => {
    const other = join(home, "other");
    files.mkdirSync(other);
    files.writeFileSync(join(other, "old"), "mine");
    files.utimesSync(join(other, "old"), 0, 0);
    files.mkdirSync(join(folder, ".."), { recursive: true });
    files.symlinkSync(other, folder);
    assert.equal(leaveProject("sync", font), false);
    assert.throws(() => openWebTest(font), /needs the folder .*Temporary for itself/);
    removeOldPrivateFiles();
    assert.deepEqual(files.readdirSync(other), ["old"]);
  });

  it("leave nothing behind when the disk is full, and the last one as it was", () => {
    assert.ok(leaveProject("sync", font, "a:1"));
    write = () => {
      throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    };
    assert.equal(leaveProject("sync", font, "a:2"), false);
    assert.deepEqual(files.readdirSync(folder), ["sync"]);
    assert.ok(readLeftProject("sync", "a:1"));
  });

  it("show the web test, and delete pages of the days before", () => {
    openWebTest({ ...font, postscriptName: "../Old-Font" });
    openWebTest({ ...font, postscriptName: "New-Font" });
    const pages = opened.map(([, [page]]) => page);
    assert.deepEqual(pages.map((page) => basename(page)), ["Old-Font.html", "New-Font.html"]);
    assert.ok(files.readFileSync(pages[1], "utf8").startsWith("<!doctype html>"));
    if (!isWindows) assert.equal(modeOf(pages[1]), 0o600);
    files.utimesSync(pages[0], 0, 0);
    openWebTest({ ...font, postscriptName: "New-Font" });
    assert.deepEqual(files.readdirSync(folder), ["New-Font.html"]);
    removeOldPrivateFiles(Date.now() + 2 * 86_400_000);
    assert.deepEqual(files.readdirSync(folder), []);
  });

  it("stay on this computer where Windows would copy them to others", () => {
    platform = "win32";
    const before = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = join(home, "Library", "Local");
    try {
      assert.ok(leaveProject("sync", font));
      assert.deepEqual(files.readdirSync(join(home, "Library", "Local", "Ductus", "Temporary")), ["sync"]);
      openWebTest({ ...font, postscriptName: "NUL" });
      const [program, [page]] = opened[0];
      assert.equal(program, "explorer.exe");
      assert.equal(basename(page), "_NUL.html");
      assert.ok(files.readFileSync(page, "utf8").startsWith("<!doctype html>"));
    } finally {
      if (before === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = before;
    }
  });
});
