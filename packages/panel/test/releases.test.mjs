/** New versions: when the panel asks GitHub, the notice in its corner, and the info window. GitHub is a stand-in here. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { dialogs, loadViews, localStorage, pointer, show } from "./dom.mjs";
import { smallFont } from "./letters-for-tests.mjs";

const [{ createBlankProject }, updates, { UpdateCard }, { AboutView }, { StudioShell }, { VERSION }] = await loadViews(
  "/src/lib/updates.ts", "/src/components/UpdateCard.tsx", "/src/views/AboutView.tsx", "/src/components/StudioShell.tsx", "/src/lib/version.ts"
);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const KNOWN = "ductus.releases.v2";
const download = (tag, name) => `https://github.com/artofufuk/ductus/releases/download/${tag}/${name}`;
const asset = (tag, name, size = 1000) => ({ name, size, browser_download_url: download(tag, name) });
const release = (tag, more = {}) => ({ tag_name: tag, name: `Ductus ${tag}`, body: `## Ductus ${tag}\n\n- Letters open **faster**\n- See [the guide](https://example.com/x)`, assets: [], ...more });

/** What GitHub answers next: a release, a list of them, a status, or nothing at all. */
let answer;
let asked = [];
const opened = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  asked = [];
  answer = release("v99.0.0");
  localStorage.removeItem(KNOWN);
  globalThis.fetch = async (address, { signal } = {}) => {
    asked.push(address);
    const own = typeof answer === "function" ? answer(address, signal) : answer;
    if (own === "offline") throw new TypeError("Failed to fetch");
    if (typeof own === "number") return { ok: false, status: own };
    return { ok: true, status: 200, json: async () => own };
  };
  opened.length = 0;
  window.cep = { util: { openURLInDefaultBrowser: (url) => opened.push(url) } };
});
let shown = null;
afterEach(async () => {
  await shown?.close();
  shown = null;
  globalThis.fetch = realFetch;
  delete window.cep;
});

describe("the check that nobody asks for", () => {
  /** A panel that is open while time goes by. */
  function openPanel(t) {
    const told = [];
    const stop = updates.watchReleases((news) => told.push(news?.version ?? null));
    const pass = async (ms) => {
      for (let left = ms; left > 0; left -= MINUTE) {
        t.mock.timers.tick(Math.min(left, MINUTE));
        for (let i = 0; i < 6; i++) await Promise.resolve();
      }
    };
    return { told, stop, pass };
  }
  const clock = (t) => t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse("2026-12-30T10:00:00Z") });

  it("asks once after the panel is open, and once a day for as long as it stays so", async (t) => {
    clock(t);
    const panel = openPanel(t);
    await panel.pass(4000);
    assert.equal(asked.length, 0);
    await panel.pass(2000);
    assert.equal(asked.length, 1);
    assert.equal(panel.told.at(-1), "99.0.0");
    await panel.pass(DAY - 30 * MINUTE);
    assert.equal(asked.length, 1);
    await panel.pass(60 * MINUTE);
    assert.equal(asked.length, 2);
    panel.stop();
    await panel.pass(3 * DAY);
    assert.equal(asked.length, 2);
  });

  it("asks once for several panels, and tells all of them", async (t) => {
    clock(t);
    const panels = [openPanel(t), openPanel(t), openPanel(t)];
    await panels[0].pass(DAY / 24);
    assert.equal(asked.length, 1);
    assert.ok(panels.every(({ told }) => told.at(-1) === "99.0.0"));
    panels.forEach(({ stop }) => stop());
  });

  it("tries again after an error, more and more seldom, and at once when it is back online", async (t) => {
    clock(t);
    answer = "offline";
    const panel = openPanel(t);
    await panel.pass(10 * MINUTE);
    assert.equal(asked.length, 1);
    await panel.pass(15 * MINUTE);
    assert.equal(asked.length, 2);
    await panel.pass(40 * MINUTE);
    assert.equal(asked.length, 2, "the second time it waits for an hour");
    answer = release("v99.0.0");
    window.dispatchEvent({ type: "online" });
    await panel.pass(1000);
    assert.equal(asked.length, 3);
    assert.equal(panel.told.at(-1), "99.0.0");
    // With an answer there is nothing to ask when it goes offline and comes back
    window.dispatchEvent({ type: "online" });
    await panel.pass(1000);
    assert.equal(asked.length, 3);
    panel.stop();
  });

  it("does not show a version again that somebody has closed, and shows the next one", async (t) => {
    clock(t);
    const panel = openPanel(t);
    await panel.pass(6000);
    updates.dismissUpdate("99.0.0");
    await panel.pass(DAY + 20 * MINUTE);
    assert.equal(panel.told.at(-1), null);
    answer = release("v99.0.1");
    await panel.pass(DAY + 20 * MINUTE);
    assert.equal(panel.told.at(-1), "99.0.1");
    panel.stop();
  });

  it("tells nothing of drafts, trials, older versions and a repository without a release", async (t) => {
    clock(t);
    for (const own of [release("v99.0.0", { draft: true }), release("v99.0.0", { prerelease: true }), release("v99.0.0-beta.1"), release("nightly"), release(`v${VERSION}`), release("v0.0.1"), 404, {}, null]) {
      localStorage.removeItem(KNOWN);
      answer = own;
      const panel = openPanel(t);
      await panel.pass(6000);
      assert.equal(panel.told.at(-1), null, JSON.stringify(own));
      panel.stop();
    }
  });
});

describe("the check that somebody asks for", () => {
  it("goes at any time, asks before it downloads, and takes the installer of the release", async () => {
    answer = release("v99.0.0", { assets: [asset("v99.0.0", "Ductus-Windows.exe"), asset("v99.0.0", "Ductus-macOS.pkg")] });
    dialogs.answers.push(false, true);
    await updates.checkForUpdates();
    await updates.checkForUpdates();
    assert.equal(asked.length, 2);
    assert.match(dialogs.shown[0], /Ductus 99\.0\.0 is out \(you have .*Download the installer\?/s);
    assert.deepEqual(opened.map((url) => url.split("/").slice(-2)[0]), ["v99.0.0"]);
    assert.match(opened[0], /Ductus-(Windows\.exe|macOS\.pkg)$/);
  });

  it("offers the page of the release when the installer is missing, and says what is wrong", async () => {
    dialogs.answers.push(true);
    await updates.checkForUpdates();
    assert.match(dialogs.shown.at(-1), /not there yet\. Open the page/);
    assert.deepEqual(opened, ["https://github.com/artofufuk/ductus/releases/latest"]);
    for (const [own, text] of [["offline", /could not be reached/], [403, /Try again in an hour/], [release(`v${VERSION}`), /latest version/]]) {
      answer = own;
      await updates.checkForUpdates();
      assert.match(dialogs.shown.at(-1), text);
    }
    assert.equal(opened.length, 1);
  });
});

describe("what a release says", () => {
  it("is plain text, with a picture of that release only", () => {
    const note = updates.releaseNote(release("v1.2.3", { body: "# New\n<script>alert(1)</script>\n<!-- hidden -->\n![x](https://example.com/track.png)\n- **Bold** and [a link](javascript:alert(1))", assets: [asset("v1.2.3", "Ductus-macOS.pkg"), asset("v1.2.3", "preview.webp")] }));
    assert.equal(note.image, download("v1.2.3", "preview.webp"));
    assert.doesNotMatch(note.text, /[<>]|https?:|javascript|hidden|\*\*/);
    assert.match(note.text, /- Bold and a link/);
    for (const own of [
      asset("v1.2.2", "preview.gif"),
      { name: "preview.gif", browser_download_url: "https://example.com/preview.gif" },
      { name: "preview.gif", size: 0, browser_download_url: download("v1.2.3", "preview.gif") },
      { ...asset("v1.2.3", "preview.gif"), browser_download_url: `${download("v1.2.3", "preview.gif")}?x=1` },
      asset("v1.2.3", "preview.svg"), asset("v1.2.3", "preview.html"), asset("v1.2.3", "preview.gif.html"),
      asset("v1.2.3", "preview.gif", 40 * 1024 * 1024)
    ]) assert.equal(updates.releaseNote(release("v1.2.3", { assets: [own] })).image, undefined, own.browser_download_url);
  });

  it("compares semver prereleases correctly and clears stale cached releases", async (t) => {
    assert.equal(updates.isNewer("1.2.0", "1.2.0-beta.1"), true);
    assert.equal(updates.isNewer("1.2.0-beta.1", "1.2.0"), false);
    assert.equal(updates.isNewer("1.2.0-beta.2", "1.2.0-beta.10"), false);
    assert.equal(updates.isNewer("1.2.0-beta.10", "1.2.0-beta.2"), true);
    assert.equal(updates.isNewer("1.2.0-alpha.1", "1.2.0-beta.1"), false);
    assert.equal(updates.isNewer("1.2.0+build.1", "1.2.0"), false);

    localStorage.setItem(KNOWN, JSON.stringify({ latest: { version: "99.0.0", text: "old" } }));
    answer = 404;
    await updates.checkForUpdates();
    assert.equal(JSON.parse(localStorage.getItem(KNOWN)).latest, undefined);

    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("bad json"); } });
    await assert.rejects(() => updates.releaseHistory(1), /GitHub gave no list of releases/);
  });

  it("is summed up in a line or two", () => {
    const { text } = updates.releaseNote(release("v1.2.3"));
    assert.equal(updates.summaryOf({ version: "1.2.3", text }), "Letters open faster See the guide");
    const long = updates.summaryOf({ version: "1.2.3", text: "word ".repeat(200) });
    assert.ok(long.length <= 161 && long.endsWith("…"));
  });
});

describe("the notice", () => {
  const note = { version: "99.0.0", text: "- Letters open faster", image: download("v99.0.0", "preview.gif") };
  const open = async (own = note) => {
    const did = [];
    shown = await show(UpdateCard, smallFont(createBlankProject()), { props: { note: own, onUpdate: () => did.push("update"), onDetails: () => did.push("details"), onClose: () => did.push("close") } });
    return did;
  };
  const media = () => shown.all(".ai-update-media");
  const fire = (type) => pointer(type, shown.all("img")[0], 0, 0);

  it("does one thing for each button, and closing it starts nothing", async () => {
    const did = await open();
    await shown.press("Close Update Notice");
    await shown.press("Details");
    await shown.press("Update…");
    assert.deepEqual(did, ["close", "details", "update"]);
    assert.deepEqual([asked, opened], [[], []]);
  });

  it("is only text without a picture, until it is loaded, and when it cannot be", async () => {
    await open({ version: "99.0.0", text: "" });
    assert.equal(media().length, 0);
    assert.match(shown.text(), /A new version is available/);
    await shown.close();
    await open();
    assert.ok(!media()[0].classList.contains("is-shown"));
    await fire("load");
    assert.ok(media()[0].classList.contains("is-shown"));
    await fire("error");
    assert.equal(media().length, 0);
  });

  it("shows no film to somebody who wants less motion", async () => {
    const { matchMedia } = window;
    window.matchMedia = () => ({ matches: true });
    try {
      await open();
      assert.equal(media().length, 0);
      await shown.close();
      await open({ ...note, image: download("v99.0.0", "preview.png") });
      assert.equal(media().length, 1);
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it("is not in the panel, with its picture, unless there is news", async () => {
    shown = await show(StudioShell, smallFont(createBlankProject()));
    assert.equal(shown.all(".ai-update-card").length + shown.all("img").length, 0);
  });
});

describe("the info window", () => {
  const list = (from, count) => Array.from({ length: count }, (_, i) => release(`v1.${from - i}.0`, i === 0 ? { assets: [asset(`v1.${from}.0`, "preview.png")] } : {}));
  const open = async (section) => {
    shown = await show(AboutView, smallFont(createBlankProject()));
    if (section) await shown.press(section);
    await shown.settle(5);
  };
  const versions = () => shown.all(".ai-about-versions")[0].querySelectorAll("button").filter((own) => own.getAttribute("role") === "option").map((own) => own.textContent);

  it("has what it is, how to begin and the keys without a connection", async () => {
    answer = "offline";
    await open();
    assert.match(shown.text(), new RegExp(`Version${VERSION.replace(/\./g, "\\.")}`));
    await shown.press("Quick Guide");
    assert.match(shown.text(), /Export Font… writes OTF/);
    await shown.press("Shortcuts");
    assert.match(shown.text(), /Kerning stage/);
    assert.equal(asked.length, 0);
    await shown.press("What’s New");
    await shown.settle(5);
    assert.match(shown.text(), /could not be reached.*You have/);
    answer = list(5, 3);
    await shown.press("Try Again");
    await shown.settle(5);
    assert.deepEqual(versions(), ["1.5.0New", "1.4.0New", "1.3.0New"]);
  });

  it("marks the version that is installed, and loads the picture of the one that is shown only", async () => {
    answer = [release("v99.0.0", { assets: [asset("v99.0.0", "preview.gif")] }), release(`v${VERSION}`), release("v0.1.0", { assets: [asset("v0.1.0", "preview.png")] }), release("v98.0.0-rc.1")];
    await open("What’s New");
    assert.deepEqual(versions(), ["99.0.0New", `${VERSION}Installed`, "0.1.0"]);
    assert.match(shown.all(".ai-about-notes")[0].textContent, new RegExp(`Ductus ${VERSION}`));
    assert.equal(shown.all("img").length, 0);
    await shown.press(/^0\.1\.0/);
    assert.deepEqual(shown.all("img").map((own) => own.getAttribute("src")), [download("v0.1.0", "preview.png")]);
  });

  it("reaches versions after the first hundred", async () => {
    answer = (address) => (address.endsWith("page=1") ? list(300, 100) : list(200, 20));
    await open("What’s New");
    assert.equal(versions().length, 100);
    await shown.press("Older Versions");
    await shown.settle(5);
    assert.equal(versions().length, 120);
    assert.ok(!shown.elements().some((own) => own.textContent === "Older Versions"));
    await shown.press("All on GitHub");
    assert.deepEqual(opened, ["https://github.com/artofufuk/ductus/releases"]);
  });
});
