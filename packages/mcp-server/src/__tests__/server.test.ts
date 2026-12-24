import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { IllustratorDrawing, IllustratorPathPoint } from "@ductus/shared";
import { WebSocket } from "ws";
import { IllustratorBridge } from "../bridge.js";
import { createServer } from "../server.js";

const PORT = 47899;

/** A 100 by 200 square with its corners in Illustrator's order. */
const drawing: IllustratorDrawing = {
  origin: [0, 0],
  unitsPerPoint: 1,
  yDown: false,
  paths: [
    {
      closed: true,
      pathPoints: [[0, 0], [0, 200], [100, 200], [100, 0]].map(([x, y]): IllustratorPathPoint => ({
        anchor: [x, y],
        leftDirection: [x, y],
        rightDirection: [x, y],
        pointType: "corner",
      })),
    },
  ],
};

describe("MCP server", () => {
  const client = new Client({ name: "test", version: "1" });
  const bridge = new IllustratorBridge(PORT);
  let directory = "";
  let panel: WebSocket | undefined;

  /** What a tool answers, and whether it failed. */
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { content, isError = false } = await client.callTool({ name, arguments: args });
    return { text: (content as { text: string }[])[0].text, isError };
  };
  const callJson = async (name: string, args: Record<string, unknown> = {}) => {
    const { text, isError } = await call(name, args);
    assert.equal(isError, false, text);
    return JSON.parse(text);
  };

  before(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-mcp-"));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer(bridge, "1.2.3").connect(serverSide);
    await client.connect(clientSide);
  });
  after(async () => {
    panel?.close();
    await bridge.close();
    await client.close();
    await fs.rm(directory, { recursive: true, force: true });
  });

  it("gives its version and a description of every tool", async () => {
    assert.equal(client.getServerVersion()?.version, "1.2.3");
    const { tools } = await client.listTools();
    assert.equal(tools.length, 16);
    for (const { name, description } of tools) assert.ok(description, name);
  });

  it("says that the panel is not connected", async () => {
    const status = await callJson("illustrator_status");
    assert.equal(status.connected, false);
    assert.match(status.note, /not connected/);
    const { text, isError } = await call("illustrator_pull_selection", { glyphName: "H" });
    assert.ok(isError);
    assert.match(text, /not connected/);
  });

  it("pulls a drawing from the panel into a glyph", async () => {
    await bridge.listen();
    panel = new WebSocket(`ws://127.0.0.1:${PORT}`);
    panel.on("message", (raw) => {
      const { id, method } = JSON.parse(raw.toString());
      panel?.send("not a response");
      const answer = method === "illustrator.pullSelection" ? { ok: true, result: drawing } : { ok: false, error: "no document" };
      panel?.send(JSON.stringify({ id, ...answer }));
    });
    await new Promise((resolve) => panel?.once("open", resolve));

    assert.equal((await callJson("illustrator_status")).note, "no document");
    assert.equal((await callJson("illustrator_pull_selection", { glyphName: "H", unicode: 0x48 })).contours, 1);
    const project = await callJson("studio_get_project");
    assert.deepEqual(project.glyphNames, ["H"]);
  });

  it("changes metrics, kerning and features", async () => {
    await callJson("studio_set_metrics", { glyphName: "H", lsb: 40, rsb: 60 });
    const { layer } = await callJson("studio_interpolate", { glyphName: "H", location: { wght: 400 } });
    assert.equal(layer.advanceWidth, 200);
    assert.equal((await callJson("studio_set_kerning", { left: "H", right: "H", value: -20 })).totalPairs, 1);
    assert.match((await call("studio_generate_features")).text, /pos H H -20;/);
    assert.deepEqual((await callJson("studio_audit_project", { glyphName: "H" })).diagnostics, []);
  });

  it("fails with a message for a glyph that does not exist", async () => {
    for (const tool of ["studio_audit_project", "studio_fix_outline"]) {
      assert.deepEqual(await call(tool, { glyphName: "nope" }), { text: "Glyph 'nope' not found.", isError: true });
    }
  });

  it("writes fonts and sources, and reads the sources back", async () => {
    const outputPath = path.join(directory, "fonts/H.ttf");
    const { byteLength } = await callJson("studio_compile_ttf", { outputPath });
    assert.equal((await fs.stat(outputPath)).size, byteLength);

    const formats = await callJson("studio_compile_all", { outputDir: directory, formats: ["otf", "woff2", "ufo"] });
    assert.deepEqual(formats.map(({ ok, compiler }: { ok: boolean; compiler: string }) => [ok, compiler]), [
      [true, "ductus"],
      [true, "ductus"],
      [true, "ufo"],
    ]);
    const { ufoDirs } = await callJson("studio_export_ufo", { outputDir: directory });
    assert.equal((await callJson("studio_open_ufo", { ufoDir: ufoDirs[0] })).glyphCount, 1);
  });
});
