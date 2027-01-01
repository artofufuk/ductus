/** What the check for updates makes of GitHub's answers, and what the page of a release says. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadModules } from "./load.mjs";

const [{ installerOf, isNewer, refusalOf }, { BUILD, VERSION }] = await loadModules("/src/lib/updates.ts", "/src/lib/version.ts");

describe("updates", () => {
  it("tell two builds of one version apart by their commit", () => {
    assert.match(VERSION, /^\d+\.\d+\.\d+$/);
    assert.match(BUILD.slice(VERSION.length), /^( \([0-9a-f]{7,}(-dirty)?\))?$/);
  });

  it("compares versions by their numbers", () => {
    assert.ok(isNewer("0.10.0", "0.9.3"));
    assert.ok(isNewer("v1.0", "0.9.9"));
    for (const [latest, own] of [["0.3.0", "0.3.0"], ["0.3", "0.3.0"], ["0.2.9", "0.3.0"]]) assert.ok(!isNewer(latest, own));
  });

  it("offers the installer for the system, and none that is missing or from elsewhere", () => {
    const download = "https://github.com/artofufuk/ductus/releases/download/v0.3.0/";
    const windows = { name: "Ductus-Windows.exe", browser_download_url: `${download}Ductus-Windows.exe` };
    assert.equal(installerOf({ tag_name: "v0.3.0", assets: [windows] }, "win32"), windows.browser_download_url);
    assert.equal(installerOf({ tag_name: "v0.3.0", assets: [windows] }, "darwin"), null);
    assert.equal(installerOf({}, "darwin"), null);
    for (const address of [
      "https://example.com/Ductus-Windows.exe",
      "https://github.com/artofufuk/ductus/releases/download/v0.2.0/Ductus-Windows.exe",
      "https://github.com/artofufuk/ductus/raw/main/Ductus-Windows.exe",
      "https://github.com/artofufuk/ductus/../../other/ductus/releases/download/v0.3.0/Ductus-Windows.exe",
      "https://github.com/artofufuk/ductus/releases/download/v0.3.0/%2e%2e/%2e%2e/Ductus-Windows.exe",
      "https://github.com:444/artofufuk/ductus/releases/download/v0.3.0/Ductus-Windows.exe",
      "https://github.com@example.com/artofufuk/ductus/releases/download/v0.3.0/Ductus-Windows.exe",
      "http://github.com/artofufuk/ductus/releases/download/v0.3.0/Ductus-Windows.exe",
      `${windows.browser_download_url}?to=elsewhere`,
      `${windows.browser_download_url}.zip`,
      "Ductus-Windows.exe",
    ]) assert.equal(installerOf({ tag_name: "v0.3.0", assets: [{ ...windows, browser_download_url: address }] }, "win32"), null, address);
  });

  it("does not blame the connection when GitHub has answered", () => {
    assert.match(refusalOf(403), /hour/);
    assert.match(refusalOf(404), /no release/);
    assert.match(refusalOf(500), /500/);
  });
});

describe("the Windows installer", () => {
  const setup = readFileSync(new URL("../../../scripts/installer.iss", import.meta.url), "utf8");

  it("says where to open Ductus when setup makes no shortcuts", () => {
    const message = /^FinishedLabelNoIcons=(.+)$/m.exec(setup)?.[1] ?? "";
    assert.match(message, /Restart Adobe Illustrator/);
    assert.match(message, /Window > Extensions > Ductus/);
  });

  it("does not empty the installation folder on update or removal", () => {
    // An older uninstaller has a rule to delete everything under {app}.
    assert.match(setup, /^UninstallLogMode=overwrite$/mi);
    const deletes = setup.split(/^\[/m).filter((part) => /^(?:Install|Uninstall)Delete\]/i.test(part)).join("\n");
    assert.doesNotMatch(deletes, /Name:\s*"\{app\}(?:\\\*)?"/i);
    assert.doesNotMatch(deletes, /filesandordirs;.*\{app\}/i);
  });
});

describe("the page of a release", () => {
  const script = fileURLToPath(new URL("../../../scripts/release-notes.mjs", import.meta.url));
  const work = mkdtempSync(join(tmpdir(), "ductus-release-"));
  after(() => rmSync(work, { recursive: true }));

  it("has the checksum of each installer", () => {
    const files = ["Ductus-macOS.pkg", "Ductus-Windows.exe"].map((name) => join(work, name));
    files.forEach((file, i) => writeFileSync(file, `installer ${i}`));
    const text = execFileSync(process.execPath, [script, ...files], { encoding: "utf8" });
    files.forEach((file, i) => assert.ok(text.includes(`${createHash("sha256").update(`installer ${i}`).digest("hex")}  ${["Ductus-macOS.pkg", "Ductus-Windows.exe"][i]}\n`), file));

    // The notice of a new version shows the beginning, which says what it is about when the changelog does
    // Unreleased changes can precede the version whose installers are being published.
    const changelog = readFileSync(new URL("../../../CHANGELOG.md", import.meta.url), "utf8");
    const release = changelog.split(/^## /m).find((entry) => entry.split(/\s/, 1)[0] === VERSION);
    assert.ok(release, `Missing changelog section for ${VERSION}`);
    const section = release.slice(release.indexOf("\n") + 1).trimStart();
    assert.ok(text.startsWith(section.startsWith("#") || section.startsWith("- ") ? "Installers for" : section.slice(0, 100)));
    assert.match(text, /\n\nInstallers for Adobe Illustrator|^Installers for/);
    assert.doesNotMatch(text, /\]\((?!https:)/);
    assert.equal(text.split("### installers").length, section.split("### installers").length);

    const { status, stderr } = spawnSync(process.execPath, [script, join(work, "gone", "Ductus-macOS.pkg")], { encoding: "utf8" });
    assert.equal(status, 1);
    assert.match(stderr, /cannot be read \(ENOENT\)/);
  });
});
