/** Tools that write sources and fonts to disk. */
import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { compileAllFormats, compileStaticFont, compileWithFontc, writeUfoSources } from "@ductus/font-engine/node";
import type { Workspace } from "../project.js";
import { json } from "./result.js";

const autohint = z.boolean().default(true).describe("Hint static fonts for small sizes, with zones and stems measured from the letters");
const removeOverlapsOpt = z.boolean().default(false).describe("Remove overlapping contours on static fonts with exact cubic-Bezier boolean union");
const subsetSchema = z
  .object({
    codepoints: z.array(z.number().int().min(0).max(0x10ffff)).optional(),
    glyphs: z.array(z.string().min(1)).optional(),
    keepFeatures: z.boolean().optional(),
  })
  .optional()
  .describe("Keep only these characters or glyphs, with their closure");

function cleanSubset(subset: z.infer<typeof subsetSchema>) {
  if (!subset) return undefined;
  return {
    ...(subset.codepoints !== undefined && { codepoints: subset.codepoints }),
    ...(subset.glyphs !== undefined && { glyphs: subset.glyphs }),
    ...(subset.keepFeatures !== undefined && { keepFeatures: subset.keepFeatures }),
  };
}

export function registerExportTools(server: McpServer, workspace: Workspace): void {
  server.registerTool(
    "studio_export_ufo",
    {
      description: "Export the active project as UFO v3 master directories plus a .designspace manifest.",
      inputSchema: { outputDir: z.string().min(1) },
    },
    async ({ outputDir }) => json(await writeUfoSources(workspace.project, path.resolve(outputDir)))
  );

  server.registerTool(
    "studio_compile_ttf",
    {
      description: "Compile the active project directly into a TrueType (.ttf) file with the built-in compiler (TypeScript with the C++ native core), including the GSUB and GPOS features generated from the project (kern, mark and mkmk from the project data unless they are hand-written or switched off).",
      inputSchema: {
        outputPath: z.string().min(1),
        quadraticTolerance: z.number().positive().default(1),
        autohint,
        removeOverlaps: removeOverlapsOpt,
        subset: subsetSchema,
      },
    },
    async ({ outputPath, quadraticTolerance, autohint, removeOverlaps, subset }) => {
      const resolved = path.resolve(outputPath);
      const picked = cleanSubset(subset);
      const { bytes, report } = compileStaticFont(workspace.project, "ttf", { quadraticTolerance, autohint, removeOverlaps, ...(picked && { subset: picked }) });
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, bytes);
      return json({ outputPath: resolved, byteLength: bytes.byteLength, report });
    }
  );

  server.registerTool(
    "studio_compile_all",
    {
      description: "Export all requested font formats (ttf, otf, woff2, variable-ttf, variable-otf, variable-woff2, ufo, and glyphs for the Glyphs app) into outputDir. All of them come from the built-in compiler; feature code it cannot compile is listed in the warnings of a format, and masters it cannot merge give an error that says why.",
      inputSchema: {
        outputDir: z.string().min(1),
        formats: z
          .array(z.enum(["ttf", "otf", "woff2", "variable-ttf", "variable-otf", "variable-woff2", "ufo", "glyphs"]))
          .default(["ttf", "otf", "woff2", "variable-ttf", "ufo"]),
        autohint,
        removeOverlaps: removeOverlapsOpt,
        subset: subsetSchema,
      },
    },
    async ({ outputDir, formats, autohint, removeOverlaps, subset }) => {
      const picked = cleanSubset(subset);
      const results = await compileAllFormats(workspace.project, path.resolve(outputDir), formats, { autohint, removeOverlaps, ...(picked && { subset: picked }) });
      return json(results, results.some(({ ok }) => !ok));
    }
  );

  server.registerTool(
    "studio_compile_fontc",
    {
      description: "Export UFO v3 + .designspace and compile via fontc.",
      inputSchema: {
        outputDir: z.string().min(1),
        outputFileName: z.string().default("output.ttf"),
      },
    },
    async ({ outputDir, outputFileName }) => {
      const directory = path.resolve(outputDir);
      const { designspacePath } = await writeUfoSources(workspace.project, directory);
      const result = await compileWithFontc(designspacePath, path.join(directory, outputFileName));
      return json(result, !result.ok);
    }
  );
}
