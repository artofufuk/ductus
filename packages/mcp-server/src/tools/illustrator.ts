/** Tools that work with the open Illustrator document. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { auditGlyph, illustratorDrawingToContours } from "@ductus/font-engine";
import type { GlyphData, IllustratorDrawing } from "@ductus/shared";
import type { IllustratorBridge } from "../bridge.js";
import type { Workspace } from "../project.js";
import { json } from "./result.js";

export function registerIllustratorTools(server: McpServer, workspace: Workspace, bridge: IllustratorBridge): void {
  server.registerTool(
    "illustrator_status",
    { description: "Check whether Adobe Illustrator's Ductus panel is connected and return active document, artboard, layers, and metric guides." },
    async () => {
      try {
        return json(await bridge.call("illustrator.status"));
      } catch (error) {
        return json({
          connected: false,
          wsPort: bridge.port,
          glyphometryMcpBin: process.env.GLYPHOMETRY_MCP_BIN ?? null,
          fontcBin: process.env.FONTC_BIN ?? "fontc",
          note: error instanceof Error ? error.message : String(error),
        });
      }
    }
  );

  server.registerTool(
    "illustrator_pull_selection",
    {
      description: "Extract selected vector paths from Adobe Illustrator, normalize to UPM in PostScript direction, and store into a glyph.",
      inputSchema: {
        glyphName: z.string().min(1),
        unicode: z.number().int().min(0).max(0x10ffff).nullable().optional(),
        advanceWidth: z.number().int().min(0).max(16384).default(600),
      },
    },
    async ({ glyphName, unicode = null, advanceWidth }) => {
      const { unitsPerEm, descender } = workspace.project.metrics;
      const drawing = (await bridge.call("illustrator.pullSelection", { unitsPerEm, descender })) as IllustratorDrawing;
      const contours = illustratorDrawingToContours(drawing, true);
      const glyph: GlyphData = {
        name: glyphName,
        unicode,
        status: "draft",
        advanceWidth,
        contours,
        anchors: [],
        components: [],
        sourceDrawing: drawing,
      };
      workspace.setGlyph(glyph);
      return json({ glyphName, contours: contours.length, diagnostics: auditGlyph(glyph) });
    }
  );
}
