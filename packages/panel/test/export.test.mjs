/** The export dialog: which files it writes, under which names, and what it says. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, describe, it } from "node:test";
import { dialogs, loadViews, show } from "./dom.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

const [{ createBlankProject }, engine, { ExportView }, { StudioShell }, { takeOver }, { FeaturesView }, saveMod, { CollectionPickerDialog }, { pickFontFromPath }, compiler] = await loadViews("@ductus/font-engine", "/src/views/ExportView.tsx", "/src/components/StudioShell.tsx", "/src/lib/handover.ts", "/src/views/FeaturesView.tsx", "/src/views/export/save.ts", "/src/components/CollectionPickerDialog.tsx", "/src/lib/open-font.ts", "@ductus/compiler");
const { saveFolder } = saveMod;
const one = smallFont(createBlankProject());
const three = withMasters(engine, one);

const folder = mkdtempSync(join(tmpdir(), "ductus-export-"));
after(() => rmSync(folder, { recursive: true }));

/** What the save dialog was opened with, and what it answers: a name in `folder`, or null for Cancel. */
const save = { asked: [], answer: undefined };
const revealed = [];
const require = createRequire(import.meta.url);
const { act } = require("react");
Object.assign(globalThis, {
  cep_node: { require: (id) => (id === "child_process" ? { execFile: (...command) => revealed.push(command) } : id === "os" ? { ...require("node:os"), homedir: () => folder } : require(id)) },
  cep: {
    fs: {
      showSaveDialogEx: (_title, _start, types, name) => {
        save.asked.push([name, ...types]);
        return { err: 0, data: save.answer === null ? "" : join(folder, save.answer ?? name) };
      },
    },
  },
});

const fontIn = (...path) => engine.openFont(join(folder, ...path), { readBytes: (file) => new Uint8Array(readFileSync(file)), readText: (file) => readFileSync(file, "utf8"), list: () => [] }).project;

let shown = null;
const open = async (font, props = {}) => (shown = await show(ExportView, font, { props }));
afterEach(async () => {
  await shown?.close();
  shown = null;
  save.asked.length = revealed.length = 0;
  save.answer = undefined;
});

const waitExport = async (view) => {
  await view.settle(5);
  await view.settle(5);
};

describe("the export dialog", () => {
  it("writes one font, which has the letters and the kerning, and shows it", async () => {
    const view = await open(one);
    await view.press("Export…");
    await waitExport(view);
    assert.deepEqual(save.asked, [["MyFont-Regular.otf", "otf"]]);
    const written = fontIn("MyFont-Regular.otf");
    assert.deepEqual([written.glyphs.A.advanceWidth, engine.getKerningValue(written, "A", "V").value], [600, -60]);
    assert.match(view.text(), /Exported MyFont-Regular\.otf/);
    assert.equal(revealed.length, 1);
  });

  it("adds the extension that somebody leaves out, and writes nothing after Cancel", async () => {
    const view = await open(one);
    await view.choose("OpenType (.otf)", "TrueType (.ttf)");
    save.answer = null;
    await view.press("Export…");
    await waitExport(view);
    assert.ok(!readdirSync(folder).includes("MyFont-Regular.ttf"));
    save.answer = "Mine";
    await view.pressOn(view.field("Include Kerning and Marks"));
    assert.equal(view.field("Include Kerning and Marks").checked, false);
    await view.press("Export…");
    await waitExport(view);
    assert.equal(engine.getKerningValue(fontIn("Mine.ttf"), "A", "V").value, 0);
  });

  it("writes every style as a font of its own into a folder with what belongs to it", async () => {
    const view = await open({ ...three, license: "OFL-1.1" });
    await view.choose("Regular", `All ${three.instances.length} Styles`);
    save.answer = "All";
    await view.press("Export…");
    await waitExport(view);
    assert.deepEqual(save.asked, [["MyFont-Styles-0.1"]]);
    assert.deepEqual(readdirSync(join(folder, "All")).sort(), ["LICENSE.txt", "features.fea", "fonts", "metadata.json", "specimen.html"]);
    const fonts = readdirSync(join(folder, "All", "fonts"));
    assert.equal(fonts.length, three.instances.length);
    assert.ok(fonts.includes("MyFont-Bold.otf"));
    assert.ok(fontIn("All", "fonts", "MyFont-Bold.otf").glyphs.A.contours.length > 0);
  });

  it("writes four distinct files and PostScript names for CJK and Turkish style names", async () => {
    const styles = [
      { name: "中等", location: { wght: 500, wdth: 100 } },
      { name: "Kalin", location: { wght: 600, wdth: 100 } },
      { name: "粗体", location: { wght: 700, wdth: 100 } },
      { name: "Kalın", location: { wght: 700, wdth: 100 } },
    ];
    const view = await open({ ...three, familyName: "Test", postscriptName: "Test-Regular", instances: styles });
    await view.choose("Regular", "All 4 Styles");
    save.answer = "Named";
    await view.press("Export…");
    await waitExport(view);
    const files = readdirSync(join(folder, "Named", "fonts")).sort();
    assert.deepEqual(files, ["Test-Kalin.otf", "Test-Kalin2.otf", "Test-W500.otf", "Test-W700.otf"]);
    const names = files.map((file) => fontIn("Named", "fonts", file).postscriptName);
    assert.deepEqual(names, ["Test-Kalin", "Test-Kalin2", "Test-W500", "Test-W700"]);
  });

  it("keeps each style when Windows file names coincide after replacing forbidden characters", async () => {
    const instances = [
      { name: "Regular", location: { wght: 400 }, postscriptName: "Family?A" },
      { name: "Bold", location: { wght: 700 }, postscriptName: "Family_A" },
      { name: "Heavy", location: { wght: 800 }, postscriptName: "Family*A" },
    ];
    const view = await open({ ...three, instances });
    await view.choose("Regular", "All 3 Styles");
    save.answer = "İstanbul #1";
    await view.press("Export…");
    await waitExport(view);
    const files = readdirSync(join(folder, save.answer, "fonts"));
    assert.equal(files.length, instances.length);
    assert.equal(new Set(files.map((name) => name.toLowerCase())).size, instances.length);
    const written = files.map((file) => fontIn(save.answer, "fonts", file));
    assert.deepEqual(written.map((font) => font.styleName).sort(), ["Bold", "Heavy", "Regular"]);
    assert.deepEqual(written.map((font) => font.postscriptName).sort(), ["FamilyA", "FamilyA2", "Family_A"]);
    assert.equal(fontIn(save.answer, "fonts", "Family_A.otf").styleName, "Bold");
    assert.match(readFileSync(join(folder, save.answer, "specimen.html"), "utf8"), /fonts\/Family_A-2\.otf/);
  });

  it("suggests safe names for Windows devices even before another extension", async () => {
    const view = await open({ ...three, instances: [{ name: "Regular", location: { wght: 400 }, postscriptName: "Con.Book" }] });
    save.answer = null;
    await view.press("Export…");
    await waitExport(view);
    assert.deepEqual(save.asked, [["_Con.Book.otf", "otf"]]);
  });

  it("keeps Windows device names and their escaped counterparts apart in a release folder", () => {
    const fonts = ["CON", "_con", "CON.", "lpt1.Book", "LPT1Book"].map((postscriptName) => ({ ...one, postscriptName }));
    const system = { fs: require("node:fs"), path: require("node:path"), zlib: require("node:zlib") };
    const target = join(folder, "Devices");
    saveFolder(system, target, { fonts, name: "Test", format: "ttf", options: { autohint: false, includeKerningAndMarks: true } });
    const files = readdirSync(join(target, "fonts")).sort();
    assert.deepEqual(files, ["LPT1Book.ttf", "_CON-2.ttf", "_CON-3.ttf", "_con.ttf", "_lpt1.Book.ttf"]);
    const names = files.map((file) => fontIn("Devices", "fonts", file).postscriptName.toLowerCase());
    assert.equal(new Set(names).size, fonts.length);
    assert.equal(fontIn("Devices", "fonts", "LPT1Book.ttf").postscriptName, "LPT1Book");
  });

  it("writes variable fonts, web fonts and sources", async () => {
    const view = await open(three);
    await view.choose("OpenType (.otf)", "Variable TrueType (.ttf)");
    await view.press("Export…");
    await waitExport(view);
    assert.equal(fontIn("MyFont-VF.ttf").axes.length, 2);
    await view.choose("Variable TrueType (.ttf)", "Web Font (.woff2)");
    await view.press("Export…");
    await waitExport(view);
    assert.equal(String.fromCharCode(...readFileSync(join(folder, "MyFont-Regular.woff2")).subarray(0, 4)), "wOF2");
    await view.choose("Web Font (.woff2)", "RoboFont, FontForge (.ufo)");
    save.answer = "Sources";
    await view.press("Export…");
    await waitExport(view);
    assert.ok(readdirSync(join(folder, "Sources")).some((name) => name.endsWith(".designspace")));
  });

  it("keeps only the characters that somebody wants", async () => {
    const view = await open(one);
    await view.choose("All", "Only These…");
    assert.equal(view.button("Export…").disabled, true);
    await view.fill("Characters to Keep", "AO", null);
    save.answer = "Two.otf";
    await view.press("Export…");
    await waitExport(view);
    const { glyphs } = fontIn("Two.otf");
    assert.deepEqual([Boolean(glyphs.A), Boolean(glyphs.O), Boolean(glyphs.V)], [true, true, false]);
  });

  it("goes by Return once, as in every dialog, and not when there is nothing to export or another button has the focus", async () => {
    const view = await open(one, { standalone: true });
    await view.choose("All", "Only These…");
    await view.key("Enter");
    assert.equal(save.asked.length, 0);
    await view.fill("Characters to Keep", "A");
    await waitExport(view);
    assert.equal(save.asked.length, 1);
    view.button("Cancel").focus();
    await view.key("Enter");
    assert.equal(save.asked.length, 1);
  });

  it("asks before it exports letters with errors, and says why a font cannot be made", async () => {
    const contour = { ...one.glyphs.V.contours[0], closed: false };
    const view = await open({ ...one, glyphs: { ...one.glyphs, V: { ...one.glyphs.V, contours: [contour] } } });
    dialogs.answers.push(false);
    await view.press("Export…");
    await waitExport(view);
    assert.match(dialogs.shown[0], /^The Font Has 1 Critical Problem\n/);
    assert.equal(save.asked.length, 0);
    save.answer = join("missing", "Font.otf");
    await view.press("Export…");
    await waitExport(view);
    assert.match(dialogs.shown.at(-1), /^The Font Could Not Be Exported\n\nThe folder is gone/);
    assert.match(view.text(), /Not exported/);
  });

  it("uses Explorer wording and verbatim /select quoting on Windows, and hides the option in browsers", async () => {
    const origCepNode = globalThis.cep_node;
    try {
      globalThis.cep_node = {
        require: (id) => {
          if (id === "child_process") return { execFile: (...command) => revealed.push(command) };
          if (id === "os") return { ...require("os"), platform: () => "win32" };
          return require(id);
        },
      };
      const winView = await open(one);
      assert.ok(winView.field("Show in Explorer When Done"));
      await winView.press("Export…");
      await waitExport(winView);
      assert.equal(revealed.length, 1);
      assert.equal(revealed[0][0], "explorer.exe");
      assert.match(revealed[0][1][0], /^\/select,".*MyFont-Regular\.otf"$/);
      assert.deepEqual(revealed[0][2], { windowsVerbatimArguments: true });
      await winView.close();
      shown = null;

      delete globalThis.cep_node;
      const webView = await open(one);
      assert.throws(() => webView.field(/Show in .* When Done/));
    } finally {
      globalThis.cep_node = origCepNode;
    }
  });

  it("shows actionable compiler notes on export and stays quiet when the font is clean", async () => {
    dialogs.shown.length = 0;
    const cleanView = await open(one);
    save.answer = "Clean.otf";
    await cleanView.press("Export…");
    await waitExport(cleanView);
    assert.equal(dialogs.shown.length, 0);
    await cleanView.close();
    shown = null;

    const withIssues = {
      ...one,
      glyphs: { ...one.glyphs, Zed: { ...one.glyphs.A, name: "Zed", unicode: 0x0041, character: "A" } },
      features: [
        ...one.features,
        { tag: "ss01", title: "Stylistic Set 1", enabled: true, autoGenerate: false, code: "sub A by A.missing;\nsub V by V.nope;" },
      ],
    };
    const issueView = await open(withIssues);
    save.answer = "Issues.otf";
    await issueView.press("Export…");
    await waitExport(issueView);
    assert.equal(dialogs.shown.length, 1);
    assert.match(dialogs.shown[0], /^"Issues\.otf" Was Exported with Notes\n/);
    assert.match(dialogs.shown[0], /A\.missing/);
    assert.match(dialogs.shown[0], /V\.nope/);
    assert.match(dialogs.shown[0], /U\+0041/);
    assert.match(dialogs.shown[0], /line \d+:/);
    await issueView.close();
    shown = null;

    dialogs.shown.length = 0;
    const noKernView = await open(withIssues);
    await noKernView.pressOn(noKernView.field("Include Kerning and Marks"));
    save.answer = "NoKern.otf";
    await noKernView.press("Export…");
    await waitExport(noKernView);
    assert.equal(dialogs.shown.length, 1);
    assert.ok(!/line \d+:/.test(dialogs.shown[0]), `unexpected line number: ${dialogs.shown[0]}`);
  });

  it("keeps the previous file intact on disk-full or in-use errors during export", async () => {
    const origCepNode = globalThis.cep_node;
    const realFs = require("node:fs");
    const target = join(folder, "Atomic.glyphs");
    const original = "x".repeat(2549);
    writeFileSync(target, original);
    try {
      globalThis.cep_node = {
        require: (id) => {
          if (id === "fs") {
            return {
              ...realFs,
              writeFileSync: (file, data, opts) => {
                realFs.writeFileSync(file, typeof data === "string" ? data.slice(0, 100) : data.subarray(0, 100), opts);
                throw Object.assign(new Error("no space"), { code: "ENOSPC" });
              },
            };
          }
          if (id === "child_process") return { execFile: (...command) => revealed.push(command) };
          return require(id);
        },
      };
      const fullView = await open(one);
      await fullView.choose("OpenType (.otf)", "Glyphs, FontLab (.glyphs)");
      save.answer = "Atomic.glyphs";
      dialogs.shown.length = 0;
      await fullView.press("Export…");
      await waitExport(fullView);
      assert.equal(readFileSync(target, "utf8"), original);
      assert.ok(!readdirSync(folder).some((name) => name.endsWith(".new")));
      assert.match(dialogs.shown[0], /The disk is full/);
      await fullView.close();
      shown = null;

      globalThis.cep_node = {
        require: (id) => {
          if (id === "fs") {
            return {
              ...realFs,
              renameSync: () => {
                throw Object.assign(new Error("locked"), { code: "EPERM" });
              },
            };
          }
          if (id === "child_process") return { execFile: (...command) => revealed.push(command) };
          return require(id);
        },
      };
      const busyView = await open(one);
      await busyView.choose("OpenType (.otf)", "Glyphs, FontLab (.glyphs)");
      save.answer = "Atomic.glyphs";
      dialogs.shown.length = 0;
      await busyView.press("Export…");
      await waitExport(busyView);
      assert.equal(readFileSync(target, "utf8"), original);
      assert.ok(!readdirSync(folder).some((name) => name.endsWith(".new")));
      assert.match(dialogs.shown[0], /open in another program/);
    } finally {
      globalThis.cep_node = origCepNode;
    }
  });

  it("removes stale glyphs from Ductus UFO exports and reports leftover release files", async () => {
    const ufoTarget = join(folder, "CleanUfo");
    const ufoGlyphsDir = join(ufoTarget, "My_Font-Regular.ufo", "glyphs");
    mkdirSync(ufoGlyphsDir, { recursive: true });
    writeFileSync(join(ufoTarget, "My_Font-Regular.ufo", "metainfo.plist"), "<plist><dict><key>creator</key><string>com.artofufuk.ductus</string></dict></plist>");
    const staleGlif = join(ufoGlyphsDir, "OldGlyph.glif");
    writeFileSync(staleGlif, "<glyph name='OldGlyph'/>");
    const ufoView = await open(one);
    await ufoView.choose("OpenType (.otf)", "RoboFont, FontForge (.ufo)");
    save.answer = "CleanUfo";
    await ufoView.press("Export…");
    await waitExport(ufoView);
    assert.ok(!existsSync(staleGlif), "expected stale Ductus UFO glif to be removed");
    await ufoView.close();
    shown = null;

    const foreignTarget = join(folder, "ForeignUfo");
    const foreignGlyphsDir = join(foreignTarget, "My_Font-Regular.ufo", "glyphs");
    mkdirSync(foreignGlyphsDir, { recursive: true });
    writeFileSync(join(foreignTarget, "My_Font-Regular.ufo", "metainfo.plist"), "<plist><dict><key>creator</key><string>org.robofont</string></dict></plist>");
    const foreignStale = join(foreignGlyphsDir, "OldGlyph.glif");
    writeFileSync(foreignStale, "<glyph name='OldGlyph'/>");
    const foreignView = await open(one);
    await foreignView.choose("OpenType (.otf)", "RoboFont, FontForge (.ufo)");
    save.answer = "ForeignUfo";
    await foreignView.press("Export…");
    await waitExport(foreignView);
    assert.ok(existsSync(foreignStale), "expected foreign UFO glif to be kept");
    await foreignView.close();
    shown = null;

    const bundleTarget = join(folder, "LeftoverBundle");
    mkdirSync(join(bundleTarget, "fonts"), { recursive: true });
    writeFileSync(join(bundleTarget, "fonts", "Old-Regular.ttf"), "old");
    dialogs.shown.length = 0;
    const bundleView = await open(one);
    await bundleView.choose("OpenType (.otf)", "OpenType, TrueType and Web Font");
    save.answer = "LeftoverBundle";
    await bundleView.press("Export…");
    await waitExport(bundleView);
    assert.ok(dialogs.shown.some((msg) => msg.includes("Old-Regular.ttf")));
  });

  it("keeps Escape and Enter inside an open format menu in the standalone export dialog", async () => {
    let closed = 0;
    const origCep = globalThis.__adobe_cep__;
    globalThis.__adobe_cep__ = {
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      getHostEnvironment: () => "{}",
      evalScript() {},
      ...origCep,
      closeExtension: () => closed++,
    };
    try {
      const view = await open(one, { standalone: true });
      const trigger = view.button("OpenType (.otf)");
      trigger.focus();
      await view.key("ArrowDown");
      assert.equal(trigger.getAttribute("aria-expanded"), "true");
      await view.key("Escape");
      assert.equal(trigger.getAttribute("aria-expanded"), "false");
      assert.equal(closed, 0);

      await view.key("ArrowDown");
      await view.key("ArrowDown");
      await view.key("Enter");
      assert.equal(trigger.getAttribute("aria-expanded"), "false");
      assert.equal(save.asked.length, 0);
      assert.equal(trigger.textContent, "TrueType (.ttf)");
    } finally {
      globalThis.__adobe_cep__ = origCep;
    }
  });

  it("removes no glyphs from a UFO that does not say who made it, or that says it of something else", async () => {
    for (const [name, metainfo] of [["Nameless", null], ["Mentioned", "<plist><dict><key>creator</key><string>org.robofont</string><key>note</key><string>com.artofufuk.ductus</string></dict></plist>"]]) {
      const ufo = join(folder, name, "My_Font-Regular.ufo");
      mkdirSync(join(ufo, "glyphs"), { recursive: true });
      if (metainfo) writeFileSync(join(ufo, "metainfo.plist"), metainfo);
      const drawn = join(ufo, "glyphs", "Drawn_.glif");
      writeFileSync(drawn, "<glyph name='Drawn'/>");
      const view = await open(one);
      await view.choose("OpenType (.otf)", "RoboFont, FontForge (.ufo)");
      save.answer = name;
      await view.press("Export…");
      await waitExport(view);
      assert.ok(existsSync(drawn), name);
      await view.close();
      shown = null;
    }
  });

  it("does not mention what the Finder and the Explorer leave in a folder", async () => {
    mkdirSync(join(folder, "Shown", "fonts"), { recursive: true });
    for (const name of [".DS_Store", "Thumbs.db", "desktop.ini"]) writeFileSync(join(folder, "Shown", "fonts", name), "");
    const view = await open(one);
    await view.choose("OpenType (.otf)", "OpenType, TrueType and Web Font");
    save.answer = "Shown";
    await view.press("Export…");
    await waitExport(view);
    assert.deepEqual(dialogs.shown, []);
  });

  it("exports with Return after a format was chosen with the mouse", async () => {
    const view = await open(one, { standalone: true });
    await view.choose("OpenType (.otf)", "TrueType (.ttf)");
    save.answer = "Return.ttf";
    await view.key("Enter");
    await waitExport(view);
    assert.ok(existsSync(join(folder, "Return.ttf")));
  });

  it("tells about letters that were left out of a variable font", async () => {
    const broken = structuredClone(three);
    broken.glyphs.A.anchors = [{ name: "top", x: NaN, y: 700 }];
    const view = await open(broken);
    await view.choose("OpenType (.otf)", "Variable TrueType (.ttf)");
    save.answer = "Notes.ttf";
    await view.press("Export…");
    await waitExport(view);
    assert.match(dialogs.shown.join("\n"), /anchor 'top' has no position/);
  });

  it("cancels an export in progress and leaves existing files intact", async () => {
    const realSetTimeout = window.setTimeout;
    const queued = [];
    const flushTimers = async () => {
      while (queued.length > 0) {
        const fn = queued.shift();
        await actFlush(() => fn());
      }
    };
    const actFlush = async (fn) => {
      fn();
      await Promise.resolve();
    };
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 0) {
        queued.push(() => fn(...args));
        return queued.length;
      }
      return realSetTimeout(fn, ms, ...args);
    };
    try {
      const keepFile = join(folder, "KeepMe.otf");
      writeFileSync(keepFile, "existing-font");
      save.answer = "KeepMe.otf";
      const view = await open(one);
      await view.press("Export…");
      assert.ok(view.button("Cancel"));
      await view.press("Cancel");
      await flushTimers();
      await waitExport(view);
      assert.equal(readFileSync(keepFile, "utf8"), "existing-font");
      assert.match(view.text(), /Export cancelled/);
      await view.close();
      shown = null;

      const keepDir = join(folder, "KeepDir");
      mkdirSync(join(keepDir, "fonts"), { recursive: true });
      const keepInside = join(keepDir, "fonts", "Existing.otf");
      writeFileSync(keepInside, "keep-folder");
      save.answer = "KeepDir";
      const folderView = await open({ ...three, license: "OFL-1.1" });
      await folderView.choose("Regular", `All ${three.instances.length} Styles`);
      await folderView.press("Export…");
      assert.ok(folderView.button("Cancel"));
      await folderView.press("Cancel");
      await flushTimers();
      await waitExport(folderView);
      assert.equal(readFileSync(keepInside, "utf8"), "keep-folder");
      assert.match(folderView.text(), /Export cancelled/);
    } finally {
      window.setTimeout = realSetTimeout;
    }
  });

  it("finishes a folder of sources that is cancelled while its files are written", async () => {
    const letters = Array.from({ length: 200 }, (_, i) => `letter${i}`);
    const font = (width) => ({ ...one, glyphs: { ...one.glyphs, ...Object.fromEntries(letters.map((name) => [name, { ...one.glyphs.A, name, unicode: null, unicodes: [], advanceWidth: width }])) } });
    const widths = () => {
      const [ufo] = readdirSync(join(folder, "Half")).filter((name) => name.endsWith(".ufo"));
      const files = readdirSync(join(folder, "Half", ufo, "glyphs")).filter((name) => name.startsWith("letter"));
      assert.equal(files.length, letters.length);
      return new Set(files.map((name) => /<advance[^>]* width="(\d+)"/.exec(readFileSync(join(folder, "Half", ufo, "glyphs", name), "utf8"))[1]));
    };
    save.answer = "Half";
    for (const [width, isCancelled] of [[500, false], [600, true]]) {
      const view = await open(font(width));
      await view.choose("OpenType (.otf)", "RoboFont, FontForge (.ufo)");
      const wait = window.setTimeout;
      let pauses = 0;
      // The second pause is the first one between two files
      if (isCancelled) window.setTimeout = (fn, ms, ...args) => wait(ms === 0 && ++pauses === 2 ? () => void view.press("Cancel").then(fn) : fn, ms, ...args);
      try {
        await view.press("Export…");
        for (let i = 0; i < 40 && !/Exported|cancelled/.test(view.text()); i++) await view.settle(5);
      } finally {
        window.setTimeout = wait;
      }
      if (isCancelled) assert.ok(pauses > 1);
      assert.deepEqual([...widths()], [String(width)]);
      assert.match(view.text(), /Exported Half/);
      await view.close();
      shown = null;
    }
  });
});

describe("the pages of the export dialog", () => {
  const broken = { ...one, glyphs: { ...one.glyphs, V: { ...one.glyphs.V, contours: [{ ...one.glyphs.V.contours[0], closed: false }] }, e: { ...one.glyphs.e, contours: one.glyphs.e.contours.map(engine.reverseContour) } } };

  it("save names and credits in the font, which the file then has", async () => {
    const view = await open({ ...one, postscriptName: "MyFont-Regular" });
    await view.press("Metadata");
    assert.match(view.text(), /Style:Regular/);
    await view.fill("Family", "Kesit Şık");
    await view.fill("Version", "2.5");
    await view.fill("Designer", "Somebody");
    await view.fill("License", "OFL-1.1");
    const { familyName, postscriptName, versionMajor, versionMinor, designer, license } = view.font();
    assert.deepEqual([familyName, postscriptName, versionMajor, versionMinor, designer, license], ["Kesit Şık", "KesitSik-Regular", 2, 500, "Somebody", "OFL-1.1"]);
    await view.fill("Version", "two");
    assert.equal(view.field("Version").value, "2.500");
    assert.equal(view.font().versionMajor, 2);
    save.answer = "Named.otf";
    await view.press("Export…");
    await waitExport(view);
    const written = fontIn("Named.otf");
    assert.deepEqual([written.familyName, written.postscriptName, written.versionMajor, written.designer], ["Kesit Şık", "KesitSik-Regular", 2, "Somebody"]);
  });

  it("keep a name of somebody's own when the family gets another one", async () => {
    const view = await open({ ...one, postscriptName: "Own-Name" });
    await view.press("Metadata");
    await view.fill("Family", "Other");
    assert.equal(view.font().postscriptName, "Own-Name");
  });

  it("tell what is critical before what is not, and lead to the letter", async () => {
    const went = [];
    const view = await open(broken, { onShowGlyph: (name) => went.push(name) });
    await view.press(/^Checks/);
    const rows = view.rows().map((row) => row.textContent);
    assert.match(rows[0], /^CriticalVThe path is open/);
    assert.ok(rows.some((text) => /^Suggestione?The path runs the wrong way|^Suggestione/.test(text)), rows.join("|"));
    assert.equal(rows.findLastIndex((text) => text.startsWith("Critical")), rows.findIndex((text) => text.startsWith("Suggestion")) - 1);
    await view.pressOn(view.rows()[0]);
    assert.deepEqual(went, ["V"]);
    assert.equal(save.asked.length, 0);
  });

  it("leave out letters that are not in the font", async () => {
    const view = await open({ ...broken, glyphs: { ...broken.glyphs, V: { ...broken.glyphs.V, export: false } } });
    await view.press(/^Checks/);
    assert.ok(!view.rows().some((row) => row.textContent.startsWith("Critical")));
    assert.ok(view.rows().some((row) => /1 letter left out of the font/.test(row.textContent)));
  });

  it("do not crash on an out-of-range Unicode code point", async () => {
    const weird = { ...one, glyphs: { ...one.glyphs, bad: { ...one.glyphs.space, name: "bad", unicode: 0x110000, character: "bad" } } };
    const view = await open(weird);
    await view.press(/^Checks/);
    assert.ok(view.rows().length >= 0);
  });

  it("compiles hand-written kern feature code during export (#101)", async () => {
    const manual = {
      ...one,
      kerning: [],
      features: [
        ...one.features.filter((f) => f.tag !== "kern"),
        { tag: "kern", title: "Kerning", enabled: true, autoGenerate: false, code: "pos A V -120;" },
      ],
    };
    const view = await open(manual);
    save.answer = "ManualKern.otf";
    await view.press("Export…");
    await waitExport(view);
    const written = fontIn("ManualKern.otf");
    assert.equal(engine.getKerningValue(written, "A", "V").value, -120);
  });
});

describe("a font that is opened again", () => {
  const withFeature = (font) => ({
    ...font,
    kerningClasses: { left: { "@MMK_L_A": ["A", "Aacute"] }, right: { "@MMK_R_V": ["V"] } },
    kerning: [{ left: "@MMK_L_A", right: "@MMK_R_V", value: -44 }, { left: "A", right: "V", value: -60, exception: true }],
    glyphs: { ...font.glyphs, "A.ss01": { ...font.glyphs.A, name: "A.ss01", unicode: null, character: undefined, advanceWidth: 640 } },
    features: [...(font.features ?? []).filter(({ tag }) => tag !== "ss01"), { tag: "ss01", title: "Set 1", enabled: true, autoGenerate: false, code: "sub A by A.ss01;" }]
  });
  const code = (font) => JSON.stringify([font.features, font.rawFeaHeader]);

  for (const [label, file, isVariable] of [["TrueType (.ttf)", "r.ttf"], ["OpenType (.otf)", "r.otf"], ["Web Font (.woff2)", "r.woff2"], ["Variable TrueType (.ttf)", "v.ttf", true], ["Variable Web Font (.woff2)", "v.woff2", true]]) {
    it(`has its letters, metrics, kerning and features: ${label}`, async () => {
      const source = withFeature(isVariable ? three : one);
      const view = await open(source);
      if (label !== "OpenType (.otf)") await view.choose("OpenType (.otf)", label);
      save.answer = file;
      await view.press("Export…");
      await waitExport(view);
      const zlib = require("node:zlib");
      const written = engine.openFont(join(folder, file), { readBytes: (path) => new Uint8Array(readFileSync(path)), decompress: (data) => new Uint8Array(zlib.brotliDecompressSync(data)), brotliDecompress: (data) => new Uint8Array(zlib.brotliDecompressSync(data)) }).project;
      for (const name of ["A", "V", "O", "e", "Aacute"]) {
        assert.equal(written.glyphs[name].advanceWidth, source.glyphs[name].advanceWidth, name);
        assert.equal(written.glyphs[name].unicode, source.glyphs[name].unicode, name);
        const [before, after] = [source, written].map((font) => engine.contoursBounds(engine.decomposeGlyph(font, name)));
        for (const side of ["xMin", "yMin", "xMax", "yMax"]) assert.ok(Math.abs(before[side] - after[side]) <= 1, `${name} ${side}`);
      }
      const { unitsPerEm, ascender, descender, capHeight, xHeight } = source.metrics;
      assert.deepEqual([written.metrics.unitsPerEm, written.metrics.ascender, written.metrics.descender, written.metrics.capHeight, written.metrics.xHeight], [unitsPerEm, ascender, descender, capHeight, xHeight]);
      assert.deepEqual([engine.getKerningValue(written, "A", "V").value, engine.getKerningValue(written, "Aacute", "V").value], [-60, -44]);
      assert.match(code(written), /ss01/);
      assert.match(code(written), /sub A by A\.ss01/);
      assert.equal(written.axes.length, isVariable ? 2 : 0);
      if (isVariable) assert.equal(written.masters.length, 3);
    });
  }

  it("takes the place of the file that was there, whole, and Cancel leaves that alone", async () => {
    const path = join(folder, "again.otf");
    writeFileSync(path, "an older and much longer file ".repeat(5000));
    const view = await open(one);
    save.answer = null;
    await view.press("Export…");
    await waitExport(view);
    assert.ok(readFileSync(path, "utf8").startsWith("an older"));
    save.answer = "again.otf";
    await view.press("Export…");
    await waitExport(view);
    assert.equal(fontIn("again.otf").glyphs.A.advanceWidth, 600);
    assert.ok(readFileSync(path).length < 20000, "nothing is left of the longer file");
    assert.deepEqual(readdirSync(folder).filter((name) => name.includes("again") && name !== "again.otf"), []);
  });
});

describe("the export window of Illustrator", () => {
  afterEach(() => void delete window.__adobe_cep__);

  /** Presses Export where a window opens, or does not, and waits until the panel has looked. */
  async function press(t, opens) {
    delete window.__adobe_cep__;
    shown = await show(StudioShell, one);
    const asked = [];
    const said = [];
    window.__adobe_cep__ = {
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, getSystemPath: () => "",
      requestOpenExtension: (id) => (asked.push(id), opens(id)),
      evalScript(script, done) {
        const [, name, json] = /DuctusHost\.(\w+)\((.*)\)/s.exec(script) ?? [];
        if (name === "showAlert") said.push(JSON.parse(json).title);
        done?.(JSON.stringify({ ok: true, result: {} }));
      }
    };
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await shown.press("Export");
    await act(async () => t.mock.timers.tick(1));
    await act(async () => t.mock.timers.tick(9000));
    t.mock.timers.reset();
    return { asked: asked.filter((id) => id.endsWith(".export")), said };
  }

  it("says nothing when it opens and takes the font", async (t) => {
    let taken = null;
    const { asked, said } = await press(t, (id) => id.endsWith(".export") && (taken = takeOver()));
    assert.deepEqual([asked.length, said], [1, []]);
    assert.equal(taken.glyphs.A.advanceWidth, 600);
  });

  it("is missed when it does not open, or cannot", async (t) => {
    assert.deepEqual((await press(t, () => {})).said, ["The Export Window Did Not Open"]);
    assert.equal(takeOver(), null, "the font does not stay behind");
    await shown.close();
    assert.deepEqual((await press(t, () => { throw new Error("no"); })).said, ["The Export Window Did Not Open"]);
  });

  it("opens from the metadata as well", async () => {
    let pressed = 0;
    shown = await show(FeaturesView, one, { props: { onExport: () => pressed++ } });
    await shown.press("Export Font");
    assert.equal(pressed, 1);
    await shown.close();
    shown = await show(StudioShell, one);
    await shown.press("Metadata");
    await shown.settle(300);
    await shown.press("Export Font");
    await shown.settle(300);
    assert.ok(shown.all(".ai-dialog").length === 1);
  });
});

describe("sliced and cancellable exports", () => {
  const system = {
    fs: require("node:fs"),
    path: require("node:path"),
    os: require("node:os"),
    zlib: require("node:zlib"),
  };

  it("produces identical bytes between saveFile and saveFileInSlices across TTF, OTF, WOFF2, and hinted variable TTF", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_700_000_000_000 });
    try {
      const cases = [
        ["ttf", one],
        ["otf", one],
        ["woff2", one],
        ["variable", three],
      ];
      for (const [format, font] of cases) {
        const wanted = {
          name: `Match-${format}`,
          format,
          fonts: [font],
          options: { autohint: true, includeColor: true, includeKerningAndMarks: true, removeOverlaps: false, subset: undefined },
        };
        const directPath = join(folder, `direct-${format}.bin`);
        const slicedPath = join(folder, `sliced-${format}.bin`);
        saveMod.saveFile(system, directPath, wanted);
        await saveMod.saveFileInSlices(system, slicedPath, wanted);
        assert.deepEqual(readFileSync(slicedPath), readFileSync(directPath), `byte mismatch for ${format}`);
      }
    } finally {
      t.mock.timers.reset();
    }
  });

  it("leaves existing files and folders untouched when cancelled mid-export", async () => {
    const existingFile = join(folder, "keep-me.ttf");
    const sentinel = Buffer.from("ORIGINAL-FONT-DATA");
    writeFileSync(existingFile, sentinel);
    const fileController = new AbortController();
    const wantedFile = {
      name: "CancelFile",
      format: "ttf",
      fonts: [one],
      options: { autohint: true, includeColor: true, includeKerningAndMarks: true, removeOverlaps: false, subset: undefined },
    };
    await assert.rejects(
      saveMod.saveFileInSlices(system, existingFile, wantedFile, {
        signal: fileController.signal,
        onProgress: () => fileController.abort(),
      }),
      saveMod.ExportCancelledError
    );
    assert.deepEqual(readFileSync(existingFile), sentinel);

    const existingFolder = join(folder, "keep-folder");
    mkdirSync(join(existingFolder, "fonts"), { recursive: true });
    const existingInFolder = join(existingFolder, "fonts", "old.otf");
    writeFileSync(existingInFolder, sentinel);
    const folderController = new AbortController();
    const wantedFolder = {
      name: "CancelFolder",
      format: "otf",
      fonts: [one, { ...one, styleName: "Bold", postscriptName: "MyFont-Bold" }],
      options: { autohint: false, includeColor: true, includeKerningAndMarks: true, removeOverlaps: false, subset: undefined },
    };
    await assert.rejects(
      saveMod.saveFolderInSlices(system, existingFolder, wantedFolder, {
        signal: folderController.signal,
        onProgress: () => folderController.abort(),
      }),
      saveMod.ExportCancelledError
    );
    assert.deepEqual(readFileSync(existingInFolder), sentinel);
    assert.deepEqual(readdirSync(join(existingFolder, "fonts")), ["old.otf"]);
  });
});

describe("font collection picker", () => {
  it("reads a TTC file only once and opens the font chosen by the user", async () => {
    const f0 = new Map(compiler.readSfntTables(compiler.compileTTF({ ...one, familyName: "MenuFam", styleName: "Regular" }).bytes).tables.map(({ tag, data }) => [tag, data]));
    const f1 = new Map(compiler.readSfntTables(compiler.compileTTF({ ...one, familyName: "MenuFam", styleName: "Bold" }).bytes).tables.map(({ tag, data }) => [tag, data]));
    const fonts = [f0, f1];
    let cursor = 12 + fonts.length * 4;
    const dirs = fonts.map((f) => { const d = cursor; cursor += 12 + f.size * 16; return d; });
    const offs = new Map();
    for (const f of fonts) for (const d of f.values()) if (!offs.has(d)) { offs.set(d, cursor); cursor += (d.length + 3) & ~3; }
    const ttc = new Uint8Array(cursor);
    const dv = new DataView(ttc.buffer);
    ttc.set([0x74, 0x74, 0x63, 0x66], 0);
    dv.setUint32(4, 0x00010000);
    dv.setUint32(8, 2);
    fonts.forEach((f, i) => {
      dv.setUint32(12 + i * 4, dirs[i]);
      dv.setUint32(dirs[i], 0x00010000);
      dv.setUint16(dirs[i] + 4, f.size);
      let e = dirs[i] + 12;
      for (const [tag, d] of [...f.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        ttc.set([tag.charCodeAt(0), tag.charCodeAt(1), tag.charCodeAt(2), tag.charCodeAt(3)], e);
        dv.setUint32(e + 8, offs.get(d));
        dv.setUint32(e + 12, d.length);
        e += 16;
      }
    });
    for (const [d, o] of offs) ttc.set(d, o);
    const ttcPath = join(folder, "menu.ttc");
    writeFileSync(ttcPath, ttc);

    let readCount = 0;
    let chosenFaces = null;
    const opened = await pickFontFromPath(
      ttcPath,
      {
        readText: () => "",
        readBytes: (p) => { readCount++; return new Uint8Array(readFileSync(p)); },
        list: () => [],
      },
      () => true,
      async (_name, faces) => {
        chosenFaces = faces;
        return 1;
      }
    );
    assert.equal(readCount, 1);
    assert.equal(chosenFaces.length, 2);
    assert.equal(opened.project.styleName, "Bold");

    let pickedIndex = undefined;
    const dialogView = await show(CollectionPickerDialog, one, {
      props: { fileName: "menu.ttc", faces: chosenFaces, onChoose: (idx) => { pickedIndex = idx; } },
    });
    assert.match(dialogView.text(), /MenuFam Bold/);
    await dialogView.press("Open");
    assert.equal(pickedIndex, 0);
    await dialogView.close();
    shown = null;
  });
});
