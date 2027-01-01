/** What every compiled font shares: one master's outlines, layout and metadata as SFNT tables. */
import { withoutUndrawn } from "./undrawn.js";
import type { FontProject } from "@ductus/shared";
import { colorLayers, colorTables, type ColorLayers } from "./color.js";
import { compileFeaLayout, type FeaLayout, type FeaLayoutOptions, type LayoutAxis } from "./fea/index.js";
import type { CompiledOutlines } from "./glyphs/extents.js";
import { withSmartParts } from "./glyphs/smart.js";
import { resolveHinting, type Hinting } from "./hinting/zones.js";
import { withinLimits } from "./limits.js";
import { exportNotesOf, type CompileOTFOptions, type CompileReport } from "./options.js";
import { buildPositioning, type LayoutVariations, type PositioningSources } from "./positioning/index.js";
import type { TableEntry } from "./sfnt.js";
import { subsetProject, type SubsetResult } from "./subset.js";
import { buildCmapTable, collectCodepointMap, collectVariationSequences } from "./tables/cmap.js";
import { buildHeadTable, buildHheaTable } from "./tables/metrics.js";
import { buildNameTable } from "./tables/name.js";
import { buildOS2Table } from "./tables/os2.js";
import { buildPostTable } from "./tables/post.js";
import { verticalTables } from "./tables/vertical.js";

export interface StaticFont<O extends CompiledOutlines> {
  outlines: O;
  tables: TableEntry[];
  report: CompileReport;
}

export interface StaticFontOptions extends CompileOTFOptions {
  /** Use this subset instead of making the one `subset` asks for. */
  subsetResult?: SubsetResult | undefined;
  /** The color layers of the project, whose glyphs it has already. */
  colors?: ColorLayers | null | undefined;
  /** Anchors that move between the masters of a variable font. */
  layoutVariations?: LayoutVariations | undefined;
  /** The axes of a variable font, for substitutions in a part of its design space. */
  axes?: readonly LayoutAxis[] | undefined;
  /** Keep glyph names in post (needed when CFF is replaced by CFF2). */
  keepPostNames?: boolean | undefined;
}

/** The subset `options` ask for, if any. */
export function requestedSubset(project: FontProject, options: CompileOTFOptions): SubsetResult | undefined {
  return options.subset && subsetProject(project, options.subset, options.features);
}

/** Compiles the default master of `source`, with outlines from `compileOutlines`. */
export function buildStaticFont<O extends CompiledOutlines>(
  source: FontProject,
  options: StaticFontOptions,
  compileOutlines: (project: FontProject, warnings: string[], hinting: Hinting | null, unhinted: ReadonlySet<string>) => O
): StaticFont<O> {
  const subset = options.subsetResult ?? requestedSubset(source, options);
  const features = subset ? subset.features : options.features;
  const warnings = [...(subset?.warnings ?? [])];
  const plain = withinLimits(withSmartParts(withoutUndrawn(subset?.project ?? source, warnings)), warnings);
  const colors = options.colors !== undefined ? options.colors : options.includeColor === false ? null : colorLayers(plain);
  const project = options.colors ? plain : (colors?.project ?? plain);

  // The layers of a color glyph have to fit each other, and hints would move them apart
  const unhinted = new Set([...(colors?.layers ?? [])].flatMap(([name, layers]) => [name, ...layers.map(({ glyph }) => glyph)]));
  const outlines = compileOutlines(project, warnings, options.autohint ? resolveHinting(plain) : null, unhinted);
  const sources = positioningSources(options, project);
  const layout = compileFeatures(features, outlines, sources, subset?.omitted ?? [], warnings, options.axes, options.omitFeatureLineNumbers, options.layoutVariations?.addScalarDeltas);
  const { gdef, gpos, kerningPairs } = buildPositioning(project, outlines, sources, layout, options.layoutVariations);

  const isCff = outlines.tables.some(({ tag }) => tag === "CFF ");
  const isHinted = outlines.tables.some(({ tag }) => tag === "cvt ");
  const codepoints = collectCodepointMap(outlines.glyphs, warnings);
  const variationSequences = collectVariationSequences(project, outlines.glyphs, outlines.glyphIds, codepoints, warnings);
  const maxContext = Math.max(gpos ? 2 : 0, layout?.maxContext ?? 0);
  const layoutTables = { GDEF: gdef, GPOS: gpos, GSUB: layout?.gsub ?? null };
  return {
    outlines,
    tables: [
      ...outlines.tables,
      { tag: "head", data: buildHeadTable(project, outlines, Math.floor(Date.now() / 1000), isHinted) },
      { tag: "hhea", data: buildHheaTable(project, outlines) },
      { tag: "hmtx", data: outlines.hmtx },
      ...(project.verticalText ? verticalTables(project, outlines.glyphs, isCff) : []),
      { tag: "OS/2", data: buildOS2Table(project, outlines, codepoints, maxContext) },
      { tag: "cmap", data: buildCmapTable(codepoints, warnings, variationSequences) },
      { tag: "name", data: buildNameTable(project, warnings) },
      { tag: "post", data: buildPostTable(project, outlines.glyphs, isCff && !options.keepPostNames) },
      // Clip boxes have the size of the default master, and would cut off the bolder ones of a variable font
      ...(colors ? colorTables(colors, outlines.glyphIds, warnings, options.axes ? undefined : outlines.glyphs) : []),
      ...Object.entries(layoutTables).flatMap(([tag, data]) => (data ? { tag, data } : [])),
    ],
    report: {
      glyphCount: outlines.glyphs.length,
      kerningPairs,
      warnings,
      exportNotes: exportNotesOf(warnings),
      substitutionLookups: layout?.gsubLookups ?? 0,
      positioningLookups: layout?.gposLookups ?? 0,
      unsupportedFeatures: layout?.unsupported ?? [],
      ...(subset && { subset: subset.report }),
    },
  };
}

function positioningSources(options: CompileOTFOptions, project: FontProject): PositioningSources {
  const mark = options.includeMarks ?? true;
  const kern = options.includeKerning ?? true;
  const vkrn = (options.includeVerticalKerning ?? kern) && (project.verticalKerning?.length ?? 0) > 0;
  return { kern, vkrn, mark, mkmk: options.includeMarkToMark ?? mark, curs: options.includeCursive };
}

/** Compiles `features`, leaving out positioning that project data provides. */
function compileFeatures(
  features: string | undefined,
  { glyphIds }: CompiledOutlines,
  sources: PositioningSources,
  omitGlyphs: string[],
  warnings: string[],
  axes: readonly LayoutAxis[] | undefined,
  omitLineNumbers?: boolean,
  addScalarDeltas?: FeaLayoutOptions["addScalarDeltas"]
): FeaLayout | null {
  if (features === undefined) return null;
  const positioningFromData = Object.entries(sources).flatMap(([tag, fromData]) => (fromData ? tag : []));
  const layout = compileFeaLayout(features, glyphIds, { positioningFromData, omitGlyphs, axes, omitLineNumbers, addScalarDeltas });
  warnings.push(...layout.warnings);
  return layout;
}
