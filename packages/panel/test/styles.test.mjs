/** Rules of the stylesheets that would reach further than they are meant to. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const folder = new URL("../src/styles/", import.meta.url);

describe("the stylesheets", () => {
  it("size a picture and not the icons of the fields beside it", () => {
    const wide = readdirSync(folder).flatMap((file) => {
      const css = readFileSync(new URL(file, folder), "utf8").replace(/\/\*[^]*?\*\//g, "").replace(/url\([^)]*\)/g, "");
      return [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(([, selectors]) => selectors.split(",").map((own) => own.trim()).filter((own) => /[^>\s]\s+svg$/.test(own)).map((own) => `${file}: ${own}`));
    });
    assert.deepEqual(wide, []);
  });
});
