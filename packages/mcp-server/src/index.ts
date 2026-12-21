#!/usr/bin/env node
import fs from "node:fs/promises";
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
} from "@ductus/shared";
import {
  addExtremes,
  applyMetricsKeys,
  auditGlyph,
  auditProject,
  buildAllComposites,
  checkCompatibility,
  correctDirection,
  generateFeatures,
  illustratorDrawingToContours,
  instantiateProject,
  interpolateGlyph,
  setGlyphClass,
  setKerningPair,
  setSidebearings
} from "@ductus/font-engine";
import {
  compileAllFormats,
  compileWithFontc,
  readUfoDirectory,
  writeUfoSources
} from "@ductus/font-engine/node";
import { compileTTF } from "@ductus/compiler";

const WS_PORT = Number(process.env.DUCTUS_WS_PORT || 47831);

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
      // Port already bound by another instance; continue in headless mode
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
          `Adobe Illustrator CEP panel is not connected on ws://127.0.0.1:${WS_PORT}.`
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
  name: "ductus",
  version: "0.1.0"
});

server.tool(
  "illustrator_status",
  "Check whether Adobe Illustrator's Ductus panel is connected and return active document, artboard, layers, and metric guides.",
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

server.tool(
  "illustrator_pull_selection",
  "Extract selected vector paths from Adobe Illustrator, normalize to UPM in PostScript direction, and store into a glyph.",
  {
    glyphName: z.string().min(1),
    unicode: z.number().int().min(0).max(0x10ffff).nullable().optional(),
    advanceWidth: z.number().int().min(0).max(16384).default(600)
  },
  async ({ glyphName, unicode, advanceWidth }) => {
    const drawing = (await callIllustratorBridge("illustrator.pullSelection", {
      unitsPerEm: activeProject.metrics.unitsPerEm,
      descender: activeProject.metrics.descender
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
          text: JSON.stringify({ glyphName, contours: contours.length, diagnostics }, null, 2)
        }
      ]
    };
  }
);

server.tool(
  "studio_open_ufo",
  "Load a UFO v3 directory into the active Ductus project.",
  {
    ufoDir: z.string().min(1)
  },
  async ({ ufoDir }) => {
    activeProject = await readUfoDirectory(path.resolve(ufoDir));
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              familyName: activeProject.familyName,
              glyphCount: Object.keys(activeProject.glyphs).length
            },
            null,
            2
          )
        }
      ]
    };
  }
);

server.tool(
  "studio_get_project",
  "Inspect the current Ductus project metadata, axes, masters, glyph inventory, kerning pairs, and OpenType features.",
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

server.tool(
  "studio_audit_project",
  "Run full geometric QA and master compatibility checks across the entire project or a single glyph.",
  {
    glyphName: z.string().optional()
  },
  async ({ glyphName }) => {
    if (glyphName) {
      const glyph = activeProject.glyphs[glyphName];
      if (!glyph) {
        return {
          isError: true,
          content: [{ type: "text", text: `Glyph '${glyphName}' not found.` }]
        };
      }
      const diagnostics = [
        ...auditGlyph(glyph),
        ...checkCompatibility(activeProject, glyphName)
      ];
      return {
        content: [{ type: "text", text: JSON.stringify({ glyphName, diagnostics }, null, 2) }]
      };
    }
    const diagnostics = auditProject(activeProject);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ count: diagnostics.length, diagnostics }, null, 2)
        }
      ]
    };
  }
);

server.tool(
  "studio_fix_outline",
  "Normalize contour direction (PostScript winding) and insert missing cubic extrema on a glyph.",
  {
    glyphName: z.string().min(1)
  },
  async ({ glyphName }) => {
    const g = activeProject.glyphs[glyphName];
    if (!g) {
      return { isError: true, content: [{ type: "text", text: `Glyph '${glyphName}' not found.` }] };
    }
    const fixedContours = addExtremes(correctDirection(g.contours));
    activeProject = {
      ...activeProject,
      glyphs: {
        ...activeProject.glyphs,
        [glyphName]: { ...g, contours: fixedContours }
      }
    };
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { glyphName, contours: fixedContours.length, diagnostics: auditGlyph(activeProject.glyphs[glyphName]) },
            null,
            2
          )
        }
      ]
    };
  }
);

server.tool(
  "studio_set_metrics",
  "Update glyph sidebearings (LSB / RSB) or apply metrics keys across the project.",
  {
    glyphName: z.string().optional(),
    lsb: z.number().int().optional(),
    rsb: z.number().int().optional(),
    applyKeys: z.boolean().default(false)
  },
  async ({ glyphName, lsb, rsb, applyKeys }) => {
    if (glyphName && (lsb !== undefined || rsb !== undefined)) {
      activeProject = setSidebearings(activeProject, glyphName, { lsb, rsb });
    }
    if (applyKeys) {
      const res = applyMetricsKeys(activeProject, glyphName ? [glyphName] : undefined);
      activeProject = res.project;
      return { content: [{ type: "text", text: JSON.stringify({ changed: res.changed, errors: res.errors }, null, 2) }] };
    }
    return { content: [{ type: "text", text: JSON.stringify({ status: "updated" }) }] };
  }
);

server.tool(
  "studio_build_composites",
  "Automatically build accented and composite glyphs (Latin-1 + Latin Extended-A including Turkish) using anchor attachment.",
  {
    overwrite: z.boolean().default(false)
  },
  async ({ overwrite }) => {
    const res = buildAllComposites(activeProject, { overwrite });
    activeProject = res.project;
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ built: res.built, skipped: res.skipped }, null, 2)
        }
      ]
    };
  }
);

server.tool(
  "studio_set_kerning",
  "Add, update, or remove (value = 0) a horizontal kerning pair or kerning class pair, or define a kerning class.",
  {
    left: z.string().min(1),
    right: z.string().min(1),
    value: z.number().int().min(-4000).max(4000)
  },
  async ({ left, right, value }) => {
    activeProject = setKerningPair(activeProject, left, right, value);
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

server.tool(
  "studio_set_kerning_class",
  "Create or update a left or right kerning class.",
  {
    side: z.enum(["left", "right"]),
    className: z.string().min(1),
    glyphNames: z.array(z.string().min(1))
  },
  async ({ side, className, glyphNames }) => {
    activeProject = setGlyphClass(activeProject, side, className, glyphNames);
    return { content: [{ type: "text", text: JSON.stringify({ side, className, count: glyphNames.length }) }] };
  }
);

server.tool(
  "studio_generate_features",
  "Generate complete Adobe FEA feature code from project kerning, anchors, and glyph names.",
  {},
  async () => {
    return { content: [{ type: "text", text: generateFeatures(activeProject) }] };
  }
);

server.tool(
  "studio_interpolate",
  "Interpolate a glyph at a variable axis location or instantiate a static project.",
  {
    location: z.record(z.number()),
    glyphName: z.string().optional(),
    instantiateStyleName: z.string().optional()
  },
  async ({ location, glyphName, instantiateStyleName }) => {
    if (instantiateStyleName) {
      activeProject = instantiateProject(activeProject, location, instantiateStyleName);
      return { content: [{ type: "text", text: JSON.stringify({ instantiated: instantiateStyleName }) }] };
    }
    if (!glyphName) {
      return { isError: true, content: [{ type: "text", text: "Provide glyphName or instantiateStyleName." }] };
    }
    const layer = interpolateGlyph(activeProject, glyphName, location);
    return { content: [{ type: "text", text: JSON.stringify({ glyphName, location, layer }, null, 2) }] };
  }
);

server.tool(
  "studio_export_ufo",
  "Export the active project as UFO v3 master directories plus a .designspace manifest.",
  {
    outputDir: z.string().min(1)
  },
  async ({ outputDir }) => {
    const res = await writeUfoSources(activeProject, path.resolve(outputDir));
    return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
  }
);

server.tool(
  "studio_compile_ttf",
  "Compile the active project directly into a TrueType (.ttf) file with the built-in compiler (TypeScript with the C++ native core), including the GSUB and GPOS features generated from the project (kern, mark and mkmk from the project data unless they are hand-written or switched off).",
  {
    outputPath: z.string().min(1),
    quadraticTolerance: z.number().positive().default(1)
  },
  async ({ outputPath, quadraticTolerance }) => {
    const resolved = path.resolve(outputPath);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    const fromData = (tag: string) => {
      const spec = activeProject.features.find((f) => f.tag === tag);
      return (spec?.enabled ?? true) && (spec?.autoGenerate ?? true);
    };
    const { bytes, report } = compileTTF(activeProject, {
      format: "ttf",
      quadraticTolerance,
      includeKerning: fromData("kern"),
      includeMarks: fromData("mark"),
      includeMarkToMark: fromData("mkmk"),
      features: generateFeatures(activeProject)
    });
    await fs.writeFile(resolved, bytes);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ outputPath: resolved, byteLength: bytes.byteLength, report }, null, 2)
        }
      ]
    };
  }
);

server.tool(
  "studio_compile_all",
  "Export all requested font formats (ttf, otf, woff2, variable-ttf, variable-woff2, ufo) into outputDir. All of them come from the built-in compiler; fontc or fontTools are used only when the masters cannot be merged or the feature code needs syntax the built-in compiler skips.",
  {
    outputDir: z.string().min(1),
    formats: z
      .array(z.enum(["ttf", "otf", "woff2", "variable-ttf", "variable-woff2", "ufo"]))
      .default(["ttf", "otf", "woff2", "variable-ttf", "ufo"])
  },
  async ({ outputDir, formats }) => {
    const result = await compileAllFormats(activeProject, path.resolve(outputDir), formats);
    return {
      isError: result.some((r) => !r.ok),
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
    };
  }
);

server.tool(
  "studio_compile_fontc",
  "Export UFO v3 + .designspace and compile via fontc.",
  {
    outputDir: z.string().min(1),
    outputFileName: z.string().default("output.ttf")
  },
  async ({ outputDir, outputFileName }) => {
    const resolvedDir = path.resolve(outputDir);
    const { designspacePath } = await writeUfoSources(activeProject, resolvedDir);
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
