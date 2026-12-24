/** The main entry point stays free of Node built-ins, so it runs in the panel. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";

describe("pure bundle isolation", () => {
  it("dist/index.js and every module it loads contain zero node: imports", async () => {
    const pending = [path.resolve(import.meta.dirname, "../index.js")];
    const seen = new Set(pending);
    for (const file of pending) {
      const source = await fs.readFile(file, "utf8");
      for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?["']([^"']+)["']/g)) {
        assert.ok(!specifier.startsWith("node:"), `${file} must not import ${specifier}`);
        const imported = path.resolve(path.dirname(file), specifier);
        if (!specifier.startsWith(".") || seen.has(imported)) continue;
        seen.add(imported);
        pending.push(imported);
      }
    }
    assert.ok(seen.size > 20, `only ${seen.size} modules found`);
  });
});
