/** Tools to design a font from nothing: names, glyphs, masters, spacing and a look at the result. */
import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  auditGlyph,
  autoKernProject,
  autoSpaceProject,
  codepointForGlyphName,
  contoursBounds,
  contoursFromSvgPath,
  correctDirection,
  decomposeGlyph,
  defaultMasterId,
  kerningOfMaster,
  glyphNameForCodepoint,
  instantiateProject,
  masterLayer,
  measureStems,
  roundContours,
  svgPathFromContours,
  withoutKerningOf,
} from "@ductus/font-engine";
import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { UNTITLED, type Workspace } from "../project.js";
import { renderText } from "../render.js";
import { json, picture } from "./result.js";

const codePoint = z.number().int().min(0).max(0x10ffff);
const units = z.number().min(-16384).max(16384);

const metrics = z.object({
  unitsPerEm: z.number().int().min(16).max(16384),
  ascender: units,
  descender: units,
  capHeight: units,
  xHeight: units,
  italicAngle: z.number(),
  lineGap: units,
});

const names = z.object({
  styleName: z.string().min(1),
  postscriptName: z.string().regex(/^[\x21-\x7e]+$/, "ASCII without spaces"),
  versionMajor: z.number().int().min(0),
  versionMinor: z.number().int().min(0).max(999),
  designer: z.string(),
  designerURL: z.string(),
  manufacturer: z.string(),
  copyright: z.string(),
  license: z.string(),
  licenseURL: z.string(),
  vendorID: z.string().max(4),
  description: z.string(),
  sampleText: z.string(),
});

const glyphInput = z.object({
  name: z.string().min(1).optional().describe("Glyph name such as A, adieresis, A.ss01 or f_i; follows from character when left out"),
  character: z.string().optional(),
  unicode: codePoint.nullable().optional(),
  unicodes: z.array(codePoint).optional().describe("Further code points for the same glyph"),
  path: z.string().optional().describe("SVG path data in font units with y UPWARDS, baseline at 0. Every closed shape is a contour; a contour inside another is a counter. Parts may overlap"),
  colorPaths: z
    .array(z.object({ path: z.string().min(1), fill: z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).optional() }))
    .min(1)
    .optional()
    .describe("For a color font, instead of path: parts from back to front, each with its fill (#rrggbb or #rrggbbaa); without one a part has the color of the text"),
  advanceWidth: units.min(0).optional(),
  anchors: z.array(z.object({ name: z.string().min(1), x: units, y: units })).optional().describe("top, bottom on letters; _top, _bottom on marks"),
  components: z.array(z.object({ baseGlyph: z.string().min(1), xOffset: units.default(0), yOffset: units.default(0), xScale: z.number().optional(), yScale: z.number().optional() })).optional(),
  leftMetricsKey: z.string().optional(),
  rightMetricsKey: z.string().optional(),
  export: z.boolean().optional(),
});

/** An object without the fields that a client left out. */
function given<T extends object>(input: T | undefined): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(input ?? {}).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

/** Names that a font shares between its files: ASCII, without spaces. */
function postscriptName(family: string, style: string): string {
  const plain = (name: string) =>
    name
      .normalize("NFD")
      .replace(/ı/g, "i")
      .replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, "");
  return `${plain(family) || "Untitled"}-${plain(style) || "Regular"}`;
}

/** What a client wants to know about a glyph that it drew. */
function describeGlyph(project: FontProject, name: string, masterId: string) {
  const layer = masterLayer(project, name, masterId);
  const contours = decomposeGlyph(project, name, masterId);
  const box = contoursBounds(contours);
  return {
    name,
    unicode: project.glyphs[name].unicode,
    advanceWidth: layer?.advanceWidth ?? null,
    ...(box && {
      lsb: Math.round(box.xMin),
      rsb: Math.round((layer?.advanceWidth ?? 0) - box.xMax),
      yMin: Math.round(box.yMin),
      yMax: Math.round(box.yMax),
    }),
    contours: contours.length,
    stems: measureStems(contours),
  };
}

function withGlyph(project: FontProject, input: z.infer<typeof glyphInput>, masterId: string): { project: FontProject; name: string } {
  const fromCharacter = input.character ? (input.character.codePointAt(0) ?? null) : null;
  const name = input.name ?? (fromCharacter !== null ? glyphNameForCodepoint(fromCharacter) : undefined);
  if (!name) throw new Error("A glyph needs a name or a character.");
  const existing = project.glyphs[name];
  const isDefault = masterId === defaultMasterId(project);
  if (!isDefault && !existing) throw new Error(`Draw '${name}' in the default master first.`);

  const before: GlyphLayer = masterLayer(project, name, masterId) ?? { advanceWidth: 600, contours: [], anchors: [], components: [] };
  let contours = before.contours;
  if (input.path !== undefined || input.colorPaths) {
    // The first contour lies in front
    const parts = input.colorPaths ? [...input.colorPaths].reverse() : [{ path: input.path!, fill: undefined }];
    try {
      const drawn = parts.flatMap(({ path, fill }) => contoursFromSvgPath(path).map((contour) => (fill ? { ...contour, fill: fill.toLowerCase() } : contour)));
      contours = roundContours(correctDirection(drawn));
    } catch (error) {
      throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const layer: GlyphLayer = {
    advanceWidth: Math.round(input.advanceWidth ?? before.advanceWidth),
    contours,
    anchors: input.anchors ?? before.anchors,
    components: input.components?.map(({ baseGlyph, xOffset, yOffset, ...scale }) => ({ baseGlyph, xOffset, yOffset, ...given(scale) })) ?? before.components ?? [],
  };
  const base: GlyphData = existing ?? { name, unicode: null, status: "draft", advanceWidth: 0, contours: [], anchors: [], components: [] };
  const unicode = input.unicode !== undefined ? input.unicode : (fromCharacter ?? existing?.unicode ?? codepointForGlyphName(name));
  const glyph: GlyphData = {
    ...base,
    unicode,
    ...(unicode !== null && { character: String.fromCodePoint(unicode) }),
    ...(input.unicodes && { unicodes: input.unicodes }),
    ...(input.leftMetricsKey !== undefined && { leftMetricsKey: input.leftMetricsKey }),
    ...(input.rightMetricsKey !== undefined && { rightMetricsKey: input.rightMetricsKey }),
    ...(input.export !== undefined && { export: input.export }),
    ...(isDefault ? { ...layer, components: layer.components ?? [] } : { layers: { ...base.layers, [masterId]: layer } }),
  };
  return { project: { ...project, glyphs: { ...project.glyphs, [name]: glyph } }, name };
}

export function registerDesignTools(server: McpServer, workspace: Workspace): void {
  const master = (id: string | undefined): string => {
    const { project } = workspace;
    if (id === undefined) return defaultMasterId(project);
    if (!project.masters.some((candidate) => candidate.id === id)) throw new Error(`Master '${id}' not found. There are: ${project.masters.map((m) => m.id).join(", ")}.`);
    return id;
  };

  server.registerTool(
    "studio_new_font",
    {
      description: "Start an empty font and make it the active project. The one before is gone unless it was exported.",
      inputSchema: { familyName: z.string().min(1), names: names.partial().optional(), metrics: metrics.partial().optional() },
    },
    async ({ familyName, names: nameInput, metrics: metricInput }) => {
      const credits = given(nameInput);
      const styleName = credits.styleName ?? "Regular";
      const lines = { ...UNTITLED.metrics, ...given(metricInput) };
      const space: GlyphData = { name: "space", unicode: 0x20, character: " ", status: "approved", advanceWidth: Math.round(lines.unitsPerEm / 4), contours: [], anchors: [], components: [] };
      workspace.project = {
        ...UNTITLED,
        axes: [],
        familyName,
        ...credits,
        styleName,
        postscriptName: credits.postscriptName ?? postscriptName(familyName, styleName),
        metrics: lines,
        masters: [{ id: "regular", name: styleName, illustratorLayerName: "Master_Regular", location: {}, metrics: lines }],
        glyphs: { space },
      };
      return json({ familyName, styleName, postscriptName: workspace.project.postscriptName, metrics: lines });
    }
  );

  server.registerTool(
    "studio_set_font_info",
    {
      description: "Change names, credits or vertical metrics of the active font. What is left out stays.",
      inputSchema: { familyName: z.string().min(1).optional(), names: names.partial().optional(), metrics: metrics.partial().optional() },
    },
    async ({ familyName, names: nameInput, metrics: metricInput }) => {
      const { project } = workspace;
      const lines = { ...project.metrics, ...given(metricInput) };
      workspace.project = {
        ...project,
        ...(familyName !== undefined && { familyName }),
        ...given(nameInput),
        metrics: lines,
        masters: project.masters.map((item) => ({ ...item, metrics: { ...item.metrics, ...given(metricInput) } })),
      };
      return json({ familyName: workspace.project.familyName, styleName: workspace.project.styleName, metrics: lines });
    }
  );

  server.registerTool(
    "studio_set_design_space",
    {
      description: "Set axes, masters and named instances of a variable font. Each further master is drawn with studio_set_glyphs and its masterId, with the same contours and points as the default one.",
      inputSchema: {
        axes: z.array(z.object({ tag: z.string().length(4), name: z.string().min(1), min: z.number(), default: z.number(), max: z.number() })).min(1),
        masters: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), location: z.record(z.string(), z.number()) })).min(1).describe("One of them has to be at the default of every axis"),
        instances: z.array(z.object({ name: z.string().min(1), location: z.record(z.string(), z.number()) })).default([]),
      },
    },
    async ({ axes, masters, instances }) => {
      const { project } = workspace;
      const isDefault = (location: Record<string, number>) => axes.every((axis) => (location[axis.tag] ?? axis.default) === axis.default);
      const first = masters.find(({ location }) => isDefault(location));
      if (!first) throw new Error("No master is at the default of every axis.");
      const existing = new Map(project.masters.map((item) => [item.id, item]));
      workspace.project = {
        ...project,
        axes,
        instances,
        activeMasterId: first.id,
        masters: masters.map((item) => {
          const prev = existing.get(item.id);
          return {
            ...prev,
            ...item,
            illustratorLayerName: prev?.illustratorLayerName ?? `Master_${item.name.replace(/\s+/g, "")}`,
            metrics: prev?.metrics ?? project.metrics,
          };
        }),
      };
      return json({ axes: axes.map(({ tag }) => tag), masters: masters.map(({ id }) => id), defaultMaster: first.id });
    }
  );

  server.registerTool(
    "studio_set_glyphs",
    {
      description:
        "Draw or change glyphs. Fields that are left out stay as they are. Direction of the contours is corrected and coordinates are rounded. Answers with bounds, sidebearings, stem widths and problems of each. Look at the result with studio_preview.",
      inputSchema: { glyphs: z.array(glyphInput).min(1).max(300), masterId: z.string().optional() },
    },
    async ({ glyphs, masterId }) => {
      const id = master(masterId);
      let { project } = workspace;
      const drawn: string[] = [];
      for (const input of glyphs) {
        const result = withGlyph(project, input, id);
        project = result.project;
        drawn.push(result.name);
      }
      workspace.project = project;
      return json(
        drawn.map((name) => {
          const layer = masterLayer(project, name, id);
          const problems = layer ? auditGlyph({ ...project.glyphs[name], ...layer, components: layer.components ?? [] }) : [];
          return { ...describeGlyph(project, name, id), problems: problems.filter(({ severity }) => severity !== "info").map(({ code, message }) => `${code}: ${message}`) };
        })
      );
    }
  );

  server.registerTool(
    "studio_get_glyphs",
    {
      description: "Read glyphs: SVG path data with y upwards, widths, anchors, components and measurements.",
      inputSchema: { names: z.array(z.string().min(1)).min(1).max(100), masterId: z.string().optional() },
    },
    async ({ names: wanted, masterId }) => {
      const id = master(masterId);
      return json(
        wanted.map((name) => {
          workspace.glyph(name);
          const layer = masterLayer(workspace.project, name, id);
          return { ...describeGlyph(workspace.project, name, id), path: svgPathFromContours(layer?.contours ?? []), anchors: layer?.anchors ?? [], components: layer?.components ?? [] };
        })
      );
    }
  );

  server.registerTool(
    "studio_delete_glyphs",
    { description: "Remove glyphs, with the kerning pairs that name them.", inputSchema: { names: z.array(z.string().min(1)).min(1) } },
    async ({ names: unwanted }) => {
      for (const name of unwanted) workspace.glyph(name);
      const gone = new Set(unwanted);
      const project = withoutKerningOf(workspace.project, gone);
      workspace.project = { ...project, glyphs: Object.fromEntries(Object.entries(project.glyphs).filter(([name]) => !gone.has(name))) };
      return json({ deleted: unwanted, glyphCount: Object.keys(workspace.project.glyphs).length });
    }
  );

  server.registerTool(
    "studio_set_feature",
    {
      description:
        "Switch an OpenType feature on or off, or write its code by hand. Without code the feature follows from glyph names (A.ss01, c_t, one.onum), anchors and kerning; studio_generate_features shows the result.",
      inputSchema: { tag: z.string().length(4), enabled: z.boolean().default(true), code: z.string().optional().describe("Statements inside the feature block, such as 'sub O O by O_O;'") },
    },
    async ({ tag, enabled, code }) => {
      const { project } = workspace;
      const feature = { tag, title: tag, enabled, autoGenerate: code === undefined, code: code ?? "" };
      workspace.project = { ...project, features: [...project.features.filter((item) => item.tag !== tag), feature] };
      return json({ tag, enabled, byHand: code !== undefined });
    }
  );

  server.registerTool(
    "studio_auto_space",
    {
      description: "Set the sidebearings of all drawn glyphs from their shapes. baseSidebearing is what a straight side gets; round and diagonal ones get less.",
      inputSchema: { baseSidebearing: units.optional(), minSidebearing: units.optional(), masterId: z.string().optional() },
    },
    async ({ masterId, ...options }) => {
      const { project, spaced } = autoSpaceProject(workspace.project, { ...given(options), masterId: master(masterId) });
      workspace.project = project;
      return json({ spaced: spaced.length });
    }
  );

  server.registerTool(
    "studio_auto_kern",
    {
      description: "Add kerning pairs where the shapes leave more or less room than targetGap.",
      inputSchema: { targetGap: units.optional(), minClearance: units.optional(), threshold: z.number().min(1).optional(), masterId: z.string().optional() },
    },
    async ({ masterId, ...options }) => {
      const id = master(masterId);
      const { project, pairsAdded } = autoKernProject(workspace.project, { ...given(options), masterId: id });
      workspace.project = project;
      const pairs = [...kerningOfMaster(project, id)].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
      return json({ pairsAdded, totalPairs: pairs.length, strongest: pairs.slice(0, 12).map(({ left, right, value }) => `${left} ${right} ${value}`) });
    }
  );

  server.registerTool(
    "studio_preview",
    {
      description: "See text set in the active font, with its kerning, as a picture. Use it after drawing: numbers do not show whether a letter looks right.",
      inputSchema: {
        text: z.string().min(1).max(2000).describe("Lines are separated by line breaks; '/A.ss01 ' sets a glyph by its name"),
        size: z.number().min(8).max(600).default(96).describe("Pixels per em"),
        masterId: z.string().optional(),
        location: z.record(z.string(), z.number()).optional().describe("A place in the design space, such as {\"wght\": 550}"),
        outputPath: z.string().optional().describe("Write the PNG here, too"),
      },
    },
    async ({ text, size, masterId, location, outputPath }) => {
      const project = location ? instantiateProject(workspace.project, location, "Preview") : workspace.project;
      const { png, width, height, missing } = renderText(project, text, size, location ? undefined : master(masterId));
      if (outputPath) {
        await fs.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
        await fs.writeFile(path.resolve(outputPath), png);
      }
      return picture(png, { width, height, missing, ...(outputPath && { outputPath: path.resolve(outputPath) }) });
    }
  );
}
