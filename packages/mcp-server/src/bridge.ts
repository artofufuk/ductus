/** The connection to the Ductus panel in Illustrator, which calls in over a local WebSocket. */
import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import type { BridgeRequest, BridgeResponse } from "@ductus/shared";

const TIMEOUT_MS = 10_000;
/** The panel looks for a server every ten seconds at most. */
const CONNECT_MS = 12_000;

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

function tokensMatch(provided: string | null, expected: string): boolean {
  if (provided === null) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class IllustratorBridge {
  private server: WebSocketServer | null = null;
  private socket: WebSocket | null = null;
  private readonly pending = new Map<string, PendingCall>();
  private actualPort: number;
  private listenError: string | null = null;
  private discoveryFile: string | null = null;
  private exitHandler: (() => void) | null = null;
  private readonly token: string | undefined;

  constructor(
    private readonly requestedPort: number,
    private readonly connectMs = CONNECT_MS,
    token?: string,
    private readonly discoveryDir: string | null = defaultBridgeDir()
  ) {
    this.actualPort = requestedPort;
    this.token = token ?? process.env.DUCTUS_WS_TOKEN ?? (discoveryDir !== null ? crypto.randomBytes(24).toString("hex") : undefined);
  }

  get port(): number {
    return this.actualPort;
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
      if (Date.now() >= deadline) throw new Error(`Adobe Illustrator CEP panel is not connected on ws://127.0.0.1:${this.actualPort}. Open a document and Window > Extensions > Ductus in Illustrator.`);
    }
  }

  /**
   * Waits for the panel on 127.0.0.1; resolves once it can connect. Without the
   * port, as when another server has it, all calls fail with a message.
   */
  listen(): Promise<void> {
    const server = new WebSocketServer({
      host: "127.0.0.1",
      port: this.requestedPort,
      verifyClient: ({ req }: { origin: string; req: IncomingMessage }) => {
        const origin = req.headers.origin;
        if (origin && /^https?:/i.test(origin)) return false;
        if (this.token) {
          let provided: string | null;
          try {
            provided = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("token");
          } catch {
            return false;
          }
          if (!tokensMatch(provided, this.token)) return false;
        }
        return true;
      },
    });
    this.server = server;
    server.on("connection", (socket) => {
      this.socket = socket;
      socket.on("message", (raw) => this.receive(raw.toString()));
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
    const socket = await this.connected();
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
