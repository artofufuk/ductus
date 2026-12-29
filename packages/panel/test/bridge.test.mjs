/** Discovery of MCP bridge servers from files and environment variables. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const [{ bridgeTargets }] = await loadModules("/src/lib/bridge.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ductus-bridge-panel-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("MCP bridge discovery", () => {
  it("falls back to 47831 when no discovery files exist", () => {
    assert.deepEqual(bridgeTargets(fs, path, path.join(dir, "missing"), 47831, {}), [{ port: 47831 }]);
  });

  it("sorts discovery files newest first and ignores corrupt ones", () => {
    fs.writeFileSync(path.join(dir, "bridge-1.json"), JSON.stringify({ port: 51001, token: "old", startedAt: 100 }));
    fs.writeFileSync(path.join(dir, "bridge-2.json"), JSON.stringify({ port: 51002, token: "new", startedAt: 200 }));
    fs.writeFileSync(path.join(dir, "bridge-bad.json"), "{broken");
    fs.writeFileSync(path.join(dir, "other.json"), JSON.stringify({ port: 59999, token: "skip", startedAt: 999 }));
    assert.deepEqual(bridgeTargets(fs, path, dir, 47831, {}), [
      { port: 51002, token: "new" },
      { port: 51001, token: "old" },
      { port: 47831 },
    ]);
  });

  it("prefers DUCTUS_WS_PORT and DUCTUS_WS_TOKEN overrides over files", () => {
    assert.deepEqual(bridgeTargets(fs, path, dir, 47831, { DUCTUS_WS_PORT: "49999", DUCTUS_WS_TOKEN: "secret" }), [
      { port: 49999, token: "secret" },
      { port: 51002, token: "new" },
      { port: 51001, token: "old" },
    ]);
  });
});
