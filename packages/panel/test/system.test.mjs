/** System file dialogs preserve Windows UNC paths while normalizing drive and POSIX URIs. */
import assert from "node:assert/strict";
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

const [{ askWhatToOpen, askWhereToSave }] = await loadModules("/src/lib/system.ts");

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
