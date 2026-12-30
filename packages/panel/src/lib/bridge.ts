import { packProject, unpackProject } from "@ductus/font-engine";
import { bridgeProtocols, FontTransfer, type BridgeRequest, type BridgeResponse, type FontProject } from "@ductus/shared";
import { appDataBase } from "./backup";
import {
  createGlyphArtboardsInIllustrator,
  getIllustratorStatus,
  pullArtboardsFromIllustrator,
  pullSelectionFromIllustrator,
  pushGlyphToIllustrator,
  syncGuidesInIllustrator
} from "./illustrator";
import { nodeSystem, type NodeSystem } from "./system";

export interface BridgeHandlers {
  getProject: () => FontProject;
  setProject: (project: FontProject) => void;
  /** Takes over a project and draws its glyphs, or those named, on artboards. */
  drawFont: (project: FontProject, glyphNames?: string[]) => Promise<unknown>;
  onStatusChange: (connected: boolean) => void;
}

export interface BridgeTarget {
  port: number;
  token?: string;
}

/**
 * Local WebSocket client connecting the CEP panel to @ductus/mcp-server.
 */
function isProject(value: unknown): value is FontProject {
  if (!value || typeof value !== "object") return false;
  const project = value as Partial<FontProject>;
  return project.schemaVersion === "1.0" && Boolean(project.glyphs) && typeof project.glyphs === "object" && Boolean(project.metrics) && typeof project.metrics === "object";
}

function defaultBridgeDir(system: NodeSystem): string {
  const { path, os } = system;
  if (os.platform() === "linux") {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    return path.join(env?.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Ductus", "Bridge");
  }
  return path.join(appDataBase(path, os), "Ductus", "Bridge");
}

/**
 * Discovers bridge targets from env overrides and per-server discovery files,
 * newest first, falling back to `fallbackPort` when no env port is given.
 */
export function bridgeTargets(
  fs: Pick<NodeSystem["fs"], "readdirSync" | "readFileSync" | "statSync">,
  path: Pick<NodeSystem["path"], "join">,
  bridgeDir: string,
  fallbackPort = 47831,
  env?: Record<string, string | undefined>
): BridgeTarget[] {
  const targets: BridgeTarget[] = [];
  const envPort = env?.DUCTUS_WS_PORT ? Number(env.DUCTUS_WS_PORT) : NaN;
  const hasEnvPort = Number.isInteger(envPort) && envPort > 0 && envPort <= 65535;
  const envToken = env?.DUCTUS_WS_TOKEN || undefined;
  const add = (port: number, token?: string) => {
    if (!targets.some((t) => t.port === port && t.token === token)) {
      targets.push(token ? { port, token } : { port });
    }
  };
  if (hasEnvPort) add(envPort, envToken);

  try {
    const found: { startedAt: number; port: number; token?: string }[] = [];
    for (const entry of fs.readdirSync(bridgeDir)) {
      if (!entry.startsWith("bridge-") || !entry.endsWith(".json")) continue;
      const file = path.join(bridgeDir, entry);
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { port?: unknown; token?: unknown; startedAt?: unknown };
        if (typeof parsed.port !== "number" || !Number.isInteger(parsed.port) || parsed.port <= 0 || parsed.port > 65535) continue;
        const startedAt = typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt) ? parsed.startedAt : fs.statSync(file).mtimeMs;
        const token = typeof parsed.token === "string" && parsed.token.length > 0 ? parsed.token : undefined;
        found.push({ startedAt, port: parsed.port, ...(token && { token }) });
      } catch {
        // Ignore damaged or partially written discovery files
      }
    }
    found.sort((a, b) => b.startedAt - a.startedAt);
    for (const { port, token } of found) add(port, token);
  } catch {
    // Bridge directory does not exist yet
  }

  if (!hasEnvPort) add(fallbackPort, envToken);
  return targets;
}

function currentTargets(fallbackPort: number): BridgeTarget[] {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const system = nodeSystem();
  if (!system) return [{ port: fallbackPort }];
  return bridgeTargets(system.fs, system.path, defaultBridgeDir(system), fallbackPort, env);
}

async function packInSlices(project: FontProject): Promise<string[]> {
  const parts: string[] = [];
  const generator = packProject(project);
  let sliceStart = Date.now();
  for (const part of generator) {
    parts.push(part);
    if (Date.now() - sliceStart >= 12) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      sliceStart = Date.now();
    }
  }
  return parts;
}

export function connectMcpBridge(
  handlers: BridgeHandlers,
  port = 47831
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryDelay = 1500;
  let timer: number | null = null;
  let queue: BridgeTarget[] = [];
  let sessionSeq = 0;
  let readSession: { id: string; parts: string[] } | null = null;
  let drawSession: { id: string; font: FontTransfer } | null = null;

  async function dispatch(req: BridgeRequest): Promise<unknown> {
    const p = req.params ?? {};
    switch (req.method) {
      case "illustrator.status":
        return getIllustratorStatus();
      case "illustrator.pullSelection":
        return pullSelectionFromIllustrator(
          Number(p.unitsPerEm ?? handlers.getProject().metrics.unitsPerEm),
          Number(p.descender ?? handlers.getProject().metrics.descender)
        );
      case "illustrator.pullArtboards":
        return pullArtboardsFromIllustrator({
          unitsPerEm: Number(p.unitsPerEm ?? handlers.getProject().metrics.unitsPerEm),
          descender: Number(p.descender ?? handlers.getProject().metrics.descender),
          layerName: typeof p.layerName === "string" ? p.layerName : undefined
        });
      case "illustrator.createGlyphArtboards":
        return createGlyphArtboardsInIllustrator({
          glyphs: Array.isArray(p.glyphs) ? (p.glyphs as string[]) : [],
          metrics: handlers.getProject().metrics,
          cellSizePt: typeof p.cellSizePt === "number" ? p.cellSizePt : 200,
          columns: typeof p.columns === "number" ? p.columns : 8
        });
      case "illustrator.pushGlyph":
        return pushGlyphToIllustrator(
          p as Parameters<typeof pushGlyphToIllustrator>[0]
        );
      case "illustrator.syncGuides":
        return syncGuidesInIllustrator(
          (p.metrics as Parameters<typeof syncGuidesInIllustrator>[0]) ??
            handlers.getProject().metrics
        );
      case "panel.getProject":
        return handlers.getProject();
      case "panel.getProjectStart": {
        const id = `r${++sessionSeq}`;
        const parts = await packInSlices(handlers.getProject());
        readSession = { id, parts };
        return { id, partCount: parts.length };
      }
      case "panel.getProjectPart": {
        const id = typeof p.id === "string" ? p.id : "";
        const index = typeof p.index === "number" ? p.index : -1;
        if (!readSession || readSession.id !== id || !Number.isInteger(index) || index < 0 || index >= readSession.parts.length) {
          throw new Error("Invalid project part request.");
        }
        const part = readSession.parts[index];
        if (index === readSession.parts.length - 1) readSession = null;
        return { part };
      }
      case "panel.setProject":
        if (isProject(p.project)) {
          handlers.setProject(p.project);
          return { ok: true };
        }
        throw new Error("Invalid project payload.");
      case "panel.drawFont":
        if (isProject(p.project)) {
          return handlers.drawFont(
            p.project,
            Array.isArray(p.glyphNames) ? (p.glyphNames as string[]) : undefined
          );
        }
        throw new Error("Invalid project payload.");
      case "panel.drawFontStart": {
        const id = `w${++sessionSeq}`;
        drawSession = { id, font: new FontTransfer() };
        return { id };
      }
      case "panel.drawFontPart": {
        const id = typeof p.id === "string" ? p.id : "";
        if (!drawSession || drawSession.id !== id || typeof p.part !== "string") {
          throw new Error("Invalid font part payload.");
        }
        try {
          drawSession.font.add(p.part);
        } catch (error) {
          drawSession = null;
          throw error;
        }
        return { ok: true };
      }
      case "panel.drawFontFinish": {
        const id = typeof p.id === "string" ? p.id : "";
        if (!drawSession || drawSession.id !== id) throw new Error("Invalid font finish request.");
        const { parts } = drawSession.font;
        drawSession = null;
        const project = unpackProject(parts);
        if (!isProject(project)) throw new Error("Invalid project payload.");
        return handlers.drawFont(
          project,
          Array.isArray(p.glyphNames) ? (p.glyphNames as string[]) : undefined
        );
      }
      case "panel.notifyProjectUpdated":
        return { ok: true };
      default:
        throw new Error(`Unsupported bridge method: ${String(req.method)}`);
    }
  }

  function tryNext() {
    if (closed) return;
    if (queue.length === 0) {
      scheduleReconnect();
      return;
    }
    const target = queue.shift()!;
    const url = `ws://127.0.0.1:${target.port}`;
    let socket: WebSocket;
    let opened = false;
    try {
      socket = target.token ? new WebSocket(url, bridgeProtocols(target.token)) : new WebSocket(url);
      ws = socket;
    } catch {
      tryNext();
      return;
    }

    socket.onopen = () => {
      if (ws !== socket) return;
      opened = true;
      retryDelay = 1500;
      handlers.onStatusChange(true);
    };

    socket.onmessage = async (ev) => {
      let req: BridgeRequest;
      try {
        req = JSON.parse(String(ev.data)) as BridgeRequest;
      } catch {
        return;
      }
      const response: BridgeResponse = { id: req.id, ok: true };
      try {
        response.result = await dispatch(req);
      } catch (err) {
        response.ok = false;
        response.error = err instanceof Error ? err.message : String(err);
      }
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(response));
      }
    };

    socket.onclose = () => {
      if (ws !== socket || closed) return;
      readSession = null;
      drawSession = null;
      if (opened) {
        handlers.onStatusChange(false);
        scheduleReconnect();
      } else {
        tryNext();
      }
    };

    socket.onerror = () => {
      // Closing a failed handshake can itself dispatch an error synchronously.
      socket.onerror = null;
      socket.close();
    };
  }

  function open() {
    if (closed) return;
    queue = currentTargets(port);
    tryNext();
  }

  function scheduleReconnect() {
    if (closed) return;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      retryDelay = Math.min(retryDelay * 1.5, 10000);
      open();
    }, retryDelay);
  }

  open();

  return () => {
    closed = true;
    readSession = null;
    drawSession = null;
    if (timer !== null) window.clearTimeout(timer);
    ws?.close();
  };
}
