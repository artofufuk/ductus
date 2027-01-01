/**
 * Variable fonts (fvar, gvar or CFF2, HVAR, MVAR, STAT) from a project's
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
 * With `autohint` the instructions of the default master serve all others: their
 * points move with gvar, and the heights and strokes they refer to with cvar.
 * Fonts with PostScript outlines keep their cubic curves and blend them in CFF2.
 */
import { withoutUndrawn } from "../undrawn.js";
import type { FontProject, GlyphData } from "@ductus/shared";
import { compileCffOutlines } from "../glyphs/cff.js";
import { decomposedContours } from "../glyphs/components.js";
import { compileTrueTypeOutlines, type TrueTypeOutlines } from "../glyphs/glyf.js";
import { hasValidCoordinates } from "../glyphs/outline.js";
import { withSmartParts } from "../glyphs/smart.js";
import { matchedHinting } from "../hinting/masters.js";
import { controlValues } from "../hinting/truetype.js";
import { resolveHinting, type Hinting } from "../hinting/zones.js";
import { unitsPerEmOf } from "../tables/metrics.js";
import { buildVariableCff } from "./postscript.js";
import { colorLayers } from "../color.js";
import { contourToTrueTypePoints, type TTPoint } from "../glyphs/quadratic.js";
import { withinLimits } from "../limits.js";
import { compileResult, curveTolerance, exportNotesOf, type CompileOptions, type CompileReport, type CompileResult } from "../options.js";
import { assembleSfnt, SFNT_VERSION, type TableEntry } from "../sfnt.js";
import { buildStaticFont, requestedSubset } from "../static-font.js";
import { buildNameTable, projectNames } from "../tables/name.js";
import { styleFlags } from "../tables/style.js";
import { verticalPlace, type VerticalPlace } from "../tables/vertical.js";
import { anchorVariations } from "./anchors.js";
import { varyingKerning, varyingVerticalKerning } from "./kerning.js";
import { VariationRows } from "./variation-rows.js";
import { advanceOf, readGlyphPoints, type GlyphPoints } from "./glyph-points.js";
import { encodeCvar, encodeGvar, optimizeTuple, type TupleVariation } from "./gvar.js";
import { encodeHvar, encodeMvar, encodeVvar } from "./item-variations.js";
import { IncompatibleMastersError, masterProjects, resolveDesignSpace, throwIfAny, type DesignSpace } from "./masters.js";
import { metricVariations } from "./metrics.js";
import { mapValue, normalizeValue, quantize, VariationModel, type RegionDelta, type Support } from "./model.js";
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
  return compileVariable(source, options, false);
}

/** Compiles the project's masters into a variable font with cubic PostScript outlines (CFF2). */
export function compileVariableOTF(source: FontProject, options: Omit<VariableCompileOptions, "quadraticTolerance" | "optimizeDeltas"> = {}): CompileResult<VariableCompileReport> {
  return compileVariable(source, options, true);
}

function compileVariable(source: FontProject, options: VariableCompileOptions, isPostScript: boolean): CompileResult<VariableCompileReport> {
  const subset = requestedSubset(source, options);
  const inputWarnings: string[] = [];
  const plain = withinLimits(withSmartParts(withoutUndrawn(subset?.project ?? source, inputWarnings)), inputWarnings);
  const colors = options.includeColor === false ? null : colorLayers(plain);
  const project = colors?.project ?? plain;
  const space = resolveDesignSpace(project);
  const { masters, defaultIndex } = space;
  const model = variationModel(space);
  const tolerance = curveTolerance(options, inputWarnings);
  const problems: string[] = [];
  const mastered = masterProjects(project, space, isPostScript ? null : tolerance, problems, model);
  throwIfAny(problems);

  // The default master is the font; the others contribute outlines, metrics
  // and anchor positions.
  const anchorWarnings: string[] = [];
  const rows = new VariationRows(model.axisOrder);
  const anchorIndices = anchorVariations(mastered, space, model, rows, anchorWarnings);
  const kerning = varyingKerning(project, defaultIndex, model, rows);
  const verticalKerning = varyingVerticalKerning(project, defaultIndex, model, rows);
  const variations = {
    anchorIndices,
    kerningIndex: kerning?.indexOf,
    verticalKerningIndex: verticalKerning?.indexOf,
    addScalarDeltas: (deltas: RegionDelta[]) => rows.add(deltas),
    encodeVarStore: () => (rows.isEmpty ? undefined : rows.encode()),
  };
  const isHinted = options.autohint === true;
  const keepAll = isPostScript ? new Set<string>() : isHinted ? new Set(Object.keys(project.glyphs)) : glyphsToKeepWhole(mastered.projects, tolerance);
  /** The zones and stems of every master, in the order of those of the default one. */
  const hinting = isHinted ? hintingOfMasters(isPostScript ? mastered.projects : masterProjects(project, space, null, [], model).projects, space, project) : null;
  let unhinted: ReadonlySet<string> = new Set();
  const defaultProject = {
    ...mastered.projects[defaultIndex],
    ...(kerning && { kerning: kerning.kerning }),
    ...(verticalKerning && { verticalKerning: verticalKerning.kerning }),
  };
  const base = buildStaticFont(
    defaultProject,
    {
      ...options,
      subsetResult: subset && { ...subset, project: defaultProject },
      layoutVariations: variations,
      axes: space.axes.map(({ tag, min, max, default: initial, map }) => ({ tag, min, max, normalize: (value) => quantize(mapValue(map, normalizeValue(value, min, initial, max))) })),
      colors,
      keepPostNames: isPostScript,
    },
    (own, warnings, _, layers) => {
      unhinted = layers;
      if (isPostScript) return compileCffOutlines(own, warnings, null, new Set(), false);
      const otherMaps = hinting ? mastered.projects.flatMap(({ glyphs }, i) => (i === defaultIndex ? [] : [new Map(Object.entries(glyphs))])) : [];
      const others = hinting && {
        zones: hinting.filter((__, i) => i !== defaultIndex).map(({ zones }) => zones),
        rings: (name: string) =>
          otherMaps.map((byName) => {
            const glyph = byName.get(name);
            return glyph ? pointsOf(glyph, byName, tolerance) : null;
          }),
      };
      return compileTrueTypeOutlines(own, tolerance, warnings, keepAll, hinting?.[defaultIndex] ?? null, layers, others);
    }
  );
  const { warnings } = base.report;
  const baseWarnings = new Set(warnings);
  /** What the person who draws can do something about. The list of the default master holds that already. */
  const notes = [...(base.report.exportNotes ?? []), ...exportNotesOf(inputWarnings), ...anchorWarnings];
  warnings.push(...inputWarnings, ...anchorWarnings);
  const compiled = mastered.projects.map((project, i) => {
    if (i === defaultIndex) return { project, outlines: base.outlines };
    const own: string[] = [];
    const outlines = isPostScript ? compileCffOutlines(project, own, null, new Set(), false) : compileTrueTypeOutlines(project, tolerance, own, keepAll);
    // What holds for the default master too has been said already.
    const isNew = (warning: string) => !baseWarnings.has(warning);
    const inMaster = (warning: string) => `master '${masters[i].name}': ${warning}`;
    notes.push(...exportNotesOf(own).filter(isNew).map(inMaster));
    warnings.push(...own.filter(isNew).map(inMaster));
    return { project, outlines };
  });

  const { axisOrder } = model;
  const drawnOnly = <T>(name: string, items: T[]) => items.map((item, i) => (mastered.present.get(name)?.[i] === false ? null : item));
  if (isPostScript) {
    const { table, varied } = buildVariableCff(
      { projects: mastered.projects, defaultIndex, model, present: mastered.present, outlines: base.outlines, glyphIn: (master, gid) => compiled[master].outlines.glyphs[gid].glyph, hinting, unhinted },
      problems,
      options.subroutinize ?? true
    );
    throwIfAny(problems);
    const advances = base.outlines.glyphs.map(({ gid, name }) => {
      const { model: sub, items } = model.subModel(drawnOnly(name, compiled.map(({ outlines }) => outlines.glyphs[gid].advanceWidth)));
      return sub.regionDeltas(items);
    });
    return finish([{ tag: "CFF2", data: table }], advances, varied);
  }

  const points = compiled.map(({ project: own, outlines }) => readGlyphPoints(outlines as TrueTypeOutlines, project.verticalText ? (glyph) => verticalPlace(own, glyph) : undefined));
  const glyphs = base.outlines.glyphs.map(({ gid, name }) => {
    return glyphVariation(name, drawnOnly(name, points.map((master) => master[gid])), model, options.optimizeDeltas ?? true, problems);
  });
  throwIfAny(problems);
  const cvar = hinting ? controlVariations(hinting, model) : [];
  return finish(
    [{ tag: "gvar", data: encodeGvar(glyphs.map(({ tuples }) => tuples), axisOrder) }, ...(cvar.length > 0 ? [{ tag: "cvar", data: encodeCvar(cvar, axisOrder) }] : [])],
    glyphs.map(({ advance }) => advance),
    glyphs.filter(({ tuples }) => tuples.length > 0).length
  );

  function verticalVariations(): Uint8Array {
    const deltasOf = (valueOf: (place: VerticalPlace) => number) =>
      base.outlines.glyphs.map(({ gid, name }) => {
        const { model: sub, items } = model.subModel(drawnOnly(name, compiled.map(({ project: own, outlines }) => valueOf(verticalPlace(own, outlines.glyphs[gid].glyph)))));
        return sub.regionDeltas(items);
      });
    return encodeVvar(deltasOf(({ height }) => height), isPostScript ? deltasOf(({ origin }) => origin) : null, axisOrder);
  }

  /** The tables that every variable font has, with those of its outlines. */
  function finish(outlineTables: TableEntry[], advances: RegionDelta[][], variedGlyphs: number): CompileResult<VariableCompileReport> {
    const metrics = metricVariations(compiled, model);
    const nameWarnings: string[] = [];
    const axes = buildAxisTables(space.axes, defaultProject.instances ?? [], nameWarnings, {
      familyName: defaultProject.familyName,
      styleName: defaultProject.styleName,
      isItalic: styleFlags(defaultProject).isItalic,
      existingNames: projectNames(defaultProject),
    });
    const tables = [
      ...base.tables.filter(({ tag }) => tag !== "name" && tag !== "CFF "),
      ...outlineTables,
      { tag: "name", data: buildNameTable(defaultProject, nameWarnings, axes.names) },
      { tag: "fvar", data: axes.fvar },
      { tag: "HVAR", data: encodeHvar(advances, axisOrder) },
      ...(project.verticalText ? [{ tag: "VVAR", data: verticalVariations() }] : []),
      ...(metrics.length > 0 ? [{ tag: "MVAR", data: encodeMvar(metrics, axisOrder) }] : []),
      { tag: "STAT", data: axes.stat },
      ...(axes.avar ? [{ tag: "avar", data: axes.avar }] : []),
    ];
    const addedNames = nameWarnings.filter((warning) => !warnings.includes(warning));
    warnings.push(...addedNames);
    const report: VariableCompileReport = {
      ...base.report,
      exportNotes: [...new Set([...notes, ...addedNames])],
      axes: space.axes.length,
      masters: masters.length,
      instances: axes.instanceCount,
      variedGlyphs,
    };
    return compileResult(assembleSfnt(tables, isPostScript ? SFNT_VERSION.cff : SFNT_VERSION.trueType), report, options.validate);
  }
}

/** The points of a glyph as they are written, by contour. */
function pointsOf(glyph: GlyphData, byName: ReadonlyMap<string, GlyphData>, tolerance: number): TTPoint[][] {
  const contours = glyph.components.length > 0 ? decomposedContours(glyph, byName, []) : glyph.contours;
  return contours.filter(hasValidCoordinates).map((contour) => contourToTrueTypePoints(contour, tolerance, true)).filter((ring) => ring.length >= 2);
}

/** `projects` have the curves as they were drawn, whose handles say where they are level. */
function hintingOfMasters(projects: FontProject[], { masters, defaultIndex }: DesignSpace, source: FontProject): Hinting[] {
  const own = projects.map((project, i) => resolveHinting({ ...source, metrics: project.metrics, glyphs: project.glyphs }, masters[i].master.hinting ?? {}));
  const unitsPerEm = unitsPerEmOf(projects[defaultIndex].metrics);
  return own.map((hinting, i) => (i === defaultIndex ? hinting : matchedHinting(own[defaultIndex], hinting, unitsPerEm)));
}

/** How the control values move, by region. */
function controlVariations(hinting: Hinting[], model: VariationModel): { support: Support; deltas: number[] }[] {
  const [, ...deltas] = model.getDeltas(hinting.map(controlValues));
  return deltas.flatMap((moves, i) => (moves.some((move) => move !== 0) ? [{ support: model.supports[i + 1], deltas: moves }] : []));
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
