/** FontParts.save stops sending dead batches as soon as the host answers "again". */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const require = createRequire(import.meta.url);
const bufferMod = require("node:buffer");
// Skip compression so test payloads reliably span multiple 1 MB ExtendScript batches quickly.
const rawZlib = {
  deflateRawSync: (text) => bufferMod.Buffer.from(text, "utf8"),
  inflateRawSync: (buf) => buf,
};
globalThis.window = Object.assign(globalThis, {
  cep_node: { require: (id) => (id === "zlib" ? rawZlib : require(`node:${id}`)) },
});

const [{ FontParts }, { createBlankProject }] = await loadModules("/src/lib/font-data.ts", "/src/state/project-store.tsx");

function makeLargeGlyphProject(notePrefix) {
  const blank = createBlankProject();
  const glyphs = { ...blank.glyphs };
  // ~2,100 glyphs spread across multiple parts; give each glyph a distinct note so each part is > 700 KB uncompressed.
  for (let i = 0; i < 300; i++) {
    const name = `g${i}`;
    glyphs[name] = {
      name,
      unicode: null,
      status: "draft",
      advanceWidth: 500,
      contours: [],
      anchors: [{ name: `${notePrefix}${"x".repeat(4000)}`, x: 100, y: 500 }],
      components: [],
    };
  }
  return { ...blank, description: "d".repeat(900_000), glyphs };
}

describe("FontParts.save", () => {
  it("breaks out of an incremental round immediately when the host answers again", async () => {
    const parts = new FontParts();
    const initial = makeLargeGlyphProject("a");
    const initCalls = [];
    const saved = await parts.save(
      initial,
      async (opts) => {
        initCalls.push(opts);
        return opts.isLast ? "written" : "staged";
      },
      async () => {}
    );
    assert.equal(saved, true);
    assert.ok(initCalls.length >= 2, `expected multi-batch save, got ${initCalls.length}`);

    // Change both head (description) and glyph parts so the incremental round needs >= 3 batches.
    const updated = makeLargeGlyphProject("b");
    updated.description = "e".repeat(1_200_000);
    const updatedWithExtra = {
      ...updated,
      glyphs: {
        ...updated.glyphs,
        ...Object.fromEntries(
          Array.from({ length: 200 }, (_, i) => [
            `h${i}`,
            {
              name: `h${i}`,
              unicode: null,
              status: "draft",
              advanceWidth: 600,
              contours: [],
              anchors: [{ name: `z${"y".repeat(4000)}`, x: 50, y: 600 }],
              components: [],
            },
          ])
        ),
      },
    };
    const calls = [];
    const ok = await parts.save(
      updatedWithExtra,
      async (opts) => {
        calls.push({ from: opts.from, stamp: opts.stamp, isFirst: opts.isFirst, isLast: opts.isLast });
        if (opts.from !== null) return "again";
        return opts.isLast ? "written" : "staged";
      },
      async () => {}
    );
    assert.equal(ok, true);
    const incrementalCalls = calls.filter((c) => c.from !== null);
    const fullCalls = calls.filter((c) => c.from === null);
    assert.equal(incrementalCalls.length, 1);
    assert.equal(incrementalCalls[0].isFirst, true);
    assert.equal(incrementalCalls[0].isLast, false);
    assert.ok(fullCalls.length >= 3, `expected >= 3 batches in full retry, got ${fullCalls.length}`);
  });

  it("stops immediately and returns false when the full retry also answers again", async () => {
    const parts = new FontParts();
    const project = makeLargeGlyphProject("a");
    project.description = "e".repeat(1_200_000);
    const calls = [];
    const ok = await parts.save(
      project,
      async (opts) => {
        calls.push(opts);
        return "again";
      },
      async () => {}
    );
    assert.equal(ok, false);
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0].stamp, calls[1].stamp);
    for (const call of calls) {
      assert.equal(call.isFirst, true);
      assert.equal(call.isLast, false);
    }
  });
});
