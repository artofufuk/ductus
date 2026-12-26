/** The masters of a variable font, made ready to interpolate point by point. */
import type { DesignAxis, FontMaster, FontProject, GlyphComponent, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import { decomposedContours } from "../glyphs/components.js";
import { cubicToQuadraticCompatible } from "../glyphs/quadratic.js";
import { verticalFields } from "../tables/vertical.js";
import { mapValue, normalizeValue, quantize, type Location } from "./model.js";

/** Thrown when the masters cannot be merged into one variable font. */
export class IncompatibleMastersError extends Error {
  constructor(readonly problems: string[]) {
    super(`Masters are not compatible:\n${problems.slice(0, 20).join("\n")}${problems.length > 20 ? `\n(${problems.length - 20} more)` : ""}`);
    this.name = "IncompatibleMastersError";
  }
}

export function throwIfAny(problems: string[]): void {
  if (problems.length > 0) throw new IncompatibleMastersError(problems);
}

/** A master with its place in the design space. */
export interface ResolvedMaster {
  master: FontMaster;
  /** What messages call it. */
  name: string;
  /** Normalized, F2Dot14-quantized location (zero axes left out). */
  location: Location;
}

export interface DesignSpace {
  axes: DesignAxis[];
  masters: ResolvedMaster[];
  /** Index of the master at the default of every axis. */
  defaultIndex: number;
}

/** Throws IncompatibleMastersError when the axes or masters do not make a design space. */
export function resolveDesignSpace(project: FontProject): DesignSpace {
  const axes = project.axes ?? [];
  const problems: string[] = [];
  if (axes.length === 0) problems.push("the project has no design axes");
  if ((project.masters ?? []).length < 2) problems.push("a variable font needs at least two masters");
  for (const { tag, min, default: def, max } of axes) {
    if (!/^[\x20-\x7e]{1,4}$/.test(tag)) problems.push(`axis tag '${tag}' is not 1 to 4 printable ASCII characters`);
    if (!(min <= def && def <= max) || min === max) problems.push(`axis '${tag}' needs min <= default <= max and a range`);
  }
  throwIfAny(problems);

  const masters = project.masters.map((master): ResolvedMaster => {
    const name = master.name || master.id;
    const location: Location = {};
    for (const { tag, min, default: def, max, map } of axes) {
      const value = master.location[tag] ?? def;
      if (value < min || value > max) problems.push(`master '${name}' lies outside axis '${tag}' (${value})`);
      const normalized = quantize(mapValue(map, normalizeValue(value, min, def, max)));
      if (normalized !== 0) location[tag] = normalized;
    }
    return { master, name, location };
  });
  const defaultIndex = masters.findIndex(({ location }) => Object.keys(location).length === 0);
  if (defaultIndex < 0) problems.push("no master sits at the default of every axis");
  throwIfAny(problems);
  return { axes, masters, defaultIndex };
}

export interface MasterProjects {
  /** A project per master, with the same quadratic segments in every master. */
  projects: FontProject[];
  /** For each glyph, whether each master draws it. */
  present: Map<string, boolean[]>;
}

const draws = (layer: GlyphLayer) => layer.contours.length > 0 || (layer.components ?? []).length > 0;

/**
 * The layer of `glyph` in each master, or null in a master that does not draw
 * it: it has no layer, or an empty one where the default master draws, which
 * varLib treats as a sparse master.
 */
function layersOf(glyph: GlyphData, { masters, defaultIndex }: DesignSpace): { base: GlyphLayer; layers: (GlyphLayer | null)[] } {
  const { advanceWidth, contours, anchors, components } = glyph;
  const base: GlyphLayer = { advanceWidth, ...verticalFields(glyph), contours, anchors, components };
  const layers = masters.map(({ master }, i) => {
    if (i === defaultIndex) return base;
    const layer = glyph.layers?.[master.id];
    return layer && (draws(layer) || !draws(base)) ? layer : null;
  });
  return { base, layers };
}

/** What keeps `layer` from interpolating with the default master's `base`. */
function incompatibilities(layer: GlyphLayer, base: GlyphLayer, where: string): string[] {
  if (layer.contours.length !== base.contours.length) {
    return [`${where} has ${layer.contours.length} contours; the default master has ${base.contours.length}`];
  }
  const problems: string[] = [];
  layer.contours.forEach((contour, i) => {
    const reference = base.contours[i];
    const sameNodes = contour.nodes.length === reference.nodes.length && contour.nodes.every((n, k) => n.degree === reference.nodes[k].degree);
    if (contour.closed !== reference.closed || !sameNodes) {
      problems.push(`${where}: contour ${i + 1} does not have the default master's nodes and segment types`);
    }
  });
  const expected = base.components ?? [];
  const components = layer.components ?? expected;
  if (components.length !== expected.length || components.some((c, k) => c.baseGlyph !== expected[k].baseGlyph)) {
    problems.push(`${where} does not use the default master's components`);
  }
  return problems;
}

/** The contours of each layer with every cubic segment in as many quadratics as its worst master needs; without a tolerance they stay cubic. */
function compatibleContours(layers: (GlyphLayer | null)[], tolerance: number | null): (GlyphContour[] | null)[] {
  if (tolerance === null) return layers.map((layer) => layer && layer.contours);
  const drawn = layers.filter((layer) => layer !== null);
  const byContour = drawn[0].contours.map((_, i) => cubicToQuadraticCompatible(drawn.map((layer) => layer.contours[i]), tolerance));
  return layers.map((layer) => layer && byContour.map((masters) => masters[drawn.indexOf(layer)]));
}

/** Scale, turn and mirror: gvar can move a component but not change these. */
const linearPart = (c: GlyphComponent) => [c.xScale ?? 1, c.yScale ?? 1, c.xyScale ?? 0, c.yxScale ?? 0];

function sameTransforms(a: GlyphComponent[], b: GlyphComponent[]): boolean {
  return a.every((component, i) => {
    const other = linearPart(b[i]);
    return linearPart(component).every((v, k) => Math.abs(v - other[k]) <= 1e-9);
  });
}

/**
 * One project per master, with outlines converted to compatible quadratics where there is a `tolerance`.
 * Reports what does not interpolate in `problems`.
 */
export function masterProjects(project: FontProject, space: DesignSpace, tolerance: number | null, problems: string[]): MasterProjects {
  const { masters, defaultIndex } = space;
  const glyphs: Record<string, GlyphData>[] = masters.map(() => ({}));
  const present = new Map<string, boolean[]>();
  const decomposed: string[] = [];
  for (const [name, glyph] of Object.entries(project.glyphs)) {
    const { base, layers } = layersOf(glyph, space);
    present.set(name, layers.map((layer) => layer !== null));

    const found = layers.flatMap((layer, i) =>
      layer && i !== defaultIndex ? incompatibilities(layer, base, `glyph '${name}' in master '${masters[i].name}'`) : []
    );
    problems.push(...found);
    if (found.length > 0) continue;
    const contours = compatibleContours(layers, tolerance);
    layers.forEach((layer, i) => {
      const { advanceWidth, anchors, components } = layer ?? base;
      glyphs[i][name] = {
        ...glyph,
        // A master that says nothing has the place of the default one
        ...verticalFields(layer ?? base),
        advanceWidth,
        contours: contours[i] ?? contours[defaultIndex]!,
        anchors,
        components: components ?? glyph.components,
        layers: undefined,
      };
    });
    const varies = layers.some((layer) => layer?.components && !sameTransforms(layer.components, base.components ?? []));
    if (varies) decomposed.push(name);
  }

  // A glyph whose component transforms differ between masters is drawn as outlines instead.
  for (const byName of problems.length > 0 ? [] : glyphs) {
    const lookup = new Map(Object.entries(byName));
    for (const name of decomposed) {
      byName[name] = { ...byName[name], contours: decomposedContours(byName[name], lookup, problems), components: [] };
      lookup.set(name, byName[name]);
    }
  }
  const projects = masters.map(({ master }, i) => ({ ...project, metrics: master.metrics ?? project.metrics, glyphs: glyphs[i] }));
  return { projects, present };
}
