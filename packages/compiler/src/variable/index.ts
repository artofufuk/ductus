/**
 * Variable TrueType fonts (fvar, gvar, HVAR, MVAR, STAT) from a project's
 * masters, without fontc or fontTools.
 *
 * The approach is the one fontmake takes with fontTools varLib: every master
 * is compiled as a static TrueType font, and the variation tables record how
 * each point moves from the default master to the others. To make the masters
 * point-compatible, each cubic segment is converted to quadratics with the
 * number of pieces its worst master needs, so every master gets the same
 * points (like cu2qu's multi-master mode).
 *
 * Master locations are normalized and quantized to F2Dot14, and VariationModel
 * gives the deltas varLib writes. A glyph that a master does not draw (no
 * layer, or an empty layer where the default master has an outline) is left
 * out of that glyph's model, as varLib treats sparse masters. Deltas that
 * interpolation of untouched points (IUP) rebuilds within half a unit are left
 * out, as varLib does by default.
 *
 * Font-wide metrics that differ between masters go to MVAR. Mark and
 * mark-to-mark anchors that move between masters get device tables pointing
 * into an ItemVariationStore in GDEF, as varLib's GPOS merger writes them, so
 * marks follow their bases across the design space.
 *
 * Out of scope for now: avar (axis mappings), varying kerning (the project
 * keeps one kerning table for all masters), cvar and hinting.
 */
import type { FontProject } from "@ductus/shared";
import { compileTrueTypeOutlines } from "../glyphs/glyf.js";
import { colorLayers } from "../color.js";
import { contourToTrueTypePoints } from "../glyphs/quadratic.js";
import { withinLimits } from "../limits.js";
import { compileResult, curveTolerance, type CompileOptions, type CompileReport, type CompileResult } from "../options.js";
import { assembleSfnt } from "../sfnt.js";
import { buildStaticFont, requestedSubset } from "../static-font.js";
import { buildNameTable } from "../tables/name.js";
import { anchorVariations } from "./anchors.js";
import { varyingKerning } from "./kerning.js";
import { VariationRows } from "./variation-rows.js";
import { advanceOf, readGlyphPoints, type GlyphPoints } from "./glyph-points.js";
import { encodeGvar, optimizeTuple, type TupleVariation } from "./gvar.js";
import { encodeHvar, encodeMvar } from "./item-variations.js";
import { IncompatibleMastersError, masterProjects, resolveDesignSpace, throwIfAny, type DesignSpace } from "./masters.js";
import { metricVariations } from "./metrics.js";
import { mapValue, normalizeValue, quantize, VariationModel, type RegionDelta } from "./model.js";
import { buildAxisTables } from "./names.js";

export interface VariableCompileOptions extends Omit<CompileOptions, "format"> {
  /**
   * Leave out deltas that interpolation of untouched points (IUP) rebuilds
   * within half a unit, as fontTools varLib does by default. Default true.
   */
  optimizeDeltas?: boolean;
}

export interface VariableCompileReport extends CompileReport {
  axes: number;
  masters: number;
  /** Named instances written to fvar. */
  instances: number;
  /** Glyphs with at least one variation in gvar. */
  variedGlyphs: number;
}

/**
 * Compiles the project's masters into a variable TrueType font. Throws
 * IncompatibleMastersError when the masters cannot be interpolated.
 */
export function compileVariableTTF(source: FontProject, options: VariableCompileOptions = {}): CompileResult<VariableCompileReport> {
  const subset = requestedSubset(source, options);
  const inputWarnings: string[] = [];
  const plain = withinLimits(subset?.project ?? source, inputWarnings);
  const colors = options.includeColor === false ? null : colorLayers(plain);
  const project = colors?.project ?? plain;
  const space = resolveDesignSpace(project);
  const { masters, defaultIndex } = space;
  const model = variationModel(space);
  const tolerance = curveTolerance(options, inputWarnings);
  const problems: string[] = [];
  const mastered = masterProjects(project, space, tolerance, problems);
  throwIfAny(problems);

  // The default master is the font; the others contribute outlines, metrics
  // and anchor positions.
  const anchorWarnings: string[] = [];
  const rows = new VariationRows(model.axisOrder);
  const anchorIndices = anchorVariations(mastered, space, model, rows, anchorWarnings);
  const kerning = varyingKerning(project, defaultIndex, model, rows);
  const variations = rows.isEmpty ? undefined : { anchorIndices, kerningIndex: kerning?.indexOf, varStore: rows.encode() };
  const keepAll = glyphsToKeepWhole(mastered.projects, tolerance);
  const defaultProject = kerning ? { ...mastered.projects[defaultIndex], kerning: kerning.kerning } : mastered.projects[defaultIndex];
  const base = buildStaticFont(
    defaultProject,
    {
      ...options,
      subsetResult: subset && { ...subset, project: defaultProject },
      layoutVariations: variations,
      axes: space.axes.map(({ tag, min, max, default: initial, map }) => ({ tag, min, max, normalize: (value) => quantize(mapValue(map, normalizeValue(value, min, initial, max))) })),
      colors,
    },
    (project, warnings) => compileTrueTypeOutlines(project, tolerance, warnings, keepAll)
  );
  const { warnings } = base.report;
  warnings.push(...inputWarnings, ...anchorWarnings);
  const compiled = mastered.projects.map((project, i) => {
    if (i === defaultIndex) return { project, outlines: base.outlines };
    const own: string[] = [];
    const outlines = compileTrueTypeOutlines(project, tolerance, own, keepAll);
    // What holds for the default master too has been said already.
    const news = own.filter((warning) => !base.report.warnings.includes(warning));
    warnings.push(...news.map((warning) => `master '${masters[i].name}': ${warning}`));
    return { project, outlines };
  });

  const points = compiled.map(({ outlines }) => readGlyphPoints(outlines));
  const glyphs = base.outlines.glyphs.map(({ gid, name }) => {
    const drawn = mastered.present.get(name); // undefined for a synthesized .notdef or space
    const items = points.map((master, i) => (drawn?.[i] === false ? null : master[gid]));
    return glyphVariation(name, items, model, options.optimizeDeltas ?? true, problems);
  });
  throwIfAny(problems);

  const { axisOrder } = model;
  const metrics = metricVariations(compiled, model);
  const axes = buildAxisTables(space.axes, defaultProject.instances ?? [], warnings);
  const nameWarnings: string[] = [];
  const tables = [
    ...base.tables.filter(({ tag }) => tag !== "name"),
    { tag: "name", data: buildNameTable(defaultProject, nameWarnings, axes.names) },
    { tag: "fvar", data: axes.fvar },
    { tag: "gvar", data: encodeGvar(glyphs.map(({ tuples }) => tuples), axisOrder) },
    { tag: "HVAR", data: encodeHvar(glyphs.map(({ advance }) => advance), axisOrder) },
    ...(metrics.length > 0 ? [{ tag: "MVAR", data: encodeMvar(metrics, axisOrder) }] : []),
    { tag: "STAT", data: axes.stat },
    ...(axes.avar ? [{ tag: "avar", data: axes.avar }] : []),
  ];
  warnings.push(...nameWarnings.filter((warning) => !warnings.includes(warning)));
  const report: VariableCompileReport = {
    ...base.report,
    axes: space.axes.length,
    masters: masters.length,
    instances: axes.instanceCount,
    variedGlyphs: glyphs.filter(({ tuples }) => tuples.length > 0).length,
  };
  return compileResult(assembleSfnt(tables), report, options.validate);
}

/**
 * Glyphs that have a point in some masters that others leave out: one that
 * falls exactly halfway between its neighbors, or on top of one of them. All
 * points of these are written, in every master.
 */
function glyphsToKeepWhole(projects: FontProject[], tolerance: number): Set<string> {
  const shapeOf = (project: FontProject, name: string) =>
    project.glyphs[name]?.contours.map((contour) => contourToTrueTypePoints(contour, tolerance).map(({ onCurve }) => (onCurve ? 1 : 0)).join("")).join("|");
  const [first, ...others] = projects;
  return new Set(
    Object.keys(first.glyphs).filter((name) => {
      if (first.glyphs[name].contours.length === 0) return false;
      const shape = shapeOf(first, name);
      return others.some((project) => shapeOf(project, name) !== shape);
    })
  );
}

function variationModel({ axes, masters }: DesignSpace): VariationModel {
  try {
    return new VariationModel(masters.map(({ location }) => location), axes.map(({ tag }) => tag));
  } catch (error) {
    throw new IncompatibleMastersError([(error as Error).message]);
  }
}

interface GlyphVariation {
  tuples: TupleVariation[];
  /** Advance deltas as varLib computes them for HVAR: a model of the advances alone. */
  advance: RegionDelta[];
}

/** How one glyph varies; `masters` holds null for masters that do not draw it. */
function glyphVariation(
  name: string,
  masters: (GlyphPoints | null)[],
  model: VariationModel,
  optimize: boolean,
  problems: string[]
): GlyphVariation {
  const { model: sub, items } = model.subModel(masters);
  const [reference] = items;
  if (items.some(({ structure }) => structure !== reference.structure)) {
    problems.push(
      `glyph '${name}' compiles to different point structures in its masters (an on-curve point that falls exactly halfway between two off-curve points in only some masters, or duplicate points)`
    );
    return { tuples: [], advance: [] };
  }
  const [defaults, ...deltas] = sub.getDeltas(items.map(({ coords }) => coords));
  const tuples = deltas.flatMap((moves, i): TupleVariation[] => {
    if (moves.every((v) => v === 0)) return [];
    const tuple: TupleVariation = { support: sub.supports[i + 1], deltas: moves, points: null };
    return [optimize ? optimizeTuple(tuple, defaults, reference.endPts) : tuple];
  });
  return { tuples, advance: sub.regionDeltas(items.map(advanceOf)) };
}
