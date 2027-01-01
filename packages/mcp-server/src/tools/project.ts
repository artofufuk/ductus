/** Tools that open, inspect, check and change the project. */
import fs from "node:fs";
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
  defaultMasterId,
  generateFeatures,
  instantiateProject,
  interpolateGlyph,
  kerningOfMaster,
  listFonts,
  masterLayer,
  setGlyphClass,
  setKerningPair,
  setSidebearings,
} from "@ductus/font-engine";
import { openFontFile, readUfoDirectory } from "@ductus/font-engine/node";
import zlib from "node:zlib";
import type { Workspace } from "../project.js";
import { json, text } from "./result.js";

export function registerProjectTools(server: McpServer, workspace: Workspace): void {
  server.registerTool(
    "studio_open_font",
    {
      description:
        "Open a font or font source from disk as the active Ductus project: .otf, .ttf, .ttc, .otc, .woff, .woff2 (including variable fonts and font collections), .glyphs and .glyphspackage, .ufo, or .designspace with its UFOs. For collections, pass `fontIndex` (0-based, default 0) to pick a font; the answer includes `fonts` listing every face in the collection. Kerning, anchors and OpenType features are read too; `warnings` lists what the file has and the project cannot hold.",
      inputSchema: {
        path: z.string().min(1),
        fontIndex: z.number().int().min(0).optional(),
      },
    },
    async ({ path: file, fontIndex }) => {
      const resolved = path.resolve(file);
      const isBinary = /\.(otf|ttf|ttc|otc|woff2?)$/i.test(resolved);
      let bytes: Uint8Array | undefined;
      let fonts: ReturnType<typeof listFonts> | undefined;
      if (isBinary) {
        bytes = new Uint8Array(fs.readFileSync(resolved));
        fonts = listFonts(bytes, {
          inflate: (data, maxOutputLength) => new Uint8Array(zlib.inflateSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
          brotliDecompress: (data, maxOutputLength) => new Uint8Array(zlib.brotliDecompressSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
        });
      }
      const { project, warnings } = openFontFile(resolved, {
        ...(fontIndex !== undefined && { fontIndex }),
        ...(bytes && { bytes }),
      });
      workspace.project = project;
      const { familyName, styleName, glyphs, masters, axes, kerning, features } = project;
      return json({
        familyName,
        styleName,
        glyphCount: Object.keys(glyphs).length,
        masters: masters.map(({ name, location }) => ({ name, location })),
        axes: axes.map(({ tag, min, default: def, max }) => ({ tag, min, default: def, max })),
        kerningCount: kerning.length,
        features: features.filter(({ enabled }) => enabled).map(({ tag }) => tag),
        ...(fonts && fonts.length > 1 && { fontIndex: fontIndex ?? 0, fonts }),
        warnings,
      });
    }
  );

  server.registerTool(
    "studio_open_ufo",
    {
      description: "Load a UFO v3 directory into the active Ductus project. `warnings` lists what was not read.",
      inputSchema: { ufoDir: z.string().min(1) },
    },
    async ({ ufoDir }) => {
      const warnings: string[] = [];
      workspace.project = await readUfoDirectory(path.resolve(ufoDir), warnings);
      const { familyName, glyphs } = workspace.project;
      return json({ familyName, glyphCount: Object.keys(glyphs).length, warnings });
    }
  );

  server.registerTool(
    "studio_get_project",
    { description: "Inspect the current Ductus project metadata, axes, masters, glyph inventory, kerning pairs, and OpenType features." },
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

  server.registerTool(
    "studio_audit_project",
    {
      description: "Run full geometric QA and master compatibility checks across the entire project or a single glyph.",
      inputSchema: { glyphName: z.string().optional() },
    },
    async ({ glyphName }) => {
      if (glyphName) {
        const diagnostics = [...auditGlyph(workspace.glyph(glyphName)), ...checkCompatibility(workspace.project, glyphName)];
        return json({ glyphName, diagnostics });
      }
      const diagnostics = auditProject(workspace.project);
      return json({ count: diagnostics.length, diagnostics });
    }
  );

  server.registerTool(
    "studio_fix_outline",
    {
      description: "Normalize contour direction (PostScript winding) and insert missing cubic extrema on a glyph.",
      inputSchema: { glyphName: z.string().min(1), masterId: z.string().optional() },
    },
    async ({ glyphName, masterId }) => {
      const glyph = workspace.glyph(glyphName);
      const id = masterId ?? defaultMasterId(workspace.project);
      if (!workspace.project.masters.some((m) => m.id === id)) throw new Error(`Master '${id}' not found.`);
      const isDefault = id === defaultMasterId(workspace.project);
      const layer = masterLayer(workspace.project, glyphName, id);
      if (!layer) throw new Error(`Glyph '${glyphName}' has no layer for master '${id}'.`);
      const contours = addExtremes(correctDirection(layer.contours));
      const fixed = isDefault
        ? { ...glyph, contours }
        : { ...glyph, layers: { ...glyph.layers, [id]: { ...layer, contours } } };
      workspace.setGlyph(fixed);
      return json({ glyphName, masterId: id, contours: contours.length, diagnostics: auditGlyph({ ...fixed, ...layer, contours, components: layer.components ?? [] }) });
    }
  );

  server.registerTool(
    "studio_set_metrics",
    {
      description: "Update glyph sidebearings (LSB / RSB) or apply metrics keys across the project.",
      inputSchema: {
        glyphName: z.string().optional(),
        lsb: z.number().int().optional(),
        rsb: z.number().int().optional(),
        masterId: z.string().optional(),
        applyKeys: z.boolean().default(false),
      },
    },
    async ({ glyphName, lsb, rsb, masterId, applyKeys }) => {
      if (masterId !== undefined && !workspace.project.masters.some((m) => m.id === masterId)) throw new Error(`Master '${masterId}' not found.`);
      if (glyphName && (lsb !== undefined || rsb !== undefined)) {
        workspace.project = setSidebearings(workspace.project, glyphName, { lsb, rsb }, masterId);
      }
      if (!applyKeys) return json({ status: "updated" });
      const { project, changed, errors } = applyMetricsKeys(workspace.project, glyphName ? [glyphName] : undefined);
      workspace.project = project;
      return json({ changed, errors });
    }
  );

  server.registerTool(
    "studio_build_composites",
    {
      description: "Automatically build accented and composite glyphs (Latin-1 + Latin Extended-A including Turkish) using anchor attachment.",
      inputSchema: { overwrite: z.boolean().default(false) },
    },
    async ({ overwrite }) => {
      const { project, built, skipped, drawn, incomplete } = buildAllComposites(workspace.project, { overwrite });
      workspace.project = project;
      return json({ built, skipped, drawn, incomplete });
    }
  );

  server.registerTool(
    "studio_set_kerning",
    {
      description: "Add, update, or remove (value = 0) a horizontal kerning pair or kerning class pair. With masterId it changes the kerning of that master, which begins with the values it had without; a variable font interpolates between them.",
      inputSchema: {
        left: z.string().min(1),
        right: z.string().min(1),
        value: z.number().int().min(-4000).max(4000),
        masterId: z.string().optional(),
      },
    },
    async ({ left, right, value, masterId }) => {
      if (masterId !== undefined && !workspace.project.masters.some(({ id }) => id === masterId)) throw new Error(`Master '${masterId}' not found.`);
      workspace.project = setKerningPair(workspace.project, left, right, value, masterId);
      return json({ updated: { left, right, value }, totalPairs: kerningOfMaster(workspace.project, masterId ?? defaultMasterId(workspace.project)).length });
    }
  );

  server.registerTool(
    "studio_set_kerning_class",
    {
      description: "Create or update a left or right kerning class.",
      inputSchema: {
        side: z.enum(["left", "right"]),
        className: z.string().min(1),
        glyphNames: z.array(z.string().min(1)),
      },
    },
    async ({ side, className, glyphNames }) => {
      workspace.project = setGlyphClass(workspace.project, side, className, glyphNames);
      return json({ side, className, count: glyphNames.length });
    }
  );

  server.registerTool(
    "studio_generate_features",
    { description: "Generate complete Adobe FEA feature code from project kerning, anchors, and glyph names." },
    async () => text(generateFeatures(workspace.project))
  );

  server.registerTool(
    "studio_interpolate",
    {
      description: "Interpolate a glyph at a variable axis location or instantiate a static project.",
      inputSchema: {
        location: z.record(z.string(), z.number()),
        glyphName: z.string().optional(),
        instantiateStyleName: z.string().optional(),
      },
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
