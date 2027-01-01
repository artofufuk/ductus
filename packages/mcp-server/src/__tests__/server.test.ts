import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { packProject, unpackProject } from "@ductus/font-engine";
import { compileStaticFont } from "@ductus/font-engine/node";
import { bridgeProtocols, FontTransfer, type FontProject, type IllustratorDrawing, type IllustratorPathPoint } from "@ductus/shared";
import { WebSocket, type ClientOptions } from "ws";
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

/** A panel that knows the token. */
const connect = (bridge: IllustratorBridge, options: ClientOptions = {}) => new WebSocket(`ws://127.0.0.1:${bridge.port}`, bridgeProtocols(bridge.token), options);
const refusalOf = async (socket: WebSocket) => String((await once(socket, "error"))[0]);
async function until(isSo: () => boolean): Promise<void> {
  while (!isSo()) await new Promise((resolve) => setTimeout(resolve, 5));
}
/** Answers every call of the server with this. */
const answerWith = (socket: WebSocket, answer: object) => socket.on("message", (raw) => socket.send(JSON.stringify({ id: JSON.parse(raw.toString()).id, ...answer })));

describe("MCP server", () => {
  const client = new Client({ name: "test", version: "1" });
  const bridge = new IllustratorBridge(PORT, 0, undefined, null);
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
    assert.equal(tools.length, 29);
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
    panel = connect(bridge);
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

  it("designs a font from nothing, and shows it", async () => {
    const { postscriptName } = await callJson("studio_new_font", { familyName: "Mühür Taşı", metrics: { capHeight: 700 } });
    assert.equal(postscriptName, "MuhurTasi-Regular");
    const [H, O, top] = await callJson("studio_set_glyphs", {
      glyphs: [
        { character: "H", advanceWidth: 600, path: "M50 0H140V300H460V0H550V700H460V390H140V700H50Z", anchors: [{ name: "top", x: 300, y: 720 }], unicodes: [0x68] },
        { character: "O", advanceWidth: 700, path: "M50 350A300 350 0 1 1 650 350A300 350 0 1 1 50 350ZM150 350A200 260 0 1 0 550 350A200 260 0 1 0 150 350Z" },
        { name: "dotaccentcomb", advanceWidth: 0, path: "M-50 740h100v100h-100z", anchors: [{ name: "_top", x: 0, y: 720 }] },
      ],
    });
    assert.deepEqual([H.unicode, H.lsb, H.rsb, H.stems.vertical, H.problems], [0x48, 50, 50, 90, []]);
    assert.deepEqual([O.contours, O.yMax, O.problems], [2, 700, []]);
    assert.equal(top.unicode, 0x307);

    // What is left out stays, and a wrong path changes nothing
    const [wider] = await callJson("studio_set_glyphs", { glyphs: [{ name: "H", advanceWidth: 640 }] });
    assert.deepEqual([wider.rsb, wider.contours], [90, 1]);
    assert.match((await call("studio_set_glyphs", { glyphs: [{ name: "H", path: "M0 0L5" }] })).text, /H: 'L' in path data takes 2 numbers/);
    const [read] = await callJson("studio_get_glyphs", { names: ["H"] });
    assert.match(read.path, /^M50 0L140 0L140 300/);
    assert.deepEqual(read.anchors, [{ name: "top", x: 300, y: 720 }]);

    const { content } = await client.callTool({ name: "studio_preview", arguments: { text: "HOhé", size: 40 } });
    const [image, about] = content as [{ type: string; data: string; mimeType: string }, { text: string }];
    assert.equal(image.mimeType, "image/png");
    const png = Buffer.from(image.data, "base64");
    const { width, height, missing } = JSON.parse(about.text);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
    assert.deepEqual(missing, ["é"]);
    assert.equal((await callJson("studio_delete_glyphs", { names: ["dotaccentcomb"] })).glyphCount, 3);
  });

  it("draws the masters of a variable font", async () => {
    const axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    const masters = [{ id: "regular", name: "Regular", location: { wght: 400 } }, { id: "bold", name: "Bold", location: { wght: 700 } }];
    await callJson("studio_set_design_space", { axes, masters });
    await callJson("studio_delete_glyphs", { names: ["O"] });
    const bold = "M40 0H190V280H450V0H600V700H450V410H190V700H40Z";
    await callJson("studio_set_glyphs", { masterId: "bold", glyphs: [{ name: "H", advanceWidth: 640, path: bold }] });
    assert.equal((await callJson("studio_audit_project")).diagnostics.filter(({ severity }: { severity: string }) => severity === "error").length, 0);
    const [font] = await callJson("studio_compile_all", { outputDir: directory, formats: ["variable-ttf"] });
    assert.equal(font.ok, true);
    assert.equal(path.basename(font.outputPath), "Muhur_Tasi-VF.ttf");
    assert.match((await call("studio_set_glyphs", { masterId: "light", glyphs: [{ name: "H" }] })).text, /Master 'light' not found/);
  });

  it("ends when its client does, and leaves the port to the next", async () => {
    const entry = fileURLToPath(new URL("../index.js", import.meta.url));
    const server = spawn(process.execPath, [entry], { env: { ...process.env, DUCTUS_WS_PORT: "47898" }, stdio: ["pipe", "ignore", "inherit"] });
    server.stdin.end();
    assert.deepEqual(await once(server, "exit", { signal: AbortSignal.timeout(15000) }), [0, null]);
  });

  it("lets in who has the token and may be a panel, whatever it is told by the environment", async () => {
    const before = process.env.DUCTUS_WS_TOKEN;
    process.env.DUCTUS_WS_TOKEN = "";
    const guarded = new IllustratorBridge(0, 0, undefined, null);
    if (before === undefined) delete process.env.DUCTUS_WS_TOKEN;
    else process.env.DUCTUS_WS_TOKEN = before;
    await guarded.listen();
    try {
      assert.match(guarded.token, /^[0-9a-f]{48}$/);
      for (const Origin of ["https://evil.example", "http://127.0.0.1", "chrome-extension://abc", "app://other", ""]) {
        assert.match(await refusalOf(connect(guarded, { headers: { Origin } })), /401/, Origin);
      }
      for (const Origin of ["null", "file://", "file:///C:/"]) {
        assert.match(await refusalOf(new WebSocket(`ws://127.0.0.1:${guarded.port}`, { headers: { Origin } })), /401/, `${Origin} without the token`);
        const panel = connect(guarded, { headers: { Origin } });
        await once(panel, "open");
        assert.equal(panel.protocol, "ductus", "the token is not in the answer");
        panel.close();
        await once(panel, "close");
        await until(() => !guarded.isConnected);
      }
    } finally {
      await guarded.close();
    }
  });

  it("discovers two servers with port 0 and enforces per-server tokens", async () => {
    const bridgeDir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-bridge-"));
    const first = new IllustratorBridge(0, 1000, undefined, bridgeDir);
    const second = new IllustratorBridge(0, 1000, undefined, bridgeDir);
    try {
      await Promise.all([first.listen(), second.listen()]);
      assert.notEqual(first.port, second.port);
      const files = (await fs.readdir(bridgeDir)).filter((f) => f.startsWith("bridge-") && f.endsWith(".json"));
      assert.equal(files.length, 2);
      const records = await Promise.all(
        files.map(async (f) => JSON.parse(await fs.readFile(path.join(bridgeDir, f), "utf8")) as { port: number; token: string })
      );
      const rec1 = records.find((r) => r.port === first.port)!;
      const rec2 = records.find((r) => r.port === second.port)!;
      assert.ok(rec1?.token && rec2?.token && rec1.token !== rec2.token);

      const noToken = new WebSocket(`ws://127.0.0.1:${first.port}`);
      assert.match(String((await once(noToken, "error"))[0]), /401/);

      const wrongToken = new WebSocket(`ws://127.0.0.1:${first.port}`, bridgeProtocols(rec2.token));
      assert.match(String((await once(wrongToken, "error"))[0]), /401/);

      // An address ends up in logs, so the token does not count there
      const inAddress = new WebSocket(`ws://127.0.0.1:${first.port}?token=${rec1.token}`);
      assert.match(String((await once(inAddress, "error"))[0]), /401/);

      const authed = new WebSocket(`ws://127.0.0.1:${first.port}`, bridgeProtocols(rec1.token));
      await once(authed, "open");
      authed.close();
    } finally {
      await first.close();
      await second.close();
      const left = await fs.readdir(bridgeDir);
      assert.deepEqual(left, []);
      await fs.rm(bridgeDir, { recursive: true, force: true });
    }
  });

  it("leaves the place to the panel that has it, as long as that one answers", async () => {
    const own = new IllustratorBridge(0, 1000, undefined, null, 250);
    await own.listen();
    try {
      const first = connect(own);
      answerWith(first, { ok: true, result: "first" });
      await once(first, "open");
      assert.match(await refusalOf(connect(own)), /409/);
      assert.equal(await own.call("illustrator.status"), "first");

      // Without a document it answers as well
      first.removeAllListeners("message");
      answerWith(first, { ok: false, error: "no document" });
      assert.match(await refusalOf(connect(own)), /409/);

      // Once it is closed the next one gets in
      first.close();
      await until(() => !own.isConnected);
      const second = connect(own);
      await once(second, "open");

      // This one is silent, as the panel of an Illustrator that crashed
      const gone = once(second, "close");
      const third = connect(own);
      answerWith(third, { ok: true, result: "third" });
      await Promise.all([once(third, "open"), gone]);
      assert.equal(await own.call("illustrator.status"), "third");

      // So is a panel whose Illustrator no longer answers it. Of two that ask at once one gets in
      third.removeAllListeners("message");
      answerWith(third, { ok: false, error: "Illustrator is busy or did not answer" });
      const both = [connect(own), connect(own)];
      const open = new Set(both);
      for (const socket of both) {
        answerWith(socket, { ok: true, result: "last" });
        for (const event of ["error", "close"]) socket.on(event, () => open.delete(socket));
      }
      await until(() => third.readyState === WebSocket.CLOSED && open.size === 1 && [...open][0].readyState === WebSocket.OPEN && own.isConnected);
      assert.equal(await own.call("illustrator.status"), "last");
    } finally {
      await own.close();
    }
  });

  it("does not take the place from a panel that is at work", async () => {
    const own = new IllustratorBridge(0, 1000, undefined, null, 20);
    await own.listen();
    try {
      const first = connect(own);
      await once(first, "open");
      const asked = once(first, "message");
      const result = own.call("panel.getProject");
      const [raw] = await asked;
      assert.match(await refusalOf(connect(own)), /409/);
      first.send(JSON.stringify({ id: JSON.parse(raw.toString()).id, ok: true, result: "done" }));
      assert.equal(await result, "done");
    } finally {
      await own.close();
    }
  });

  it("says that a panel is from another version", async () => {
    const own = new IllustratorBridge(0, 50, undefined, null);
    await own.listen();
    try {
      await assert.rejects(own.call("illustrator.status"), /is not connected/);
      await refusalOf(new WebSocket(`ws://127.0.0.1:${own.port}`, { headers: { Origin: "https://evil.example" } }));
      await assert.rejects(own.call("illustrator.status"), /is not connected/);
      await refusalOf(new WebSocket(`ws://127.0.0.1:${own.port}`, { headers: { Origin: "file://" } }));
      await assert.rejects(own.call("illustrator.status"), /from another version/);
    } finally {
      await own.close();
    }
  });

  it("takes a font in as many parts as one can have", () => {
    const font = new FontTransfer();
    for (let i = 0; i < 4096; i++) font.add("[]");
    assert.throws(() => font.add("[]"), /too large/);
    const long = new FontTransfer();
    const part = "x".repeat(2 ** 28);
    for (let i = 0; i < 4; i++) long.add(part);
    assert.throws(() => long.add("x"), /too large/);
    assert.equal(long.parts.length, 4);
  });

  it("hardens discovery directory mode, checks token byte length, and rejects malformed URLs", async () => {
    const bridgeDir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-bridge-sec-"));
    if (process.platform !== "win32") await fs.chmod(bridgeDir, 0o755);
    const token = "secret (token), 123 ü";
    const guarded = new IllustratorBridge(0, 1000, token, bridgeDir);
    try {
      await guarded.listen();
      if (process.platform !== "win32") {
        const mode = (await fs.stat(bridgeDir)).mode & 0o777;
        assert.equal(mode, 0o700);
      }

      // Same UTF-16 code unit length as token, different UTF-8 byte length.
      const multiByte = "é".repeat(token.length);
      const wrongLen = new WebSocket(`ws://127.0.0.1:${guarded.port}`, bridgeProtocols(multiByte));
      assert.match(String((await once(wrongLen, "error"))[0]), /401/);

      // Malformed upgrade URL must not crash the bridge.
      const status = await new Promise<string>((resolve, reject) => {
        const socket = net.connect(guarded.port, "127.0.0.1", () => {
          socket.write("GET http://[bad HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
        });
        let data = "";
        socket.on("data", (chunk) => {
          data += chunk.toString("latin1");
          if (data.includes("\r\n")) {
            socket.destroy();
            resolve(data.split("\r\n")[0]);
          }
        });
        socket.on("error", reject);
      });
      assert.match(status, /^HTTP\/1\.1 (400|401)\b/);

      const authed = connect(guarded);
      await once(authed, "open");
      authed.close();
    } finally {
      await guarded.close();
      await fs.rm(bridgeDir, { recursive: true, force: true });
    }
  });

  it("leaves no discovery file behind, and takes away those of servers that are gone", { skip: process.platform === "win32" }, async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-ended-"));
    const bridgeDir = process.platform === "darwin" ? path.join(home, "Library", "Application Support", "Ductus", "Bridge") : path.join(home, "Ductus", "Bridge");
    const files = async () => (await fs.readdir(bridgeDir).catch(() => [])).sort();
    const start = async () => {
      const before = await files();
      const server = spawn(process.execPath, [fileURLToPath(new URL("../index.js", import.meta.url))], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home, DUCTUS_WS_PORT: "" }, stdio: ["pipe", "ignore", "ignore"] });
      while ((await files()).every((name) => before.includes(name))) await new Promise((resolve) => setTimeout(resolve, 20));
      return server;
    };
    try {
      for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
        const server = await start();
        server.kill(signal);
        await once(server, "exit");
        assert.deepEqual(await files(), [], signal);
      }
      const crashed = await start();
      crashed.kill("SIGKILL");
      await once(crashed, "exit");
      const [left] = await files();
      const next = await start();
      assert.ok(left && !(await files()).includes(left));
      next.stdin?.end();
      await once(next, "exit");
      assert.deepEqual(await files(), []);
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  });

  it("goes on after something that is no message, and says so", async () => {
    const own = new IllustratorBridge(PORT + 2, 2000, undefined, null);
    await own.listen();
    const socket = connect(own);
    // The answer to the first call is a frame that no WebSocket sends
    socket.on("message", () => (socket as unknown as { _socket: { write: (data: Buffer) => void } })._socket.write(Buffer.from([0xff, 0xff, 0xff])));
    socket.on("error", () => {});
    await once(socket, "open");
    await assert.rejects(own.call("panel.getProject"), /could not be read: /);
    await own.close();
  });

  it("keeps existing anchors when pulling a selection over an existing glyph", async () => {
    await callJson("studio_set_glyphs", {
      glyphs: [{ name: "H", advanceWidth: 700, path: "M0 0H100V700H0Z", anchors: [{ name: "top", x: 50, y: 720 }] }],
    });
    await callJson("studio_set_glyphs", { glyphs: [{ name: "Hbar", advanceWidth: 600, components: [{ baseGlyph: "H" }] }] });
    await callJson("illustrator_pull_selection", { glyphName: "Hbar" });
    const [drawn] = await callJson("studio_get_glyphs", { names: ["Hbar"] });
    assert.deepEqual(drawn.components ?? [], []);
    await callJson("studio_delete_glyphs", { names: ["Hbar"] });

    // Omitting advanceWidth preserves the existing glyph's width (700).
    const pulled = await callJson("illustrator_pull_selection", { glyphName: "H", unicode: 0x48 });
    assert.equal(pulled.advanceWidth, 700);
    const [glyph] = await callJson("studio_get_glyphs", { names: ["H"] });
    assert.equal(glyph.advanceWidth, 700);
    assert.deepEqual(glyph.anchors, [{ name: "top", x: 50, y: 720 }]);

    // Giving advanceWidth explicitly updates it.
    assert.equal((await callJson("illustrator_pull_selection", { glyphName: "H", advanceWidth: 640 })).advanceWidth, 640);
    assert.equal((await callJson("studio_get_glyphs", { names: ["H"] }))[0].advanceWidth, 640);

    // A brand-new glyph without advanceWidth defaults to 600.
    assert.equal((await callJson("illustrator_pull_selection", { glyphName: "NewPull" })).advanceWidth, 600);
    await callJson("studio_delete_glyphs", { names: ["NewPull"] });

    // Pulling into a non-default master leaves the default master intact.
    const boldPull = await callJson("illustrator_pull_selection", { glyphName: "H", masterId: "bold", advanceWidth: 680 });
    assert.deepEqual([boldPull.masterId, boldPull.advanceWidth], ["bold", 680]);
    const [defaultH] = await callJson("studio_get_glyphs", { names: ["H"] });
    const [boldH] = await callJson("studio_get_glyphs", { names: ["H"], masterId: "bold" });
    assert.equal(defaultH.advanceWidth, 640);
    assert.equal(boldH.advanceWidth, 680);

    assert.match((await call("illustrator_pull_selection", { glyphName: "H", masterId: "nope" })).text, /Master 'nope' not found/);
  });

  it("draws out components when deleting a base glyph", async () => {
    await callJson("studio_set_glyphs", {
      glyphs: [
        { name: "A", advanceWidth: 600, path: "M50 0H550V700H50Z" },
        { name: "acutecomb", advanceWidth: 0, path: "M0 750H120V850H0Z" },
        {
          name: "Aacute",
          unicode: 0x00c1,
          advanceWidth: 600,
          components: [
            { baseGlyph: "A", xOffset: 0, yOffset: 0 },
            { baseGlyph: "acutecomb", xOffset: 240, yOffset: 0 },
          ],
        },
      ],
    });
    const [before] = await callJson("studio_get_glyphs", { names: ["Aacute"] });
    const removed = await callJson("studio_delete_glyphs", { names: ["A"] });
    assert.deepEqual(removed.drawnOut, ["Aacute"]);
    const [after] = await callJson("studio_get_glyphs", { names: ["Aacute"] });
    assert.deepEqual(after.components, []);
    assert.deepEqual(
      [after.xMin, after.yMin, after.xMax, after.yMax],
      [before.xMin, before.yMin, before.xMax, before.yMax]
    );
    await callJson("studio_delete_glyphs", { names: ["Aacute", "acutecomb"] });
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
    assert.equal((await callJson("studio_open_ufo", { ufoDir: ufoDirs[0] })).glyphCount, 2);
  });

  it("streams a 22,000-glyph font in packed parts and falls back for older panels", async () => {
    const bigBridge = new IllustratorBridge(0, 2000, undefined, null);
    await bigBridge.listen();
    const bigClient = new Client({ name: "big-test", version: "1" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer(bigBridge, "1.2.3").connect(serverSide);
    await bigClient.connect(clientSide);

    const pt = (x: number, y: number) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 as const });
    const contour = (dx: number) => ({ closed: true, nodes: [pt(dx, 0), pt(dx + 100, 0), pt(dx + 100, 600), pt(dx, 600)] });
    const glyphs: FontProject["glyphs"] = {};
    for (let i = 0; i < 22_000; i++) {
      glyphs[`g${i}`] = { name: `g${i}`, unicode: null, status: "draft", advanceWidth: 500 + (i % 7), contours: [contour(i % 20)], anchors: [], components: [] };
    }
    const huge: FontProject = {
      schemaVersion: "1.0",
      id: "huge",
      familyName: "Huge",
      styleName: "Regular",
      postscriptName: "Huge-Regular",
      versionMajor: 1,
      versionMinor: 0,
      metrics: { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0 },
      axes: [],
      masters: [{ id: "m1", name: "Regular", location: {}, metrics: { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0 } }],
      activeMasterId: "m1",
      glyphs,
      kerning: [],
      kerningClasses: { left: {}, right: {} },
      features: [],
    };
    const readParts = [...packProject(huge)];
    let sentParts: string[] = [];
    let legacyFallback = false;
    const socket = connect(bigBridge);
    socket.on("message", (raw) => {
      const { id, method, params = {} } = JSON.parse(raw.toString()) as { id: string; method: string; params?: Record<string, unknown> };
      let answer: Record<string, unknown>;
      if (legacyFallback) {
        answer = method === "panel.getProject"
          ? { ok: true, result: { ...huge, glyphs: { g0: huge.glyphs.g0 } } }
          : { ok: false, error: `Unsupported bridge method: ${method}` };
      } else if (method === "panel.getProjectStart") {
        answer = { ok: true, result: { id: "r1", partCount: readParts.length } };
      } else if (method === "panel.getProjectPart") {
        answer = { ok: true, result: { part: readParts[Number(params.index)] } };
      } else if (method === "panel.drawFontStart") {
        sentParts = [];
        answer = { ok: true, result: { id: "w1" } };
      } else if (method === "panel.drawFontPart") {
        sentParts.push(String(params.part));
        answer = { ok: true, result: { ok: true } };
      } else if (method === "panel.drawFontFinish") {
        answer = { ok: true, result: { drawn: 1 } };
      } else {
        answer = { ok: false, error: `Unsupported bridge method: ${method}` };
      }
      socket.send(JSON.stringify({ id, ...answer }));
    });
    await once(socket, "open");
    try {
      const readRes = JSON.parse(((await bigClient.callTool({ name: "illustrator_read_font", arguments: {} })).content as { text: string }[])[0].text);
      assert.equal(readRes.glyphCount, 22_000);
      await bigClient.callTool({ name: "illustrator_send_font", arguments: { glyphNames: ["g0", "g11000", "g21999"] } });
      const received = unpackProject(sentParts);
      assert.ok(received);
      for (const name of ["g0", "g11000", "g21999"]) {
        assert.equal(received.glyphs[name].advanceWidth, huge.glyphs[name].advanceWidth);
        assert.equal(received.glyphs[name].contours.length, 1);
      }

      legacyFallback = true;
      const oldRes = JSON.parse(((await bigClient.callTool({ name: "illustrator_read_font", arguments: {} })).content as { text: string }[])[0].text);
      assert.equal(oldRes.glyphCount, 1);
    } finally {
      socket.close();
      await bigBridge.close();
      await bigClient.close();
    }
  });

  it("lists fonts and opens a selected fontIndex from a TTC collection via studio_open_font", async () => {
    const baseProject = (familyName: string, styleName: string, width: number): FontProject => ({
      schemaVersion: "1.0",
      id: `${familyName}-${styleName}`,
      familyName,
      styleName,
      postscriptName: `${familyName}-${styleName}`,
      versionMajor: 1,
      versionMinor: 0,
      metrics: { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0 },
      axes: [],
      masters: [],
      activeMasterId: "default",
      instances: [],
      glyphs: {
        A: {
          name: "A",
          unicode: 0x41,
          status: "draft",
          advanceWidth: width,
          contours: [{ closed: true, nodes: [[0, 0], [0, 700], [400, 700], [400, 0]].map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 as const })) }],
          anchors: [],
          components: [],
        },
      },
      kerning: [],
      kerningClasses: { left: {}, right: {} },
      features: [],
    });
    const sfntTables = (bytes: Uint8Array): Map<string, Uint8Array> => {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const count = dv.getUint16(4);
      const map = new Map<string, Uint8Array>();
      for (let i = 0; i < count; i++) {
        const at = 12 + i * 16;
        const tag = String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
        const offset = dv.getUint32(at + 8);
        const length = dv.getUint32(at + 12);
        map.set(tag, bytes.subarray(offset, offset + length));
      }
      return map;
    };
    const t0 = sfntTables(compileStaticFont(baseProject("CollFam", "Regular", 500), { format: "ttf" }).bytes);
    const t1 = sfntTables(compileStaticFont(baseProject("CollFam", "Bold", 620), { format: "ttf" }).bytes);
    const fonts = [t0, t1];
    let cursor = 12 + fonts.length * 4;
    const dirOffsets: number[] = [];
    for (const f of fonts) { dirOffsets.push(cursor); cursor += 12 + f.size * 16; }
    const tableOffsets = new Map<Uint8Array, number>();
    for (const f of fonts) {
      for (const data of f.values()) {
        if (tableOffsets.has(data)) continue;
        tableOffsets.set(data, cursor);
        cursor += (data.length + 3) & ~3;
      }
    }
    const ttc = new Uint8Array(cursor);
    const view = new DataView(ttc.buffer);
    ttc.set([0x74, 0x74, 0x63, 0x66], 0);
    view.setUint32(4, 0x00010000);
    view.setUint32(8, fonts.length);
    fonts.forEach((f, i) => {
      view.setUint32(12 + i * 4, dirOffsets[i]);
      const d = dirOffsets[i];
      view.setUint32(d, 0x00010000);
      view.setUint16(d + 4, f.size);
      let entry = d + 12;
      for (const [tag, data] of [...f.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        ttc.set([tag.charCodeAt(0), tag.charCodeAt(1), tag.charCodeAt(2), tag.charCodeAt(3)], entry);
        view.setUint32(entry + 8, tableOffsets.get(data)!);
        view.setUint32(entry + 12, data.length);
        entry += 16;
      }
    });
    for (const [data, off] of tableOffsets) ttc.set(data, off);
    const ttcPath = path.join(directory, "family.ttc");
    await fs.writeFile(ttcPath, ttc);

    const first = await callJson("studio_open_font", { path: ttcPath });
    assert.equal(first.familyName, "CollFam");
    assert.equal(first.styleName, "Regular");
    assert.equal(first.fontIndex, 0);
    assert.equal(first.fonts.length, 2);
    assert.equal(first.fonts[1].style, "Bold");
    assert.ok(first.warnings.some((w: string) => w.includes("collection of 2 fonts")));

    const second = await callJson("studio_open_font", { path: ttcPath, fontIndex: 1 });
    assert.equal(second.familyName, "CollFam");
    assert.equal(second.styleName, "Bold");
    assert.equal(second.fontIndex, 1);
  });
});
