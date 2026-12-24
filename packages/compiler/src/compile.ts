import type { FontProject, GlyphData } from "@ductus/shared";
import { BinaryWriter, calcSearchParams, calcTableChecksum } from "./binary.js";
import { buildCharstring } from "./charstring.js";
import { buildCffTable } from "./cff.js";
import {
  buildGlyfLocaHmtx,
  decomposedGlyphContours,
  reportGlyphStatus,
  resolveOrderedGlyphs,
  type BBox,
  type CompiledGlyphInfo,
  type GlyfBuildResult,
} from "./glyf.js";
import { compileFeaLayout, type FeaLayout } from "./fea/index.js";
import { buildOpenTypeTables, type AnchorVariations } from "./opentype.js";
import { validateFont, type ValidationReport } from "./validate.js";
import { subsetProject, type SubsetOptions, type SubsetReport, type SubsetResult } from "./subset.js";
import {
  buildCmapTable,
  buildHeadTable,
  buildHheaTable,
  buildMaxpTable,
  buildNameTable,
  buildOS2Table,
  buildPostTable,
  collectCodepointMap,
} from "./tables.js";

export interface CompileOptions {
  format?: "ttf";
  quadraticTolerance?: number;
  includeKerning?: boolean;
  includeMarks?: boolean;
  /** GPOS mkmk (mark-to-mark) from anchors on mark glyphs; defaults to includeMarks. */
  includeMarkToMark?: boolean;
  removeOverlaps?: false;
  /**
   * OpenType feature source (FEA), for example from @ductus/font-engine
   * generateFeatures(). Its substitutions are compiled into GSUB and its pair
   * positioning into GPOS; see CompileReport.unsupportedFeatures for
   * statements the built-in compiler skipped. Positioning in kern, mark and
   * mkmk is taken from the project's kerning and anchors instead whenever
   * includeKerning, includeMarks and includeMarkToMark build those features.
   */
  features?: string;
  /**
   * Compile only these characters and glyphs, with the glyphs they need
   * (components, GSUB outputs while features are kept); see subsetProject().
   */
  subset?: SubsetOptions;
  /** Check the compiled font with validateFont(); see CompileReport.validation. Default true. */
  validate?: boolean;
}

export interface CompileReport {
  glyphCount: number;
  kerningPairs: number;
  warnings: string[];
  /** Number of GSUB lookups compiled from `features`. */
  substitutionLookups: number;
  /** Number of GPOS lookups compiled from `features` (data lookups not counted). */
  positioningLookups: number;
  /** FEA statements that were not compiled (empty when everything was). */
  unsupportedFeatures: string[];
  /** What a `subset` kept and left out; absent without one. */
  subset?: SubsetReport;
  /** validateFont() on the compiled bytes; absent with `validate: false`. */
  validation?: ValidationReport;
}

/** Adds validateFont()'s result to the report unless `validate` is false. */
export function withValidation<R extends CompileReport>(
  result: { bytes: Uint8Array; report: R },
  validate: boolean | undefined
): { bytes: Uint8Array; report: R } {
  if (validate === false) return result;
  return { bytes: result.bytes, report: { ...result.report, validation: validateFont(result.bytes) } };
}

/** Compiles `features`, leaving out positioning the data-driven GPOS provides. */
function compileFeatures(
  features: string | undefined,
  glyphIds: Map<string, number>,
  fromData: { kern: boolean; mark: boolean; mkmk: boolean },
  warnings: string[],
  omitGlyphs?: string[]
): FeaLayout | null {
  if (features === undefined) return null;
  const tags = (["kern", "mark", "mkmk"] as const).filter((tag) => fromData[tag]);
  const layout = compileFeaLayout(features, glyphIds, { positioningFromData: tags, omitGlyphs });
  warnings.push(...layout.warnings);
  return layout;
}

function feaPositioning(layout: FeaLayout | null) {
  if (!layout || (layout.gpos.count === 0 && !layout.needsGlyphClasses)) return undefined;
  return {
    count: layout.gpos.count,
    lookups: layout.gpos.encode,
    features: layout.gpos.features,
    languageSystems: layout.languageSystems,
    needsGlyphClasses: layout.needsGlyphClasses,
    glyphClasses: layout.glyphClasses,
    glyphClassesExplicit: layout.glyphClassesExplicit,
    markAttachClasses: layout.markAttachClasses,
    markFilterSets: layout.markFilterSets,
  };
}

export interface TableEntry {
  tag: string;
  data: Uint8Array;
}

export function assembleSfnt(tables: TableEntry[], sfntVersion = 0x00010000): Uint8Array {
  // head is summed with checkSumAdjustment zeroed; a head taken from an
  // assembled font still carries its old adjustment.
  const zeroed = tables.map((t) => {
    if (t.tag !== "head" || t.data.length < 12) return t;
    const data = t.data.slice();
    data.fill(0, 8, 12);
    return { tag: t.tag, data };
  });
  // Sort table directory by ASCII tag
  const sorted = zeroed.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const numTables = sorted.length;
  const { searchRange, entrySelector, rangeShift } = calcSearchParams(numTables, 16);

  const headerSize = 12 + numTables * 16;
  let totalSize = headerSize;
  const offsets: number[] = [];
  for (const t of sorted) {
    offsets.push(totalSize);
    totalSize += (t.data.length + 3) & ~3;
  }

  const w = new BinaryWriter(totalSize);
  w.uint32(sfntVersion); // 0x00010000 TrueType, 'OTTO' CFF
  w.uint16(numTables);
  w.uint16(searchRange);
  w.uint16(entrySelector);
  w.uint16(rangeShift);

  let headOffset = -1;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    if (t.tag === "head") headOffset = offsets[i];
    w.tag(t.tag);
    w.uint32(calcTableChecksum(t.data));
    w.uint32(offsets[i]);
    w.uint32(t.data.length);
  }

  for (const t of sorted) {
    w.bytes(t.data);
    w.pad4();
  }

  const bytes = w.toUint8Array();

  // Compute and patch head.checkSumAdjustment
  if (headOffset >= 0) {
    const totalCheckSum = calcTableChecksum(bytes);
    const adjustment = (0xb1b0afba - totalCheckSum) >>> 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint32(headOffset + 8, adjustment, false);
  }

  return bytes;
}

/**
 * Compile a FontProject's default master into a TrueType (.ttf) binary.
 * Pure TypeScript with zero Node built-ins.
 */
export function compileTTF(
  project: FontProject,
  options?: CompileOptions
): { bytes: Uint8Array; report: CompileReport } {
  return compileTTFWithVariations(project, options);
}

/**
 * compileTTF for the default master of a variable font: anchors that vary
 * between masters get device tables into a GDEF ItemVariationStore.
 */
export function compileTTFWithVariations(
  source: FontProject,
  options?: CompileOptions,
  anchorVariations?: AnchorVariations,
  subsetDone?: SubsetResult
): { bytes: Uint8Array; report: CompileReport } {
  const sub = subsetDone ?? (options?.subset ? subsetProject(source, options.subset, options.features) : undefined);
  const project = sub ? sub.project : source;
  const featureSource = sub ? sub.features : options?.features;
  const includeKerning = options?.includeKerning ?? true;
  const includeMarks = options?.includeMarks ?? true;
  const includeMarkToMark = options?.includeMarkToMark ?? includeMarks;
  const warnings: string[] = sub ? [...sub.warnings] : [];
  const requestedTolerance = options?.quadraticTolerance ?? 1;
  let tolerance = requestedTolerance;
  if (!Number.isFinite(requestedTolerance) || requestedTolerance <= 0) {
    tolerance = 1;
    warnings.push(
      `Invalid quadraticTolerance ${String(requestedTolerance)}; using 1 font unit instead`
    );
  }

  const glyfResult = buildGlyfLocaHmtx(project, tolerance, warnings);
  const cpMap = collectCodepointMap(glyfResult.glyphs);
  const fea = compileFeatures(
    featureSource,
    glyfResult.glyphIdMap,
    { kern: includeKerning, mark: includeMarks, mkmk: includeMarkToMark },
    warnings,
    sub?.omitted
  );
  const otResult = buildOpenTypeTables(
    project,
    glyfResult.glyphs,
    glyfResult.glyphIdMap,
    includeKerning,
    includeMarks,
    includeMarkToMark,
    feaPositioning(fea),
    anchorVariations
  );


  const timestampSeconds = Math.floor(Date.now() / 1000);

  const tables: TableEntry[] = [
    { tag: "head", data: buildHeadTable(project, glyfResult, timestampSeconds) },
    { tag: "hhea", data: buildHheaTable(project, glyfResult) },
    { tag: "maxp", data: buildMaxpTable(glyfResult) },
    {
      tag: "OS/2",
      data: buildOS2Table(project, glyfResult, cpMap, otResult.gpos !== null, fea?.maxContext ?? 0),
    },
    { tag: "hmtx", data: glyfResult.hmtx },
    { tag: "cmap", data: buildCmapTable(cpMap, warnings) },
    { tag: "loca", data: glyfResult.loca },
    { tag: "glyf", data: glyfResult.glyf },
    { tag: "name", data: buildNameTable(project) },
    { tag: "post", data: buildPostTable(project, glyfResult.glyphs) },
  ];

  if (otResult.gdef) {
    tables.push({ tag: "GDEF", data: otResult.gdef });
  }
  if (otResult.gpos) {
    tables.push({ tag: "GPOS", data: otResult.gpos });
  }
  if (fea?.gsub) {
    tables.push({ tag: "GSUB", data: fea.gsub });
  }

  const bytes = assembleSfnt(tables);

  return withValidation({
    bytes,
    report: {
      glyphCount: glyfResult.glyphs.length,
      kerningPairs: otResult.kerningPairs,
      warnings,
      substitutionLookups: fea?.gsubLookups ?? 0,
      positioningLookups: fea?.gposLookups ?? 0,
      unsupportedFeatures: fea?.unsupported ?? [],
      ...(sub ? { subset: sub.report } : {}),
    },
  }, options?.validate);
}

export interface CompileOTFOptions {
  includeKerning?: boolean;
  includeMarks?: boolean;
  includeMarkToMark?: boolean;
  /** OpenType feature source (FEA); see CompileOptions.features. */
  features?: string;
  /** Compile only these characters and glyphs; see CompileOptions.subset. */
  subset?: SubsetOptions;
  /** Check the compiled font; see CompileOptions.validate. Default true. */
  validate?: boolean;
}

/** maxp version 0.5, the form used by fonts with CFF outlines. */
function buildMaxpTableCff(numGlyphs: number): Uint8Array {
  const w = new BinaryWriter(6);
  w.uint32(0x00005000);
  w.uint16(numGlyphs);
  return w.toUint8Array();
}

/**
 * Compile a FontProject's default master into an OpenType font with CFF
 * (PostScript) outlines (.otf). Components are decomposed, cubic curves are
 * kept as they are, coordinates are rounded to integers. Shares every other
 * table with compileTTF. Pure TypeScript plus the native core.
 */
export function compileOTF(
  source: FontProject,
  options?: CompileOTFOptions
): { bytes: Uint8Array; report: CompileReport } {
  const sub = options?.subset ? subsetProject(source, options.subset, options.features) : undefined;
  const project = sub ? sub.project : source;
  const featureSource = sub ? sub.features : options?.features;
  const includeKerning = options?.includeKerning ?? true;
  const includeMarks = options?.includeMarks ?? true;
  const includeMarkToMark = options?.includeMarkToMark ?? includeMarks;
  const warnings: string[] = sub ? [...sub.warnings] : [];

  const ordered = resolveOrderedGlyphs(project);
  if (ordered.length > 0xffff) {
    throw new Error(`Font has ${ordered.length} glyphs; OpenType allows at most 65535`);
  }
  const glyphIdMap = new Map<string, number>();
  const glyphByName = new Map<string, GlyphData>();
  ordered.forEach((g, gid) => {
    glyphIdMap.set(g.name, gid);
    glyphByName.set(g.name, g);
  });
  for (const [name, g] of Object.entries(project.glyphs)) {
    if (!glyphByName.has(name)) glyphByName.set(name, g);
  }

  const charstrings: Uint8Array[] = [];
  const glyphs: CompiledGlyphInfo[] = [];
  let globalBBox: BBox | null = null;
  let advanceWidthMax = 0;
  let minLeftSideBearing = Infinity;
  let minRightSideBearing = Infinity;
  let xMaxExtent = -Infinity;
  let maxPoints = 0;
  let maxContours = 0;
  const hmtx = new BinaryWriter(ordered.length * 4);

  for (let gid = 0; gid < ordered.length; gid++) {
    const g = ordered[gid];
    const advance = Math.max(0, Math.min(0xffff, Math.round(g.advanceWidth || 0)));
    const contours = decomposedGlyphContours(g, glyphByName, warnings);
    const cs = buildCharstring(contours, advance);
    reportGlyphStatus(g.name, cs.status, cs.firstBadContour, warnings);
    charstrings.push(cs.bytes);
    const bbox = cs.bbox;
    const lsb = bbox ? bbox.xMin : 0;
    hmtx.uint16(advance);
    hmtx.int16(lsb);
    if (advance > advanceWidthMax) advanceWidthMax = advance;
    if (bbox) {
      globalBBox = globalBBox
        ? {
            xMin: Math.min(globalBBox.xMin, bbox.xMin),
            yMin: Math.min(globalBBox.yMin, bbox.yMin),
            xMax: Math.max(globalBBox.xMax, bbox.xMax),
            yMax: Math.max(globalBBox.yMax, bbox.yMax),
          }
        : { ...bbox };
      minLeftSideBearing = Math.min(minLeftSideBearing, lsb);
      minRightSideBearing = Math.min(minRightSideBearing, advance - bbox.xMax);
      xMaxExtent = Math.max(xMaxExtent, bbox.xMax);
      maxPoints = Math.max(maxPoints, cs.pointCount);
      maxContours = Math.max(maxContours, cs.contourCount);
    }
    glyphs.push({
      gid,
      name: g.name,
      glyph: g,
      advanceWidth: advance,
      lsb,
      bbox,
      isComposite: false,
      isEmpty: bbox === null,
      pointCount: cs.pointCount,
      contourCount: cs.contourCount,
    });
  }

  const metricsSource: GlyfBuildResult = {
    glyphs,
    glyphIdMap,
    glyf: new Uint8Array(0),
    loca: new Uint8Array(0),
    hmtx: hmtx.toUint8Array(),
    globalBBox: globalBBox ?? { xMin: 0, yMin: 0, xMax: 0, yMax: 0 },
    maxPoints,
    maxContours,
    maxCompositePoints: 0,
    maxCompositeContours: 0,
    maxComponentElements: 0,
    maxComponentDepth: 0,
    advanceWidthMax,
    minLeftSideBearing: minLeftSideBearing === Infinity ? 0 : minLeftSideBearing,
    minRightSideBearing: minRightSideBearing === Infinity ? 0 : minRightSideBearing,
    xMaxExtent: xMaxExtent === -Infinity ? 0 : xMaxExtent,
  };

  const m = project.metrics;
  const upm = m.unitsPerEm || 1000;
  const bb = metricsSource.globalBBox;
  const cff = buildCffTable({
    postscriptName: project.postscriptName,
    fullName: `${project.familyName} ${project.styleName}`.trim(),
    familyName: project.familyName,
    weight: project.styleName,
    copyright: project.copyright,
    unitsPerEm: upm,
    italicAngle: m.italicAngle || 0,
    underlinePosition: Math.round((m.descender || -200) * 0.5),
    underlineThickness: Math.max(1, Math.round(upm * 0.05)),
    fontBBox: [bb.xMin, bb.yMin, bb.xMax, bb.yMax],
    glyphNames: glyphs.map((g) => g.name),
    charstrings,
  });

  const cpMap = collectCodepointMap(glyphs);
  const fea = compileFeatures(
    featureSource,
    glyphIdMap,
    { kern: includeKerning, mark: includeMarks, mkmk: includeMarkToMark },
    warnings,
    sub?.omitted
  );
  const otResult = buildOpenTypeTables(
    project,
    glyphs,
    glyphIdMap,
    includeKerning,
    includeMarks,
    includeMarkToMark,
    feaPositioning(fea)
  );

  const timestampSeconds = Math.floor(Date.now() / 1000);
  const tables: TableEntry[] = [
    { tag: "head", data: buildHeadTable(project, metricsSource, timestampSeconds) },
    { tag: "hhea", data: buildHheaTable(project, metricsSource) },
    { tag: "maxp", data: buildMaxpTableCff(glyphs.length) },
    {
      tag: "OS/2",
      data: buildOS2Table(project, metricsSource, cpMap, otResult.gpos !== null, fea?.maxContext ?? 0),
    },
    { tag: "hmtx", data: metricsSource.hmtx },
    { tag: "cmap", data: buildCmapTable(cpMap, warnings) },
    { tag: "name", data: buildNameTable(project) },
    { tag: "post", data: buildPostTable(project, glyphs) },
    { tag: "CFF ", data: cff },
  ];
  if (otResult.gdef) tables.push({ tag: "GDEF", data: otResult.gdef });
  if (otResult.gpos) tables.push({ tag: "GPOS", data: otResult.gpos });
  if (fea?.gsub) tables.push({ tag: "GSUB", data: fea.gsub });

  return withValidation({
    bytes: assembleSfnt(tables, 0x4f54544f),
    report: {
      glyphCount: glyphs.length,
      kerningPairs: otResult.kerningPairs,
      warnings,
      substitutionLookups: fea?.gsubLookups ?? 0,
      positioningLookups: fea?.gposLookups ?? 0,
      unsupportedFeatures: fea?.unsupported ?? [],
      ...(sub ? { subset: sub.report } : {}),
    },
  }, options?.validate);
}
