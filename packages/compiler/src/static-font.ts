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
import { encodeBaseTable } from "./tables/base.js";
import { buildCmapTable, collectCodepointMap, collectVariationSequences } from "./tables/cmap.js";
import { tagForWindowsLanguage } from "./tables/name-languages.js";
import { feaNameLanguage, type FeaTableOverrides } from "./fea/tables.js";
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
  const effectiveProject = layout ? applyTableOverrides(project, layout.tableOverrides) : project;
  const { gdef, gpos, kerningPairs } = buildPositioning(effectiveProject, outlines, sources, layout, options.layoutVariations);
  const baseTable = layout ? encodeBaseTable(layout.tableOverrides.base) : null;

  const isCff = outlines.tables.some(({ tag }) => tag === "CFF ");
  const isHinted = outlines.tables.some(({ tag }) => tag === "cvt ");
  const codepoints = collectCodepointMap(outlines.glyphs, warnings);
  const variationSequences = collectVariationSequences(effectiveProject, outlines.glyphs, outlines.glyphIds, codepoints, warnings);
  const maxContext = Math.max(gpos ? 2 : 0, layout?.maxContext ?? 0);
  const layoutTables = { GDEF: gdef, GPOS: gpos, GSUB: layout?.gsub ?? null, BASE: baseTable };
  const caretOffset = layout?.tableOverrides.hhea.caretOffset ?? 0;
  return {
    outlines,
    tables: [
      ...outlines.tables,
      { tag: "head", data: buildHeadTable(effectiveProject, outlines, Math.floor(Date.now() / 1000), isHinted) },
      { tag: "hhea", data: buildHheaTable(effectiveProject, outlines, caretOffset) },
      { tag: "hmtx", data: outlines.hmtx },
      ...(effectiveProject.verticalText ? verticalTables(effectiveProject, outlines.glyphs, isCff) : []),
      { tag: "OS/2", data: buildOS2Table(effectiveProject, outlines, codepoints, maxContext) },
      { tag: "cmap", data: buildCmapTable(codepoints, warnings, variationSequences) },
      { tag: "name", data: buildNameTable(effectiveProject, warnings) },
      { tag: "post", data: buildPostTable(effectiveProject, outlines.glyphs, isCff && !options.keepPostNames) },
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

const NAME_FIELD_BY_ID: Readonly<Record<number, keyof FontProject>> = {
  0: "copyright",
  1: "familyName",
  2: "styleName",
  6: "postscriptName",
  8: "manufacturer",
  9: "designer",
  10: "description",
  11: "manufacturerURL",
  12: "designerURL",
  13: "license",
  14: "licenseURL",
};

function applyTableOverrides(project: FontProject, overrides: FeaTableOverrides): FontProject {
  const hasAny =
    overrides.names.length > 0 ||
    Object.keys(overrides.os2).length > 0 ||
    overrides.head.fontRevision !== undefined ||
    Object.keys(overrides.hhea).length > 0 ||
    Object.keys(overrides.vhea).length > 0 ||
    overrides.vmtx.originY.size > 0 ||
    overrides.vmtx.advanceY.size > 0;
  if (!hasAny) return project;
  const next: FontProject = {
    ...project,
    metrics: {
      ...project.metrics,
      ...(project.metrics.lines && { lines: { ...project.metrics.lines } }),
    },
  };
  const localized = [...(project.localizedNames ?? [])];
  for (const entry of overrides.names) {
    const isEnglish = (entry.platformID === 3 && entry.languageID === 0x0409) || (entry.platformID === 1 && entry.languageID === 0);
    const field = isEnglish ? NAME_FIELD_BY_ID[entry.nameID] : undefined;
    if (field) {
      (next as unknown as Record<string, unknown>)[field] = entry.value;
    } else {
      const language = entry.platformID === 3 ? (tagForWindowsLanguage(entry.languageID) ?? feaNameLanguage(entry)) : feaNameLanguage(entry);
      const existing = localized.findIndex((n) => n.nameID === entry.nameID && n.language === language);
      if (existing >= 0) localized[existing] = { nameID: entry.nameID, language, value: entry.value };
      else localized.push({ nameID: entry.nameID, language, value: entry.value });
    }
  }
  if (localized.length > 0) next.localizedNames = localized;
  if (overrides.head.fontRevision !== undefined) {
    next.versionMajor = Math.floor(overrides.head.fontRevision);
    next.versionMinor = Math.round((overrides.head.fontRevision - next.versionMajor) * 1000);
  }
  const os2 = overrides.os2;
  if (os2.vendor !== undefined) next.vendorID = os2.vendor;
  if (os2.weightClass !== undefined) next.weightClass = os2.weightClass;
  if (os2.widthClass !== undefined) next.widthClass = os2.widthClass;
  if (os2.fsType !== undefined) next.embedding = os2.fsType;
  if (os2.panose !== undefined) next.panose = os2.panose;
  if (os2.familyClass !== undefined) next.familyClass = os2.familyClass;
  if (os2.codePageRanges !== undefined) next.codePageRanges = os2.codePageRanges;
  if (os2.unicodeRanges !== undefined) next.unicodeRanges = os2.unicodeRanges;
  if (os2.xHeight !== undefined) next.metrics.xHeight = os2.xHeight;
  if (os2.capHeight !== undefined) next.metrics.capHeight = os2.capHeight;
  if (os2.subscriptXSize !== undefined) next.metrics.subscriptXSize = os2.subscriptXSize;
  if (os2.subscriptYSize !== undefined) next.metrics.subscriptYSize = os2.subscriptYSize;
  if (os2.subscriptXOffset !== undefined) next.metrics.subscriptXOffset = os2.subscriptXOffset;
  if (os2.subscriptYOffset !== undefined) next.metrics.subscriptYOffset = os2.subscriptYOffset;
  if (os2.superscriptXSize !== undefined) next.metrics.superscriptXSize = os2.superscriptXSize;
  if (os2.superscriptYSize !== undefined) next.metrics.superscriptYSize = os2.superscriptYSize;
  if (os2.superscriptXOffset !== undefined) next.metrics.superscriptXOffset = os2.superscriptXOffset;
  if (os2.superscriptYOffset !== undefined) next.metrics.superscriptYOffset = os2.superscriptYOffset;
  if (os2.strikeoutSize !== undefined) next.metrics.strikeoutSize = os2.strikeoutSize;
  if (os2.strikeoutPosition !== undefined) next.metrics.strikeoutPosition = os2.strikeoutPosition;
  if (os2.typoAscender !== undefined) next.metrics.ascender = os2.typoAscender;
  if (os2.typoDescender !== undefined) next.metrics.descender = os2.typoDescender;
  if (os2.typoLineGap !== undefined) next.metrics.lineGap = os2.typoLineGap;
  if (os2.winAscent !== undefined || os2.winDescent !== undefined) {
    next.metrics.lines = {
      ...next.metrics.lines,
      win: {
        ascent: os2.winAscent ?? next.metrics.lines?.win?.ascent ?? Math.max(0, next.metrics.ascender),
        descent: os2.winDescent ?? next.metrics.lines?.win?.descent ?? Math.max(0, Math.abs(next.metrics.descender)),
      },
    };
  }
  if (overrides.hhea.ascender !== undefined || overrides.hhea.descender !== undefined || overrides.hhea.lineGap !== undefined) {
    next.metrics.lines = {
      ...next.metrics.lines,
      hhea: {
        ascender: overrides.hhea.ascender ?? next.metrics.lines?.hhea?.ascender ?? next.metrics.ascender,
        descender: overrides.hhea.descender ?? next.metrics.lines?.hhea?.descender ?? next.metrics.descender,
        lineGap: overrides.hhea.lineGap ?? next.metrics.lines?.hhea?.lineGap ?? next.metrics.lineGap,
      },
    };
  }
  if (overrides.vhea.vertTypoAscender !== undefined || overrides.vhea.vertTypoDescender !== undefined || overrides.vhea.vertTypoLineGap !== undefined) {
    next.verticalText = true;
    next.metrics.lines = {
      ...next.metrics.lines,
      vhea: {
        ascender: overrides.vhea.vertTypoAscender ?? next.metrics.lines?.vhea?.ascender ?? Math.round(next.metrics.unitsPerEm / 2),
        descender: overrides.vhea.vertTypoDescender ?? next.metrics.lines?.vhea?.descender ?? -Math.round(next.metrics.unitsPerEm / 2),
        lineGap: overrides.vhea.vertTypoLineGap ?? next.metrics.lines?.vhea?.lineGap ?? next.metrics.lineGap,
      },
    };
  }
  if (overrides.vmtx.originY.size > 0 || overrides.vmtx.advanceY.size > 0) {
    next.verticalText = true;
    const glyphs = { ...next.glyphs };
    for (const [name, y] of overrides.vmtx.originY) {
      if (glyphs[name]) glyphs[name] = { ...glyphs[name], verticalOrigin: y };
    }
    for (const [name, adv] of overrides.vmtx.advanceY) {
      if (glyphs[name]) glyphs[name] = { ...glyphs[name], advanceHeight: adv };
    }
    next.glyphs = glyphs;
  }
  return next;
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
