import type { BridgeRequest, BridgeResponse, FontProject } from "@ductus/shared";
import {
  createGlyphArtboardsInIllustrator,
  getIllustratorStatus,
  pullArtboardsFromIllustrator,
  pullSelectionFromIllustrator,
  pushGlyphToIllustrator,
  syncGuidesInIllustrator
} from "./illustrator";

export interface BridgeHandlers {
  getProject: () => FontProject;
  setProject: (project: FontProject) => void;
  /** Takes over a project and draws its glyphs, or those named, on artboards. */
  drawFont: (project: FontProject, glyphNames?: string[]) => Promise<unknown>;
  onStatusChange: (connected: boolean) => void;
}

/**
 * Local WebSocket client connecting the CEP panel to @ductus/mcp-server.
 */
function isProject(value: unknown): value is FontProject {
  if (!value || typeof value !== "object") return false;
  const project = value as Partial<FontProject>;
  return project.schemaVersion === "1.0" && Boolean(project.glyphs) && typeof project.glyphs === "object" && Boolean(project.metrics) && typeof project.metrics === "object";
}

export function connectMcpBridge(
  handlers: BridgeHandlers,
  port = 47831
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryDelay = 1500;
  let timer: number | null = null;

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
      case "panel.notifyProjectUpdated":
        return { ok: true };
      default:
        throw new Error(`Unsupported bridge method: ${String(req.method)}`);
    }
  }

  function open() {
    if (closed) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(`ws://127.0.0.1:${port}`);
      ws = socket;
    } catch {
      scheduleReconnect();
      return;
    }

    socket.onopen = () => {
      if (ws !== socket) return;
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
      handlers.onStatusChange(false);
      scheduleReconnect();
    };

    socket.onerror = () => {
      socket.close();
    };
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
    if (timer !== null) window.clearTimeout(timer);
    ws?.close();
  };
}
