/** Tools that work with the open Illustrator document. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { auditGlyph, illustratorDrawingToContours } from "@ductus/font-engine";
import type { FontProject, GlyphData, IllustratorDrawing } from "@ductus/shared";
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
      const existing = workspace.project.glyphs[glyphName];
      const glyph: GlyphData = {
        ...existing,
        name: glyphName,
        unicode: unicode !== null ? unicode : (existing?.unicode ?? null),
        status: existing?.status ?? "draft",
        advanceWidth,
        contours,
        anchors: existing?.anchors ?? [],
        // The drawing is the whole letter: parts that it had would be there twice
        components: [],
        sourceDrawing: drawing,
      };
      workspace.setGlyph(glyph);
      return json({ glyphName, contours: contours.length, diagnostics: auditGlyph(glyph) });
    }
  );

  server.registerTool(
    "illustrator_send_font",
    {
      description:
        "Send the active project to the Ductus panel and draw its glyphs on artboards of the open Illustrator document, one per glyph, where they can be edited by hand. Replaces the panel's project and the outlines of glyphs with the same name. Composites come along without an artboard.",
      inputSchema: { glyphNames: z.array(z.string().min(1)).optional().describe("Draw only these; the whole project is sent all the same") },
    },
    async ({ glyphNames }) => {
      for (const name of glyphNames ?? []) workspace.glyph(name);
      const { project } = workspace;
      const count = glyphNames?.length ?? Object.keys(project.glyphs).length;
      return json(await bridge.call("panel.drawFont", { project, glyphNames }, 20_000 + count * 1_500));
    }
  );

  server.registerTool(
    "illustrator_read_font",
    { description: "Take over the panel's project, with everything drawn on the artboards, as the active project." },
    async () => {
      workspace.project = (await bridge.call("panel.getProject", undefined, 60_000)) as FontProject;
      const { familyName, styleName, glyphs, kerning } = workspace.project;
      return json({ familyName, styleName, glyphCount: Object.keys(glyphs).length, kerningCount: kerning.length });
    }
  );
}
