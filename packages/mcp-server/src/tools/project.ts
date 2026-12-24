/** Tools that open, inspect, check and change the project. */
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  addExtremes,
  applyMetricsKeys,
  auditGlyph,
  auditProject,
  buildAllComposites,
  checkCompatibility,
  correctDirection,
  generateFeatures,
  instantiateProject,
  interpolateGlyph,
  setGlyphClass,
  setKerningPair,
  setSidebearings,
} from "@ductus/font-engine";
import { readUfoDirectory } from "@ductus/font-engine/node";
import type { Workspace } from "../project.js";
import { json, text } from "./result.js";

export function registerProjectTools(server: McpServer, workspace: Workspace): void {
  server.tool("studio_open_ufo", "Load a UFO v3 directory into the active Ductus project.", { ufoDir: z.string().min(1) }, async ({ ufoDir }) => {
    workspace.project = await readUfoDirectory(path.resolve(ufoDir));
    const { familyName, glyphs } = workspace.project;
    return json({ familyName, glyphCount: Object.keys(glyphs).length });
  });

  server.tool(
    "studio_get_project",
    "Inspect the current Ductus project metadata, axes, masters, glyph inventory, kerning pairs, and OpenType features.",
    {},
    async () => {
      const { familyName, styleName, postscriptName, metrics, axes, masters, glyphs, kerning, features } = workspace.project;
      const glyphNames = Object.keys(glyphs);
      return json({
        familyName,
        styleName,
        postscriptName,
        metrics,
        axes,
        masters: masters.map(({ id, name, illustratorLayerName: layer, location }) => ({ id, name, layer, location })),
        glyphCount: glyphNames.length,
        glyphNames,
        kerningCount: kerning.length,
        features: features.map(({ tag, enabled, autoGenerate }) => ({ tag, enabled, autoGenerate })),
      });
    }
  );

  server.tool(
    "studio_audit_project",
    "Run full geometric QA and master compatibility checks across the entire project or a single glyph.",
    { glyphName: z.string().optional() },
    async ({ glyphName }) => {
      if (glyphName) {
        const diagnostics = [...auditGlyph(workspace.glyph(glyphName)), ...checkCompatibility(workspace.project, glyphName)];
        return json({ glyphName, diagnostics });
      }
      const diagnostics = auditProject(workspace.project);
      return json({ count: diagnostics.length, diagnostics });
    }
  );

  server.tool(
    "studio_fix_outline",
    "Normalize contour direction (PostScript winding) and insert missing cubic extrema on a glyph.",
    { glyphName: z.string().min(1) },
    async ({ glyphName }) => {
      const glyph = workspace.glyph(glyphName);
      const fixed = { ...glyph, contours: addExtremes(correctDirection(glyph.contours)) };
      workspace.setGlyph(fixed);
      return json({ glyphName, contours: fixed.contours.length, diagnostics: auditGlyph(fixed) });
    }
  );

  server.tool(
    "studio_set_metrics",
    "Update glyph sidebearings (LSB / RSB) or apply metrics keys across the project.",
    {
      glyphName: z.string().optional(),
      lsb: z.number().int().optional(),
      rsb: z.number().int().optional(),
      applyKeys: z.boolean().default(false),
    },
    async ({ glyphName, lsb, rsb, applyKeys }) => {
      if (glyphName && (lsb !== undefined || rsb !== undefined)) {
        workspace.project = setSidebearings(workspace.project, glyphName, { lsb, rsb });
      }
      if (!applyKeys) return json({ status: "updated" });
      const { project, changed, errors } = applyMetricsKeys(workspace.project, glyphName ? [glyphName] : undefined);
      workspace.project = project;
      return json({ changed, errors });
    }
  );

  server.tool(
    "studio_build_composites",
    "Automatically build accented and composite glyphs (Latin-1 + Latin Extended-A including Turkish) using anchor attachment.",
    { overwrite: z.boolean().default(false) },
    async ({ overwrite }) => {
      const { project, built, skipped } = buildAllComposites(workspace.project, { overwrite });
      workspace.project = project;
      return json({ built, skipped });
    }
  );

  server.tool(
    "studio_set_kerning",
    "Add, update, or remove (value = 0) a horizontal kerning pair or kerning class pair.",
    {
      left: z.string().min(1),
      right: z.string().min(1),
      value: z.number().int().min(-4000).max(4000),
    },
    async ({ left, right, value }) => {
      workspace.project = setKerningPair(workspace.project, left, right, value);
      return json({ updated: { left, right, value }, totalPairs: workspace.project.kerning.length });
    }
  );

  server.tool(
    "studio_set_kerning_class",
    "Create or update a left or right kerning class.",
    {
      side: z.enum(["left", "right"]),
      className: z.string().min(1),
      glyphNames: z.array(z.string().min(1)),
    },
    async ({ side, className, glyphNames }) => {
      workspace.project = setGlyphClass(workspace.project, side, className, glyphNames);
      return json({ side, className, count: glyphNames.length });
    }
  );

  server.tool(
    "studio_generate_features",
    "Generate complete Adobe FEA feature code from project kerning, anchors, and glyph names.",
    {},
    async () => text(generateFeatures(workspace.project))
  );

  server.tool(
    "studio_interpolate",
    "Interpolate a glyph at a variable axis location or instantiate a static project.",
    {
      location: z.record(z.string(), z.number()),
      glyphName: z.string().optional(),
      instantiateStyleName: z.string().optional(),
    },
    async ({ location, glyphName, instantiateStyleName }) => {
      if (instantiateStyleName) {
        workspace.project = instantiateProject(workspace.project, location, instantiateStyleName);
        return json({ instantiated: instantiateStyleName });
      }
      if (!glyphName) throw new Error("Provide glyphName or instantiateStyleName.");
      return json({ glyphName, location, layer: interpolateGlyph(workspace.project, glyphName, location) });
    }
  );
}
