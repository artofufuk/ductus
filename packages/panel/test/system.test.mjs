/** System file dialogs preserve Windows UNC paths while normalizing drive and POSIX URIs. */
import assert from "node:assert/strict";
import * as files from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

let dialogAnswer = "";
globalThis.window = Object.assign(globalThis, {
  cep: {
    fs: {
      showOpenDialogEx: () => ({ err: 0, data: dialogAnswer }),
      showSaveDialogEx: () => ({ err: 0, data: dialogAnswer }),
    },
  },
});

const [{ askWhatToOpen, askWhereToSave, fontFiles }, { openFont }] = await loadModules("/src/lib/system.ts", "@ductus/font-engine");

describe("dialog path normalization", () => {
  it("preserves UNC hosts and normalizes local file URIs", () => {
    const cases = [
      ["file://server/share/My%20Font.ttf", "//server/share/My Font.ttf"],
      ["file:////server/share/Font.ttf", "//server/share/Font.ttf"],
      ["file:///C:/Users/Font%20A.ttf", "C:/Users/Font A.ttf"],
      ["file://C:/Fonts/A.ttf", "C:/Fonts/A.ttf"],
      ["file://D:/100%.ttf", "D:/100%.ttf"],
      ["file://localhost/C:/Fonts/A.ttf", "C:/Fonts/A.ttf"],
      ["file:///Users/me/Font.ttf", "/Users/me/Font.ttf"],
      ["\\\\server\\share\\Font.ttf", "\\\\server\\share\\Font.ttf"],
      [["file://fileserver/fonts/Test.otf"], "//fileserver/fonts/Test.otf"],
      ["", null],
      [[], null],
    ];
    for (const [raw, expected] of cases) {
      dialogAnswer = raw;
      assert.equal(askWhatToOpen("Open", "", ["ttf"]), expected, JSON.stringify(raw));
      assert.equal(askWhereToSave("", "Font", "ttf"), expected, JSON.stringify(raw));
    }
  });
});

describe("fonts from disk", () => {
  it("reads nothing that a source links to elsewhere", { skip: process.platform === "win32" }, () => {
    const folder = files.mkdtempSync(join(tmpdir(), "ductus-linked-"));
    try {
      const ufo = join(folder, "Font.ufo");
      files.mkdirSync(join(ufo, "glyphs"), { recursive: true });
      files.writeFileSync(join(ufo, "glyphs", "a.glif"), '<glyph name="a" format="2"><advance width="500"/><unicode hex="0061"/></glyph>');
      files.writeFileSync(join(folder, "diary.txt"), "my secret");
      files.symlinkSync("../diary.txt", join(ufo, "features.fea"));
      files.symlinkSync("..", join(ufo, "circle"));
      const { project, warnings } = openFont(ufo, fontFiles({ fs: files, zlib: null }));
      assert.equal(project.glyphs.a.advanceWidth, 500);
      assert.doesNotMatch(JSON.stringify(project), /my secret/);
      assert.match(warnings.join("\n"), /links to something outside of 'Font\.ufo': circle, features\.fea/);
    } finally {
      files.rmSync(folder, { recursive: true });
    }
  });
});
