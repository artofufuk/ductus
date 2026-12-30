/** Components: resolving them to outlines, and building accented letters from them. */
import { hasOutline, outlineOf, withOutline } from "./packed-glyph.js";
import { smartLayer } from "@ductus/compiler";
import type { FontProject, GlyphComponent, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import { DIACRITIC_RECIPES, type DiacriticRecipe } from "./diacritics.js";
import { defaultMasterId, masterLayer } from "./interpolation/index.js";
import { withoutKerningOf } from "./kerning.js";
import { contoursBounds, transformContours, type Matrix } from "./outline/index.js";

export { DIACRITIC_RECIPES } from "./diacritics.js";
export type { DiacriticRecipe } from "./diacritics.js";

/** The matrix that applies the second and then the first. */
export function matrixAfter([a1, b1, c1, d1, e1, f1]: Matrix, [a2, b2, c2, d2, e2, f2]: Matrix): Matrix {
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function componentMatrix({ xScale = 1, yxScale = 0, xyScale = 0, yScale = 1, xOffset, yOffset }: GlyphComponent): Matrix {
  return [xScale, xyScale, yxScale, yScale, xOffset, yOffset];
}

/**
 * Recursively resolves own contours + components for a glyph in the given master.
 */
export function decomposeGlyph(project: FontProject, glyphName: string, masterId = defaultMasterId(project)): GlyphContour[] {
  /** `parents` holds the glyphs on the way here: one that contains itself ends there. */
  const resolve = (name: string, matrix: Matrix, parents: string[], settings?: Record<string, number>): GlyphContour[] => {
    const layer = parents.includes(name) ? null : smartLayer((own) => masterLayer(project, own, masterId), name, settings);
    if (!layer) return [];
    const path = [...parents, name];
    return [
      ...transformContours(outlineOf(layer), matrix),
      ...(layer.components ?? []).flatMap((component) => resolve(component.baseGlyph, matrixAfter(matrix, componentMatrix(component)), path, component.smart)),
    ];
  };
  return resolve(glyphName, [1, 0, 0, 1, 0, 0], []);
}

/** The glyphs that `glyphName` is made of in a master, itself first; undefined for those that are missing. */
function glyphSources(project: FontProject, glyphName: string, masterId: string): Map<string, GlyphData | undefined> {
  const sources = new Map<string, GlyphData | undefined>();
  const visit = (name: string): void => {
    if (sources.has(name)) return;
    sources.set(name, project.glyphs[name]);
    for (const { baseGlyph, smart } of masterLayer(project, name, masterId)?.components ?? []) {
      visit(baseGlyph);
      for (const axis of Object.keys(smart ?? {})) sources.set(`${baseGlyph}.${axis}`, project.glyphs[`${baseGlyph}.${axis}`]);
    }
  };
  visit(glyphName);
  return sources;
}

/** So many outlines are held at the most, and twice as many just before the earlier ones go. */
const MOST_RESOLVED = 1500;

/**
 * Returns a `decomposeGlyph` that gives the same array again until the glyph or
 * one that it is made of changes. Glyphs must be replaced when they change,
 * never modified in place.
 */
export function createOutlineResolver(): (project: FontProject, glyphName: string, masterId?: string) => GlyphContour[] {
  interface Resolved {
    masterId: string;
    defaultId: string;
    sources: Map<string, GlyphData | undefined>;
    contours: GlyphContour[];
  }
  // Those that were asked for of late. Somebody who scrolls through a Chinese font has seen all of it in the end
  let [recent, count] = [new WeakMap<GlyphData, Resolved>(), 0];
  let earlier = recent;
  const remember = (glyph: GlyphData, resolved: Resolved) => {
    if (!recent.has(glyph) && ++count > MOST_RESOLVED) [earlier, recent, count] = [recent, new WeakMap(), 1];
    recent.set(glyph, resolved);
  };
  return (project, glyphName, masterId = defaultMasterId(project)) => {
    const glyph = project.glyphs[glyphName];
    if (!glyph) return [];
    const defaultId = defaultMasterId(project);
    const known = recent.get(glyph) ?? earlier.get(glyph);
    if (
      known?.masterId === masterId &&
      known.defaultId === defaultId &&
      [...known.sources].every(([name, source]) => project.glyphs[name] === source)
    ) {
      if (!recent.has(glyph)) remember(glyph, known);
      return known.contours;
    }
    const contours = decomposeGlyph(project, glyphName, masterId);
    remember(glyph, { masterId, defaultId, sources: glyphSources(project, glyphName, masterId), contours });
    return contours;
  };
}

/** The glyph of a mark: a combining one ("acutecomb") and a spacing one ("acute") stand in for each other. */
function resolveMarkName({ glyphs }: FontProject, name: string): string | undefined {
  const other = name.endsWith("comb") ? name.slice(0, -"comb".length) : `${name}comb`;
  return [name, other].find((candidate) => glyphs[candidate]);
}

/** Where `mark` goes on `base`: anchor on anchor, or by the shapes when one of the anchors is missing. */
function markOffset(
  project: FontProject,
  base: string,
  mark: string,
  anchorName: string,
  masterId: string
): Pick<GlyphComponent, "xOffset" | "yOffset"> {
  const anchorOf = (glyph: string, name: string) => masterLayer(project, glyph, masterId)?.anchors.find((anchor) => anchor.name === name);
  const rounded = (x: number, y: number) => ({ xOffset: Math.round(x), yOffset: Math.round(y) });
  const baseAnchor = anchorOf(base, anchorName);
  const markAnchor = anchorOf(mark, `_${anchorName}`);
  if (baseAnchor && markAnchor) return rounded(baseAnchor.x - markAnchor.x, baseAnchor.y - markAnchor.y);

  const baseBox = contoursBounds(decomposeGlyph(project, base, masterId));
  const markBox = contoursBounds(decomposeGlyph(project, mark, masterId));
  if (!baseBox || !markBox) return { xOffset: 0, yOffset: 0 };
  const centered = (baseBox.xMin + baseBox.xMax) / 2 - (markBox.xMin + markBox.xMax) / 2;
  const below = baseBox.yMin - markBox.yMax;
  switch (anchorName) {
    case "bottom":
    case "cedilla":
      return rounded(centered, below);
    case "ogonek":
      return rounded(baseBox.xMax - markBox.xMax, below);
    case "center":
    case "overlay":
      return rounded(centered, (baseBox.yMin + baseBox.yMax) / 2 - (markBox.yMin + markBox.yMax) / 2);
    default: {
      const gap = Math.round(project.metrics.unitsPerEm * 0.05);
      return rounded(centered, baseBox.yMax + gap - markBox.yMin);
    }
  }
}

/**
 * Builds a composite GlyphData from a DiacriticRecipe using anchor-based placement
 * with geometric fallback. Returns null if the base or any mark glyph is missing.
 */
export function buildComposite(project: FontProject, { name, unicode, base, marks }: DiacriticRecipe): GlyphData | null {
  const resolved = marks.flatMap(({ glyph, anchor }) => {
    const mark = resolveMarkName(project, glyph);
    return mark === undefined ? [] : [{ mark, anchor }];
  });
  if (!project.glyphs[base] || resolved.length < marks.length) return null;

  const compositeLayer = (masterId: string, advanceWidth: number) => ({
    advanceWidth,
    contours: [],
    anchors: [],
    components: [
      { baseGlyph: base, xOffset: 0, yOffset: 0 },
      ...resolved.map(({ mark, anchor }) => ({ baseGlyph: mark, ...markOffset(project, base, mark, anchor, masterId) })),
    ],
  });
  const defaultId = defaultMasterId(project);
  const layers = project.masters.flatMap(({ id }): [string, GlyphLayer][] => {
    const baseLayer = id === defaultId ? null : masterLayer(project, base, id);
    return baseLayer ? [[id, compositeLayer(id, baseLayer.advanceWidth)]] : [];
  });
  return {
    name,
    unicode,
    character: String.fromCodePoint(unicode),
    status: "draft",
    ...compositeLayer(defaultId, project.glyphs[base].advanceWidth),
    ...(layers.length > 0 && { layers: Object.fromEntries(layers) }),
  };
}

export interface BuiltComposites {
  project: FontProject;
  built: string[];
  /** Those that were left alone: with a drawing already, or with parts missing. */
  skipped: string[];
  /** Those with a drawing of their own, or made of parts already. */
  drawn: string[];
  /** Those that lack a letter or a mark, and which. */
  incomplete: { name: string; needs: string[] }[];
}

/** The glyphs that a recipe needs and the font does not have. */
const missingParts = (project: FontProject, { base, marks }: DiacriticRecipe): string[] =>
  [...(project.glyphs[base] ? [] : [base]), ...marks.flatMap(({ glyph }) => (resolveMarkName(project, glyph) ? [] : [glyph]))];

/**
 * Builds all available composites from DIACRITIC_RECIPES for the project. One
 * that has a drawing stays as it is, unless `overwrite` says otherwise.
 */
export function buildAllComposites(
  project: FontProject,
  { overwrite = false }: { overwrite?: boolean } = {}
): BuiltComposites {
  const glyphs = { ...project.glyphs };
  const [built, skipped, drawn]: string[][] = [[], [], []];
  const incomplete: BuiltComposites["incomplete"] = [];
  for (const recipe of DIACRITIC_RECIPES) {
    // One that was only opened, and has nothing on its artboard yet, is built like one that is missing
    const existing = glyphs[recipe.name];
    const isDrawn = existing !== undefined && !overwrite && hasDrawing(existing);
    const composite = isDrawn ? null : buildComposite(project, recipe);
    if (composite) glyphs[recipe.name] = { ...existing, ...composite };
    (composite ? built : skipped).push(recipe.name);
    if (isDrawn) drawn.push(recipe.name);
    else if (!composite) incomplete.push({ name: recipe.name, needs: missingParts(project, recipe) });
  }
  return { project: { ...project, glyphs }, built, skipped, drawn, incomplete };
}

const hasDrawing = (glyph: GlyphData): boolean =>
  [glyph, ...Object.values(glyph.layers ?? {})].some((layer) => hasOutline(layer) || (layer.components?.length ?? 0) > 0);

/** The masters in which a glyph is made of parts, and would lose them by `drawOutComponents`. */
export function mastersWithParts(project: FontProject, glyphName: string): string[] {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return [];
  const base = defaultMasterId(project);
  return project.masters.map(({ id }) => id).filter((id) => ((id === base ? glyph : glyph.layers?.[id])?.components?.length ?? 0) > 0);
}

/** Draws the parts of a glyph out in every master, so that it can be changed by itself. */
export function drawOutComponents(project: FontProject, glyphName: string): FontProject {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return project;
  const layers = Object.entries(glyph.layers ?? {});
  if (!glyph.components.length && !layers.some(([, layer]) => layer.components?.length)) return project;

  const flatten = <T extends GlyphLayer>(layer: T, id: string): T =>
    layer.components?.length ? { ...withOutline(layer, decomposeGlyph(project, glyphName, id)), components: [] } : layer;
  const drawn = flatten(glyph, defaultMasterId(project));
  const next = layers.length
    ? { ...drawn, layers: Object.fromEntries(layers.map(([id, layer]) => [id, flatten(layer, id)])) }
    : drawn;
  return { ...project, glyphs: { ...project.glyphs, [glyphName]: next } };
}

/** Names of glyphs outside `gone` that reference any glyph in `gone` as a component in any master. */
export function dependentGlyphs(project: FontProject, gone: ReadonlySet<string>): string[] {
  const usesGone = (glyph: GlyphData) =>
    [glyph, ...Object.values(glyph.layers ?? {})].some(({ components = [] }) => components.some(({ baseGlyph }) => gone.has(baseGlyph)));
  return Object.values(project.glyphs)
    .filter((glyph) => !gone.has(glyph.name) && usesGone(glyph))
    .map(({ name }) => name);
}

/** The font without these letters and their kerning. Letters that are made of them have the parts as outlines of their own. */
export function deleteLetters(project: FontProject, names: readonly string[]): FontProject {
  const gone = new Set(names);
  const whole = dependentGlyphs(project, gone).reduce((font, name) => drawOutComponents(font, name), project);
  const kept = withoutKerningOf(whole, gone);
  const sequences = kept.variationSequences?.filter(({ glyph }) => !glyph || !gone.has(glyph));
  return { ...kept, ...(sequences && { variationSequences: sequences }), glyphs: Object.fromEntries(Object.entries(whole.glyphs).filter(([name]) => !gone.has(name))) };
}

/** Moves one part of a glyph in one master, or changes its settings if it is a smart one. */
export function moveComponent(project: FontProject, glyphName: string, index: number, offset: { xOffset?: number; yOffset?: number; smart?: Record<string, number> }, masterId = defaultMasterId(project)): FontProject {
  const glyph = project.glyphs[glyphName];
  const layer = glyph && masterLayer(project, glyphName, masterId);
  if (!layer?.components?.[index]) return project;
  return withComponents(project, glyphName, layer.components.map((component, i) => (i === index ? { ...component, ...offset } : component)), masterId);
}

function withComponents(project: FontProject, glyphName: string, components: GlyphComponent[], masterId: string): FontProject {
  const glyph = project.glyphs[glyphName];
  const layer = masterLayer(project, glyphName, masterId)!;
  const next: GlyphData = masterId === defaultMasterId(project) ? { ...glyph, components } : { ...glyph, layers: { ...glyph.layers, [masterId]: { ...layer, components } } };
  return { ...project, glyphs: { ...project.glyphs, [glyphName]: next } };
}

/** Puts a part into a glyph, in every master that has the glyph. */
export function addComponent(project: FontProject, glyphName: string, part: string): FontProject {
  if (!project.glyphs[glyphName] || !project.glyphs[part] || containsGlyph(project, part, glyphName)) return project;
  return inEveryMaster(project, glyphName, (components) => [...components, { baseGlyph: part, xOffset: 0, yOffset: 0 }]);
}

export function removeComponent(project: FontProject, glyphName: string, index: number): FontProject {
  return project.glyphs[glyphName] ? inEveryMaster(project, glyphName, (components) => components.filter((_, i) => i !== index)) : project;
}

/** Whether `glyphName` is made of `other`, or is it. */
function containsGlyph(project: FontProject, glyphName: string, other: string): boolean {
  return [...glyphSources(project, glyphName, defaultMasterId(project)).keys()].includes(other);
}

function inEveryMaster(project: FontProject, glyphName: string, change: (components: GlyphComponent[]) => GlyphComponent[]): FontProject {
  const { layers = {} } = project.glyphs[glyphName];
  return [defaultMasterId(project), ...Object.keys(layers).filter((id) => id !== defaultMasterId(project))].reduce(
    (next, id) => withComponents(next, glyphName, change(masterLayer(next, glyphName, id)?.components ?? []), id),
    project
  );
}
