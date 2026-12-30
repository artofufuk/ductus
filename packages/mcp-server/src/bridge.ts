/** The connection to the Ductus panel in Illustrator, which calls in over a local WebSocket. */
import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { BRIDGE_PROTOCOL, bridgeProtocols, type BridgeRequest, type BridgeResponse } from "@ductus/shared";

const TIMEOUT_MS = 10_000;
/** The panel looks for a server every ten seconds at most. */
const CONNECT_MS = 12_000;
/** For a panel to say that it is there, when a second one wants its place. */
const ANSWER_MS = 3_000;
/** What there is instead of an answer when nobody is behind the panel. */
const NO_ANSWER = /timed out calling|Illustrator is busy/i;
/** One part of a font with very detailed letters. */
const MOST_BYTES = 100 * 1024 * 1024;

interface PendingCall {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/** Matches appDataBase in packages/panel/src/lib/backup.ts so panel and server agree. */
export function defaultBridgeDir(): string {
  if (os.platform() === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Ductus", "Bridge");
  if (os.platform() === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Ductus", "Bridge");
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Ductus", "Bridge");
}

/** Whether a process is there. One of somebody else answers with EPERM. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Takes away the files of servers that were killed or have crashed. The panel would try each of them before it comes to one that answers. */
function removeStaleFiles(directory: string): void {
  for (const name of fs.readdirSync(directory)) {
    const pid = Number(/^bridge-(\d+)-[0-9a-f]+\.json$/.exec(name)?.[1] ?? NaN);
    if (!(pid > 0) || isRunning(pid)) continue;
    try {
      fs.unlinkSync(path.join(directory, name));
    } catch {
      // Another server that has just started was faster
    }
  }
}

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * A panel is a file on the disk. How browsers name such a place differs, and
 * "null" is what a page in a frame says as well, so this only keeps out what is
 * certainly no panel. The token decides.
 */
const isOfPanel = (origin: string | undefined): boolean => origin === undefined || origin === "null" || /^file:\/\//i.test(origin);

export class IllustratorBridge {
  private server: WebSocketServer | null = null;
  private socket: WebSocket | null = null;
  private readonly pending = new Map<string, PendingCall>();
  private actualPort: number;
  private listenError: string | null = null;
  private discoveryFile: string | null = null;
  private exitHandler: (() => void) | null = null;
  /** A panel from before there were tokens, or from when they were in the address. */
  private sawOldPanel = false;
  /** What a panel has to know. It reads it from the discovery file. */
  readonly token: string;

  constructor(
    private readonly requestedPort: number,
    private readonly connectMs = CONNECT_MS,
    token?: string,
    private readonly discoveryDir: string | null = defaultBridgeDir(),
    private readonly answerMs = ANSWER_MS
  ) {
    this.actualPort = requestedPort;
    this.token = token || process.env.DUCTUS_WS_TOKEN || crypto.randomBytes(24).toString("hex");
  }

  get port(): number {
    return this.actualPort;
  }

  get isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  private removeDiscoveryFile(): void {
    const file = this.discoveryFile;
    if (!file) return;
    this.discoveryFile = null;
    try {
      fs.unlinkSync(file);
    } catch {
      // Already gone or never written
    }
  }

  private writeDiscoveryFile(): void {
    if (!this.discoveryDir) return;
    try {
      fs.mkdirSync(this.discoveryDir, { recursive: true, mode: 0o700 });
      if (process.platform !== "win32") fs.chmodSync(this.discoveryDir, 0o700);
      removeStaleFiles(this.discoveryDir);
      const file = path.join(this.discoveryDir, `bridge-${process.pid}-${crypto.randomBytes(4).toString("hex")}.json`);
      const payload = JSON.stringify({ port: this.actualPort, token: this.token, pid: process.pid, startedAt: Date.now() });
      fs.writeFileSync(file, payload, { mode: 0o600 });
      this.discoveryFile = file;
      const cleanup = () => this.removeDiscoveryFile();
      this.exitHandler = cleanup;
      process.once("exit", cleanup);
    } catch (error) {
      console.error(`ductus mcp bridge: could not write discovery file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private rejectPending(reason: string): void {
    for (const [id, call] of this.pending) {
      this.pending.delete(id);
      clearTimeout(call.timer);
      call.reject(new Error(reason));
    }
  }

  /** Gives the panel the time to notice a server that has just started. */
  private async connected(): Promise<WebSocket> {
    if (this.listenError) throw new Error(`MCP bridge could not listen on ws://127.0.0.1:${this.requestedPort}: ${this.listenError}`);
    for (const deadline = Date.now() + this.connectMs; ; await new Promise((resolve) => setTimeout(resolve, 100))) {
      if (this.socket?.readyState === WebSocket.OPEN) return this.socket;
      if (Date.now() >= deadline && this.sawOldPanel) throw new Error("The Ductus panel in Illustrator is from another version than this MCP server and cannot connect. Install the panel and the server from the same version.");
      if (Date.now() >= deadline) throw new Error(`Adobe Illustrator CEP panel is not connected on ws://127.0.0.1:${this.actualPort}. Open a document and Window > Extensions > Ductus in Illustrator.`);
    }
  }

  private isAllowed({ headers }: IncomingMessage): boolean {
    if (!isOfPanel(headers.origin)) return false;
    const offered = headers["sec-websocket-protocol"];
    if (offered === undefined) this.sawOldPanel = true;
    const [, expected] = bridgeProtocols(this.token);
    return offered?.split(",").some((own) => tokensMatch(own.trim(), expected)) ?? false;
  }

  /** Lets go of a panel, and tells who waits for its answers. */
  private drop(socket: WebSocket, reason: string): void {
    if (this.socket !== socket) return;
    this.socket = null;
    socket.terminate();
    this.rejectPending(reason);
  }

  /**
   * Whether the place of the panel is free. The one that has it keeps it, or two
   * Illustrators would take it from each other for ever. But one that is left over
   * from an Illustrator that crashed no longer answers.
   */
  private async isFree(): Promise<boolean> {
    const { socket } = this;
    if (!socket) return true;
    if (socket.readyState === WebSocket.OPEN) {
      if (this.pending.size > 0) return false;
      const isThere = await this.ask(socket, "illustrator.status", undefined, this.answerMs).then(
        () => true,
        // Without a document it answers with an error, too
        (error: Error) => !NO_ANSWER.test(error.message)
      );
      if (isThere) return false;
    }
    this.drop(socket, "Another Ductus panel took the place of one that did not answer.");
    return !this.socket;
  }

  /**
   * Waits for the panel on 127.0.0.1; resolves once it can connect. Without the
   * port, as when another server has it, all calls fail with a message.
   */
  listen(): Promise<void> {
    const server = new WebSocketServer({
      host: "127.0.0.1",
      port: this.requestedPort,
      maxPayload: MOST_BYTES,
      handleProtocols: () => BRIDGE_PROTOCOL,
      verifyClient: ({ req }: { req: IncomingMessage }, answer: (isAllowed: boolean, status?: number) => void) => {
        if (!this.isAllowed(req)) return answer(false, 401);
        void this.isFree().then((isFree) => answer(isFree, 409));
      },
    });
    this.server = server;
    server.on("connection", (socket) => {
      socket.on("message", (raw) => {
        if (this.socket === socket) this.receive(raw.toString());
      });
      // Without a listener an error ends the server, and with it the font that it holds
      socket.on("error", (error) => {
        if (this.socket === socket) this.rejectPending(`What the panel sent could not be read: ${error.message}`);
      });
      socket.on("close", () => {
        if (this.socket === socket) {
          this.socket = null;
          this.rejectPending("Adobe Illustrator CEP panel disconnected.");
        }
      });
      // Two may have asked at once
      if (this.socket) return socket.terminate();
      this.socket = socket;
      this.sawOldPanel = false;
    });
    return new Promise((resolve) => {
      server.on("listening", () => {
        const addr = server.address() as AddressInfo | null;
        if (addr && typeof addr === "object") this.actualPort = addr.port;
        this.writeDiscoveryFile();
        resolve();
      });
      server.on("error", (error) => {
        this.listenError = error.message;
        console.error(`ductus mcp bridge: ${error.message}`);
        resolve();
      });
    });
  }

  /** Disconnects the panel, removes the discovery file, and frees the port. */
  close(): Promise<void> {
    if (this.exitHandler) {
      process.removeListener("exit", this.exitHandler);
      this.exitHandler = null;
    }
    this.removeDiscoveryFile();
    this.rejectPending("Illustrator bridge closed.");
    this.socket?.terminate();
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  /** Runs `method` in the panel and gives its result. */
  async call(method: BridgeRequest["method"], params?: Record<string, unknown>, timeoutMs = TIMEOUT_MS): Promise<unknown> {
    return this.ask(await this.connected(), method, params, timeoutMs);
  }

  private ask(socket: WebSocket, method: BridgeRequest["method"], params: Record<string, unknown> | undefined, timeoutMs: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Illustrator bridge timed out calling '${method}'.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const request: BridgeRequest = { id, method, params };
      socket.send(JSON.stringify(request));
    });
  }

  private receive(frame: string): void {
    let response: BridgeResponse;
    try {
      response = JSON.parse(frame) as BridgeResponse;
    } catch {
      return; // not a response of the panel
    }
    const call = this.pending.get(response?.id);
    if (!call) return;
    this.pending.delete(response.id);
    clearTimeout(call.timer);
    if (response.ok) call.resolve(response.result);
    else call.reject(new Error(response.error || "Illustrator bridge error"));
  }
}
