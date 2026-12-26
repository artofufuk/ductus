/** The connection to the Ductus panel in Illustrator, which calls in over a local WebSocket. */
import crypto from "node:crypto";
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

export class IllustratorBridge {
  private server: WebSocketServer | null = null;
  private socket: WebSocket | null = null;
  private readonly pending = new Map<string, PendingCall>();

  constructor(
    readonly port: number,
    private readonly connectMs = CONNECT_MS
  ) {}

  /** Gives the panel the time to notice a server that has just started. */
  private async connected(): Promise<WebSocket> {
    for (const deadline = Date.now() + this.connectMs; ; await new Promise((resolve) => setTimeout(resolve, 100))) {
      if (this.socket?.readyState === WebSocket.OPEN) return this.socket;
      if (Date.now() >= deadline) throw new Error(`Adobe Illustrator CEP panel is not connected on ws://127.0.0.1:${this.port}. Open a document and Window > Extensions > Ductus in Illustrator.`);
    }
  }

  /**
   * Waits for the panel on 127.0.0.1; resolves once it can connect. Without the
   * port, as when another server has it, all calls fail with a message.
   */
  listen(): Promise<void> {
    const server = new WebSocketServer({ host: "127.0.0.1", port: this.port });
    this.server = server;
    server.on("connection", (socket) => {
      this.socket = socket;
      socket.on("message", (raw) => this.receive(raw.toString()));
      socket.on("close", () => {
        if (this.socket === socket) this.socket = null;
      });
    });
    return new Promise((resolve) => {
      server.on("listening", resolve);
      server.on("error", () => resolve());
    });
  }

  /** Disconnects the panel and frees the port. */
  close(): Promise<void> {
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
