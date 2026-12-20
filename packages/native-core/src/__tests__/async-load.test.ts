// Runs in its own process (node --test isolates files). Simulates Chromium's
// main thread, which refuses synchronous compilation of modules over 4 KB.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const wasm = (globalThis as unknown as { WebAssembly: { Module: new (bytes: Uint8Array) => object } }).WebAssembly;
const RealModule = wasm.Module;
let refused = 0;
wasm.Module = function RestrictedModule(bytes: Uint8Array) {
  if (bytes.byteLength > 4096) {
    refused++;
    throw new RangeError("WebAssembly.Compile is disallowed on the main thread, if the buffer size is larger than 4KB.");
  }
  return new RealModule(bytes);
} as unknown as typeof wasm.Module;

describe("native core on a thread that refuses synchronous compilation", () => {
  it("falls back to TypeScript first and to native once the background load completes", async () => {
    const core = await import("../index.js");
    const contours = [
      {
        closed: true,
        nodes: [
          { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0, degree: 1 as const },
          { x: 10, y: 0, inX: 10, inY: 0, outX: 10, outY: 0, degree: 1 as const },
          { x: 10, y: 10, inX: 10, inY: 10, outX: 10, outY: 10, degree: 1 as const },
        ],
      },
    ];
    core.preloadNativeCore();
    assert.equal(refused, 1);
    assert.equal(core.nativeCoreStatus().state, "loading");
    assert.equal(core.buildSimpleGlyph(contours, 1), null);
    assert.equal(await core.initNativeCore(), true);
    assert.equal(core.nativeCoreStatus().state, "ready");
    assert.ok(core.buildSimpleGlyph(contours, 1));
    assert.equal(refused, 1);
  });
});
