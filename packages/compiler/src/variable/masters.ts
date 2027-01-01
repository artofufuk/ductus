/** The masters of a variable font, made ready to interpolate point by point. */
import type { DesignAxis, FontMaster, FontProject, GlyphComponent, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import { componentTransform, decomposedContours } from "../glyphs/components.js";
import { fitsF2Dot14, fitsInt16 } from "../binary.js";
import { cubicToQuadraticCompatible } from "../glyphs/quadratic.js";
import { verticalFields } from "../tables/vertical.js";
import { mapValue, normalizeValue, quantize, type Location, type VariationModel } from "./model.js";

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
  /** Unconverted cubic/source master projects, populated when `keepRaw` is true and `tolerance` is non-null. */
  rawProjects?: FontProject[];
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
    if (!layer) return null;
    if (draws(layer) || !draws(base)) return layer;
    // Preserve sparse composite layers that omit components to inherit base components.
    if (layer.components === undefined && (base.components ?? []).length > 0 && layer.contours.length === 0) return layer;
    return null;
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

function interpolateContours(base: GlyphContour[], presentContours: GlyphContour[][], weights: number[]): GlyphContour[] {
  const mix = (valueOf: (c: GlyphContour[]) => number) => presentContours.reduce((sum, contours, i) => sum + weights[i] * valueOf(contours), 0);
  return base.map((contour, c) => ({
    ...contour,
    nodes: contour.nodes.map((node, n) => ({
      ...node,
      x: mix((cs) => cs[c].nodes[n].x),
      y: mix((cs) => cs[c].nodes[n].y),
      inX: mix((cs) => cs[c].nodes[n].inX),
      inY: mix((cs) => cs[c].nodes[n].inY),
      outX: mix((cs) => cs[c].nodes[n].outX),
      outY: mix((cs) => cs[c].nodes[n].outY),
    })),
  }));
}

function interpolateLayerData(base: GlyphLayer, presentLayers: GlyphLayer[], presentContours: GlyphContour[][], weights: number[]): GlyphLayer {
  const mix = (valueOf: (layer: GlyphLayer) => number) => presentLayers.reduce((sum, layer, i) => sum + weights[i] * valueOf(layer), 0);
  const baseComps = base.components ?? [];
  const components: GlyphComponent[] = baseComps.map((component, idx) => {
    const inLayer = (layer: GlyphLayer) => {
      const other = layer.components?.[idx];
      return other?.baseGlyph === component.baseGlyph ? other : component;
    };
    const hasTransform = presentLayers.some((layer) => {
      const c = inLayer(layer);
      return c.xScale !== undefined || c.yScale !== undefined || c.xyScale !== undefined || c.yxScale !== undefined;
    });
    return {
      baseGlyph: component.baseGlyph,
      xOffset: mix((layer) => inLayer(layer).xOffset),
      yOffset: mix((layer) => inLayer(layer).yOffset),
      ...(hasTransform && {
        xScale: mix((layer) => inLayer(layer).xScale ?? 1),
        yScale: mix((layer) => inLayer(layer).yScale ?? 1),
        xyScale: mix((layer) => inLayer(layer).xyScale ?? 0),
        yxScale: mix((layer) => inLayer(layer).yxScale ?? 0),
      }),
    };
  });
  return {
    advanceWidth: mix((layer) => layer.advanceWidth),
    ...(base.advanceHeight !== undefined && { advanceHeight: Math.round(mix((layer) => layer.advanceHeight ?? base.advanceHeight!)) }),
    ...(base.verticalOrigin !== undefined && { verticalOrigin: Math.round(mix((layer) => layer.verticalOrigin ?? base.verticalOrigin!)) }),
    contours: interpolateContours(base.contours, presentContours, weights),
    anchors: base.anchors.map((anchor) => {
      const inLayer = (layer: GlyphLayer) => layer.anchors.find(({ name }) => name === anchor.name) ?? anchor;
      return { name: anchor.name, x: mix((layer) => inLayer(layer).x), y: mix((layer) => inLayer(layer).y) };
    }),
    components,
  };
}

function cannotStayTtfComposite(glyph: GlyphData, allGlyphs: Record<string, GlyphData>): boolean {
  if (glyph.components.length === 0) return false;
  if (glyph.contours.length > 0) return true;
  return glyph.components.some((component) => {
    const base = allGlyphs[component.baseGlyph];
    if (base?.export === false) return true;
    const { xx, xy, yx, yy, dx, dy } = componentTransform(component);
    return ![xx, xy, yx, yy].every(fitsF2Dot14) || ![dx, dy].every((offset) => fitsInt16(Math.round(offset)));
  });
}

/**
 * One project per master, with outlines converted to compatible quadratics where there is a `tolerance`.
 * Reports what does not interpolate in `problems`.
 */
export function masterProjects(project: FontProject, space: DesignSpace, tolerance: number | null, problems: string[], model?: VariationModel, keepRaw = false): MasterProjects {
  const { masters, defaultIndex } = space;
  const glyphs: Record<string, GlyphData>[] = masters.map(() => ({}));
  const rawGlyphs = keepRaw && tolerance !== null ? masters.map(() => ({} as Record<string, GlyphData>)) : null;
  const present = new Map<string, boolean[]>();
  const decomposed = new Set<string>();
  const componentRefs = new Map<string, string[]>();
  for (const [name, glyph] of Object.entries(project.glyphs)) {
    const { base, layers } = layersOf(glyph, space);
    present.set(name, layers.map((layer) => layer !== null));
    if ((base.components ?? []).length > 0) componentRefs.set(name, (base.components ?? []).map((c) => c.baseGlyph));

    const found = layers.flatMap((layer, i) =>
      layer && i !== defaultIndex ? incompatibilities(layer, base, `glyph '${name}' in master '${masters[i].name}'`) : []
    );
    problems.push(...found);
    if (found.length > 0) continue;
    const contours = compatibleContours(layers, tolerance);
    const presentLayers = layers.filter((layer): layer is GlyphLayer => layer !== null);
    const presentContours = contours.filter((c): c is GlyphContour[] => c !== null);
    const presentRawContours = rawGlyphs ? presentLayers.map((layer) => layer.contours) : null;
    const subModel = model && presentLayers.length < layers.length ? model.subModel(layers).model : null;
    layers.forEach((layer, i) => {
      if (layer !== null) {
        const { advanceWidth, anchors, components } = layer;
        glyphs[i][name] = {
          ...glyph,
          ...verticalFields(layer),
          advanceWidth,
          contours: contours[i]!,
          anchors,
          components: components ?? glyph.components,
          layers: undefined,
        };
        if (rawGlyphs) {
          rawGlyphs[i][name] = {
            ...glyph,
            ...verticalFields(layer),
            advanceWidth,
            contours: layer.contours,
            anchors,
            components: components ?? glyph.components,
            layers: undefined,
          };
        }
      } else if (subModel) {
        const weights = subModel.masterScalars(masters[i].location);
        const interpolated = interpolateLayerData({ ...base, contours: contours[defaultIndex]! }, presentLayers, presentContours, weights);
        glyphs[i][name] = {
          ...glyph,
          ...verticalFields(interpolated),
          advanceWidth: interpolated.advanceWidth,
          contours: interpolated.contours,
          anchors: interpolated.anchors,
          components: interpolated.components ?? glyph.components,
          layers: undefined,
        };
        if (rawGlyphs && presentRawContours) {
          rawGlyphs[i][name] = {
            ...glyph,
            ...verticalFields(interpolated),
            advanceWidth: interpolated.advanceWidth,
            contours: interpolateContours(base.contours, presentRawContours, weights),
            anchors: interpolated.anchors,
            components: interpolated.components ?? glyph.components,
            layers: undefined,
          };
        }
      } else {
        const { advanceWidth, anchors, components } = base;
        glyphs[i][name] = {
          ...glyph,
          ...verticalFields(base),
          advanceWidth,
          contours: contours[defaultIndex]!,
          anchors,
          components: components ?? glyph.components,
          layers: undefined,
        };
        if (rawGlyphs) {
          rawGlyphs[i][name] = {
            ...glyph,
            ...verticalFields(base),
            advanceWidth,
            contours: base.contours,
            anchors,
            components: components ?? glyph.components,
            layers: undefined,
          };
        }
      }
    });
    const varies = layers.some((layer) => layer?.components && !sameTransforms(layer.components, base.components ?? []));
    const mustDecompose = tolerance === null ? (base.components ?? []).length > 0 : varies || layers.some((layer) => layer !== null && cannotStayTtfComposite({ ...glyph, contours: layer.contours, components: layer.components ?? glyph.components }, project.glyphs));
    if (mustDecompose) decomposed.add(name);
  }

  // A glyph that is drawn out needs a master wherever anything in it has one, also when a part between them stays a composite
  const presenceOf = (name: string): boolean[] => {
    const parts = new Set([name]);
    for (const part of parts) for (const ref of componentRefs.get(part) ?? []) if (present.has(ref)) parts.add(ref);
    return masters.map((_, i) => [...parts].some((part) => present.get(part)?.[i] === true));
  };
  const drawnOut = [...decomposed].map((name) => [name, presenceOf(name)] as const);
  for (const [name, own] of drawnOut) present.set(name, own);

  // A glyph whose component transforms differ between masters (or must be flattened) is drawn as outlines instead.
  if (tolerance !== null) {
    for (const byName of problems.length > 0 ? [] : glyphs) {
      const lookup = new Map(Object.entries(byName));
      for (const name of decomposed) {
        byName[name] = { ...byName[name], contours: decomposedContours(byName[name], lookup, problems), components: [] };
        lookup.set(name, byName[name]);
      }
    }
  }
  const projects = masters.map(({ master }, i) => ({ ...project, metrics: master.metrics ?? project.metrics, glyphs: glyphs[i] }));
  const rawProjects = rawGlyphs ? masters.map(({ master }, i) => ({ ...project, metrics: master.metrics ?? project.metrics, glyphs: rawGlyphs[i] })) : undefined;
  return { projects, ...(rawProjects && { rawProjects }), present };
}
