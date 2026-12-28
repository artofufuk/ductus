/** What the check for updates makes of GitHub's answers. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
    assert.equal(installerOf({ assets: [windows] }, "win32"), windows.browser_download_url);
    assert.equal(installerOf({ assets: [windows] }, "darwin"), null);
    assert.equal(installerOf({}, "darwin"), null);
    assert.equal(installerOf({ assets: [{ ...windows, browser_download_url: "https://example.com/Ductus-Windows.exe" }] }, "win32"), null);
  });

  it("does not blame the connection when GitHub has answered", () => {
    assert.match(refusalOf(403), /hour/);
    assert.match(refusalOf(404), /no release/);
    assert.match(refusalOf(500), /500/);
  });
});
