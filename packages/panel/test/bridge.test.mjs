/** Discovery of MCP bridge servers from files and environment variables. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const [{ bridgeTargets, connectMcpBridge }] = await loadModules("/src/lib/bridge.ts");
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

describe("the connection to the MCP server", () => {
  const opened = [];
  /** As much of a WebSocket as the panel uses. */
  class Socket {
    static OPEN = 1;
    readyState = 1;
    sent = [];

    constructor(url, protocols) {
      opened.push(Object.assign(this, { url, protocols }));
    }

    send(text) {
      this.sent.push(JSON.parse(text));
    }

    close() {}

    async ask(method, params) {
      await this.onmessage({ data: JSON.stringify({ id: method, method, params }) });
      return this.sent.pop();
    }
  }
  let end = () => {};
  const connect = (env) => {
    Object.assign(process.env, env);
    end = connectMcpBridge({ getProject: () => ({}), setProject() {}, drawFont: async (font, names) => [font.familyName, names], onStatusChange() {} });
    return opened.at(-1);
  };

  before(() => {
    const require = createRequire(import.meta.url);
    globalThis.WebSocket = Socket;
    globalThis.window = Object.assign(globalThis, { cep_node: { require } });
  });
  afterEach(() => {
    end();
    delete process.env.DUCTUS_WS_PORT;
    delete process.env.DUCTUS_WS_TOKEN;
  });

  it("does not put the token into the address", () => {
    const { url, protocols } = connect({ DUCTUS_WS_PORT: "49999", DUCTUS_WS_TOKEN: "se cret(1)" });
    assert.equal(url, "ws://127.0.0.1:49999");
    assert.deepEqual(protocols, ["ductus", "ductus.token.se%20cret%281%29"]);
    end();
    // A server of 0.3.1 has none, and a browser would break off when it is asked for a protocol
    assert.equal(connect({ DUCTUS_WS_PORT: "49998", DUCTUS_WS_TOKEN: "" }).protocols, undefined);
  });

  it("does not close recursively when closing a failed connection reports another error", () => {
    const socket = connect({ DUCTUS_WS_PORT: "49999" });
    let calls = 0;
    socket.close = () => {
      if (++calls === 1) socket.onerror?.();
    };
    socket.onerror();
    assert.equal(calls, 1);
  });

  it("takes a font in parts, but no more than one can have", async () => {
    const socket = connect({ DUCTUS_WS_PORT: "49999", DUCTUS_WS_TOKEN: "t" });
    const start = async () => (await socket.ask("panel.drawFontStart")).result.id;
    const whole = JSON.stringify({ schemaVersion: "1.0", familyName: "Test", metrics: {}, glyphs: {} });
    const id = await start();
    assert.ok((await socket.ask("panel.drawFontPart", { id, part: whole })).ok);
    assert.deepEqual((await socket.ask("panel.drawFontFinish", { id, glyphNames: ["A"] })).result, ["Test", ["A"]]);

    const endless = await start();
    for (let i = 0; i < 4096; i++) assert.ok((await socket.ask("panel.drawFontPart", { id: endless, part: "[]" })).ok);
    assert.match((await socket.ask("panel.drawFontPart", { id: endless, part: "[]" })).error, /too large/);
    assert.match((await socket.ask("panel.drawFontFinish", { id: endless })).error, /Invalid font finish/);
  });
});
