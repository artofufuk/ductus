#!/usr/bin/env node
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type {
  BridgeRequest,
  BridgeResponse,
  FontProject,
  GlyphData
} from "@glyphometry-studio/shared";
import {
  auditGlyph,
  auditMasterCompatibility,
  compileWithFontc,
  exportProjectToUfo,
  illustratorDrawingToContours
} from "@glyphometry-studio/font-engine";

const WS_PORT = Number(process.env.GLYPHOMETRY_STUDIO_WS_PORT || 47831);

/**
 * In-memory active FontProject managed by the studio MCP server.
 */
let activeProject: FontProject = {
  schemaVersion: "1.0",
  id: "untitled-typeface",
  familyName: "Untitled Sans",
  styleName: "Regular",
  postscriptName: "UntitledSans-Regular",
  versionMajor: 0,
  versionMinor: 1,
  metrics: {
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 720,
    xHeight: 520,
    baseline: 0,
    italicAngle: 0,
    lineGap: 0
  },
  axes: [{ tag: "wght", name: "Weight", min: 100, default: 400, max: 900 }],
  masters: [
    {
      id: "regular",
      name: "Regular",
      illustratorLayerName: "Master_Regular",
      location: { wght: 400 },
      metrics: {
        unitsPerEm: 1000,
        ascender: 800,
        descender: -200,
        capHeight: 720,
        xHeight: 520,
        baseline: 0,
        italicAngle: 0,
        lineGap: 0
      }
    }
  ],
  activeMasterId: "regular",
  glyphs: {},
  kerning: [],
  kerningClasses: { left: {}, right: {} },
  features: [
    {
      tag: "kern",
      title: "Kerning",
      enabled: true,
      autoGenerate: true,
      code: "# Auto-generated kerning"
    }
  ]
};

/**
 * Local WebSocket bridge to the live Adobe Illustrator CEP panel.
 */
let illustratorSocket: WebSocket | null = null;
const pendingBridgeCalls = new Map<
  string,
  { resolve: (v: unknown) => void; reject: (err: Error) => void }
>();

function startIllustratorBridgeServer() {
  try {
    const wss = new WebSocketServer({ host: "127.0.0.1", port: WS_PORT });
    wss.on("connection", (ws) => {
      illustratorSocket = ws;
      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as BridgeResponse;
          const pending = pendingBridgeCalls.get(msg.id);
          if (pending) {
            pendingBridgeCalls.delete(msg.id);
            if (msg.ok) pending.resolve(msg.result);
            else pending.reject(new Error(msg.error || "Illustrator bridge error"));
          }
        } catch {
          // Ignore malformed bridge frames
        }
      });
      ws.on("close", () => {
        if (illustratorSocket === ws) illustratorSocket = null;
      });
    });
    wss.on("error", () => {
      // Port already bound by another instance — continue in headless mode
    });
  } catch {
    // Headless fallback
  }
}

function callIllustratorBridge(
  method: BridgeRequest["method"],
  params?: Record<string, unknown>
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!illustratorSocket || illustratorSocket.readyState !== 1) {
      reject(
        new Error(
          `Adobe Illustrator CEP panel is not connected on ws://127.0.0.1:${WS_PORT}. Open Glyphometry Studio inside Illustrator first.`
        )
      );
      return;
    }
    const id = crypto.randomUUID();
    const req: BridgeRequest = { id, method, params };
    pendingBridgeCalls.set(id, { resolve, reject });
    illustratorSocket.send(JSON.stringify(req));
    setTimeout(() => {
      if (pendingBridgeCalls.has(id)) {
        pendingBridgeCalls.delete(id);
        reject(new Error(`Illustrator bridge timed out calling '${method}'.`));
      }
    }, 10_000);
  });
}

const server = new McpServer({
  name: "glyphometry-studio",
  version: "0.1.0"
});

// 1. Live Illustrator Status
server.tool(
  "illustrator_status",
  "Check whether Adobe Illustrator's Glyphometry Studio panel is connected and return active document, artboard, layers, and metric guides.",
  {},
  async () => {
    try {
      const result = await callIllustratorBridge("illustrator.status");
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                connected: false,
                wsPort: WS_PORT,
                glyphometryMcpBin: process.env.GLYPHOMETRY_MCP_BIN ?? null,
                fontcBin: process.env.FONTC_BIN ?? "fontc",
                note: err instanceof Error ? err.message : String(err)
              },
              null,
              2
            )
          }
        ]
      };
    }
  }
);

// 2. Pull Selection from Illustrator
server.tool(
  "illustrator_pull_selection",
  "Extract selected vector paths from Adobe Illustrator as glyphometry-compatible pathPoints, normalize to UPM, and store into a glyph in the active project.",
  {
    glyphName: z.string().min(1),
    unicode: z.number().int().min(0).max(0x10ffff).nullable().optional(),
    advanceWidth: z.number().int().min(0).max(16384).default(600)
  },
  async ({ glyphName, unicode, advanceWidth }) => {
    const drawing = (await callIllustratorBridge("illustrator.pullSelection", {
      unitsPerEm: activeProject.metrics.unitsPerEm
    })) as Parameters<typeof illustratorDrawingToContours>[0];

    const contours = illustratorDrawingToContours(drawing, true);
    const glyph: GlyphData = {
      name: glyphName,
      unicode: unicode ?? null,
      status: "draft",
      advanceWidth,
      contours,
      anchors: [],
      components: [],
      sourceDrawing: drawing
    };
    activeProject.glyphs[glyphName] = glyph;
    const diagnostics = auditGlyph(glyph);

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              glyphName,
              contours: contours.length,
              diagnostics
            },
            null,
            2
          )
        }
      ]
    };
  }
);

// 3. Get Project Summary
server.tool(
  "studio_get_project",
  "Inspect the current Glyphometry Studio font project metadata, axes, masters, glyph inventory, kerning pairs, and OpenType features.",
  {},
  async () => {
    const summary = {
      familyName: activeProject.familyName,
      styleName: activeProject.styleName,
      postscriptName: activeProject.postscriptName,
      metrics: activeProject.metrics,
      axes: activeProject.axes,
      masters: activeProject.masters.map((m) => ({
        id: m.id,
        name: m.name,
        layer: m.illustratorLayerName,
        location: m.location
      })),
      glyphCount: Object.keys(activeProject.glyphs).length,
      glyphNames: Object.keys(activeProject.glyphs),
      kerningCount: activeProject.kerning.length,
      features: activeProject.features.map((f) => ({
        tag: f.tag,
        enabled: f.enabled,
        autoGenerate: f.autoGenerate
      }))
    };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] };
  }
);

// 4. Audit Glyph Geometry & Master Compatibility
server.tool(
  "studio_audit_glyph",
  "Run geometric QA (open contours, zero-length segments, missing extrema, negative advance) and Variable Font master compatibility checks on a glyph.",
  {
    glyphName: z.string().min(1)
  },
  async ({ glyphName }) => {
    const glyph = activeProject.glyphs[glyphName];
    if (!glyph) {
      return {
        isError: true,
        content: [{ type: "text", text: `Glyph '${glyphName}' not found in active project.` }]
      };
    }
    const diagnostics = [
      ...auditGlyph(glyph),
      ...auditMasterCompatibility(activeProject, glyphName)
    ];
    return {
      content: [{ type: "text", text: JSON.stringify({ glyphName, diagnostics }, null, 2) }]
    };
  }
);

// 5. Set Kerning Pair / Class
server.tool(
  "studio_set_kerning",
  "Add, update, or remove (value = 0) a horizontal kerning pair or kerning class pair (e.g. @MMK_L_A + @MMK_R_V).",
  {
    left: z.string().min(1),
    right: z.string().min(1),
    value: z.number().int().min(-4000).max(4000)
  },
  async ({ left, right, value }) => {
    const idx = activeProject.kerning.findIndex(
      (k) => k.left === left && k.right === right
    );
    if (value === 0) {
      if (idx >= 0) activeProject.kerning.splice(idx, 1);
    } else if (idx >= 0) {
      activeProject.kerning[idx].value = value;
    } else {
      activeProject.kerning.push({ left, right, value });
    }
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { updated: { left, right, value }, totalPairs: activeProject.kerning.length },
            null,
            2
          )
        }
      ]
    };
  }
);

// 6. Update OpenType FEA Feature
server.tool(
  "studio_set_opentype_features",
  "Create or update an OpenType Adobe FEA feature block (e.g. liga, kern, smcp, locl, ss01, mark).",
  {
    tag: z.string().regex(/^[A-Za-z0-9]{4}$/),
    title: z.string().min(1).default("Custom Feature"),
    code: z.string(),
    enabled: z.boolean().default(true)
  },
  async ({ tag, title, code, enabled }) => {
    const existing = activeProject.features.find((f) => f.tag === tag);
    if (existing) {
      existing.title = title;
      existing.code = code;
      existing.enabled = enabled;
    } else {
      activeProject.features.push({
        tag,
        title,
        code,
        enabled,
        autoGenerate: false
      });
    }
    return {
      content: [{ type: "text", text: JSON.stringify({ tag, enabled, status: "updated" }) }]
    };
  }
);

// 7. Export UFO v3 + Designspace
server.tool(
  "studio_export_ufo",
  "Export the active project as a Git-friendly UFO v3 directory plus a .designspace manifest.",
  {
    outputDir: z.string().min(1)
  },
  async ({ outputDir }) => {
    const res = await exportProjectToUfo(activeProject, path.resolve(outputDir));
    return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
  }
);

// 8. Compile Production Font with fontc
server.tool(
  "studio_compile_font",
  "Export UFO v3 + .designspace and compile a production OTF/TTF/Variable Font using Google Fonts' Rust `fontc` compiler.",
  {
    outputDir: z.string().min(1),
    outputFileName: z.string().default("output.ttf")
  },
  async ({ outputDir, outputFileName }) => {
    const resolvedDir = path.resolve(outputDir);
    const { designspacePath } = await exportProjectToUfo(activeProject, resolvedDir);
    const outFont = path.join(resolvedDir, outputFileName);
    const result = await compileWithFontc(designspacePath, outFont);
    return {
      isError: !result.ok,
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
    };
  }
);

async function main() {
  startIllustratorBridgeServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
