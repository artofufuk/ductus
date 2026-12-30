/** Tools that work with the open Illustrator document. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { auditGlyph, defaultMasterId, illustratorDrawingToContours, packProject, unpackProject } from "@ductus/font-engine";
import { FontTransfer, type FontProject, type GlyphData, type GlyphLayer, type IllustratorDrawing } from "@ductus/shared";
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
        advanceWidth: z
          .number()
          .int()
          .min(0)
          .max(16384)
          .optional()
          .describe("Advance width in font units; keeps the existing glyph's width when omitted, or defaults to 600 for a new glyph"),
        masterId: z.string().optional().describe("Target master ID; defaults to the default master"),
      },
    },
    async ({ glyphName, unicode = null, advanceWidth, masterId }) => {
      const defaultId = defaultMasterId(workspace.project);
      const targetMasterId = masterId ?? defaultId;
      const targetMaster = workspace.project.masters.find((m) => m.id === targetMasterId);
      if (masterId !== undefined && !targetMaster) throw new Error(`Master '${masterId}' not found.`);
      const isDefault = targetMasterId === defaultId;
      const { unitsPerEm, descender } = targetMaster?.metrics ?? workspace.project.metrics;

      const drawing = (await bridge.call("illustrator.pullSelection", { unitsPerEm, descender })) as IllustratorDrawing;
      const contours = illustratorDrawingToContours(drawing, true);
      const existing = workspace.project.glyphs[glyphName];

      let width: number;
      let glyph: GlyphData;
      let audited: GlyphData;
      if (isDefault) {
        width = advanceWidth ?? existing?.advanceWidth ?? 600;
        glyph = {
          ...existing,
          name: glyphName,
          unicode: unicode !== null ? unicode : (existing?.unicode ?? null),
          status: existing?.status ?? "draft",
          advanceWidth: width,
          contours,
          anchors: existing?.anchors ?? [],
          // The drawing is the whole letter: parts that it had would be there twice
          components: [],
          sourceDrawing: drawing,
        };
        audited = glyph;
      } else {
        const existingLayer = existing?.layers?.[targetMasterId];
        width = advanceWidth ?? existingLayer?.advanceWidth ?? existing?.advanceWidth ?? 600;
        const layer: GlyphLayer = {
          ...existingLayer,
          advanceWidth: width,
          contours,
          anchors: existingLayer?.anchors ?? [],
          components: [],
        };
        glyph = {
          ...(existing ?? {
            name: glyphName,
            unicode: unicode !== null ? unicode : null,
            status: "draft" as const,
            advanceWidth: width,
            contours: [],
            anchors: [],
            components: [],
          }),
          ...(unicode !== null && { unicode }),
          layers: { ...existing?.layers, [targetMasterId]: layer },
          sourceDrawing: drawing,
        };
        audited = { ...glyph, ...layer, components: [] };
      }
      workspace.setGlyph(glyph);
      return json({
        glyphName,
        ...(masterId !== undefined && { masterId }),
        advanceWidth: width,
        contours: contours.length,
        diagnostics: auditGlyph(audited),
      });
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
      const drawCount = Math.min(glyphNames?.length ?? Object.keys(project.glyphs).length, 1000);
      const drawTimeout = 20_000 + drawCount * 1_500;
      try {
        const { id } = (await bridge.call("panel.drawFontStart", undefined, 20_000)) as { id: string };
        for (const part of packProject(project)) {
          await bridge.call("panel.drawFontPart", { id, part }, 30_000);
        }
        return json(await bridge.call("panel.drawFontFinish", { id, glyphNames }, drawTimeout));
      } catch (error) {
        if (!/Unsupported bridge method/i.test(error instanceof Error ? error.message : String(error))) throw error;
        return json(await bridge.call("panel.drawFont", { project, glyphNames }, drawTimeout));
      }
    }
  );

  server.registerTool(
    "illustrator_read_font",
    { description: "Take over the panel's project, with everything drawn on the artboards, as the active project." },
    async () => {
      let project: FontProject;
      try {
        const { id, partCount } = (await bridge.call("panel.getProjectStart", undefined, 60_000)) as { id: string; partCount: number };
        const font = new FontTransfer();
        for (let index = 0; index < partCount; index++) {
          const { part } = (await bridge.call("panel.getProjectPart", { id, index }, 30_000)) as { part: string };
          font.add(part);
        }
        const unpacked = unpackProject(font.parts);
        if (!unpacked) throw new Error("The project sent by the panel could not be read.");
        project = unpacked;
      } catch (error) {
        if (!/Unsupported bridge method/i.test(error instanceof Error ? error.message : String(error))) throw error;
        project = (await bridge.call("panel.getProject", undefined, 60_000)) as FontProject;
      }
      workspace.project = project;
      const { familyName, styleName, glyphs, kerning } = workspace.project;
      return json({ familyName, styleName, glyphCount: Object.keys(glyphs).length, kerningCount: kerning.length });
    }
  );
}
