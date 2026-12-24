/** What every compiled font shares: one master's outlines, layout and metadata as SFNT tables. */
import type { FontProject } from "@ductus/shared";
import { compileFeaLayout, type FeaLayout } from "./fea/index.js";
import type { CompiledOutlines } from "./glyphs/extents.js";
import { withinLimits } from "./limits.js";
import type { CompileOTFOptions, CompileReport } from "./options.js";
import { buildPositioning, type AnchorVariations, type PositioningSources } from "./positioning/index.js";
import type { TableEntry } from "./sfnt.js";
import { subsetProject, type SubsetResult } from "./subset.js";
import { buildCmapTable, collectCodepointMap } from "./tables/cmap.js";
import { buildHeadTable, buildHheaTable } from "./tables/metrics.js";
import { buildNameTable } from "./tables/name.js";
import { buildOS2Table } from "./tables/os2.js";
import { buildPostTable } from "./tables/post.js";

export interface StaticFont<O extends CompiledOutlines> {
  outlines: O;
  tables: TableEntry[];
  report: CompileReport;
}

export interface StaticFontOptions extends CompileOTFOptions {
  /** Use this subset instead of making the one `subset` asks for. */
  subsetResult?: SubsetResult | undefined;
  /** Anchors that move between the masters of a variable font. */
  anchorVariations?: AnchorVariations | undefined;
}

/** The subset `options` ask for, if any. */
export function requestedSubset(project: FontProject, options: CompileOTFOptions): SubsetResult | undefined {
  return options.subset && subsetProject(project, options.subset, options.features);
}

/** Compiles the default master of `source`, with outlines from `compileOutlines`. */
export function buildStaticFont<O extends CompiledOutlines>(
  source: FontProject,
  options: StaticFontOptions,
  compileOutlines: (project: FontProject, warnings: string[]) => O
): StaticFont<O> {
  const subset = options.subsetResult ?? requestedSubset(source, options);
  const features = subset ? subset.features : options.features;
  const warnings = [...(subset?.warnings ?? [])];
  const project = withinLimits(subset?.project ?? source, warnings);

  const outlines = compileOutlines(project, warnings);
  const sources = positioningSources(options);
  const layout = compileFeatures(features, outlines, sources, subset?.omitted ?? [], warnings);
  const { gdef, gpos, kerningPairs } = buildPositioning(project, outlines, sources, layout, options.anchorVariations);

  const codepoints = collectCodepointMap(outlines.glyphs, warnings);
  const maxContext = Math.max(gpos ? 2 : 0, layout?.maxContext ?? 0);
  const layoutTables = { GDEF: gdef, GPOS: gpos, GSUB: layout?.gsub ?? null };
  return {
    outlines,
    tables: [
      ...outlines.tables,
      { tag: "head", data: buildHeadTable(project, outlines, Math.floor(Date.now() / 1000)) },
      { tag: "hhea", data: buildHheaTable(project, outlines) },
      { tag: "hmtx", data: outlines.hmtx },
      { tag: "OS/2", data: buildOS2Table(project, outlines, codepoints, maxContext) },
      { tag: "cmap", data: buildCmapTable(codepoints, warnings) },
      { tag: "name", data: buildNameTable(project, warnings) },
      { tag: "post", data: buildPostTable(project, outlines.glyphs) },
      ...Object.entries(layoutTables).flatMap(([tag, data]) => (data ? { tag, data } : [])),
    ],
    report: {
      glyphCount: outlines.glyphs.length,
      kerningPairs,
      warnings,
      substitutionLookups: layout?.gsubLookups ?? 0,
      positioningLookups: layout?.gposLookups ?? 0,
      unsupportedFeatures: layout?.unsupported ?? [],
      ...(subset && { subset: subset.report }),
    },
  };
}

function positioningSources(options: CompileOTFOptions): PositioningSources {
  const mark = options.includeMarks ?? true;
  return { kern: options.includeKerning ?? true, mark, mkmk: options.includeMarkToMark ?? mark };
}

/** Compiles `features`, leaving out positioning that project data provides. */
function compileFeatures(
  features: string | undefined,
  { glyphIds }: CompiledOutlines,
  sources: PositioningSources,
  omitGlyphs: string[],
  warnings: string[]
): FeaLayout | null {
  if (features === undefined) return null;
  const positioningFromData = Object.entries(sources).flatMap(([tag, fromData]) => (fromData ? tag : []));
  const layout = compileFeaLayout(features, glyphIds, { positioningFromData, omitGlyphs });
  warnings.push(...layout.warnings);
  return layout;
}
