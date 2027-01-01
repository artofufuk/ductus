/** Changing the size, the place or the slant of many letters at once. */
import { verticalFields } from "@ductus/compiler";
import type { FontProject, FontVerticalMetrics, GlyphComponent, GlyphContour, GlyphData, GlyphLayer, KerningPair, MasterHinting } from "@ductus/shared";
import { scaleFeatureCode } from "./features/scale.js";
import { scaleMetricsKeys } from "./metrics/keys.js";
import { isPacked, outlineOf, packed, withOutlineFrom } from "./packed-glyph.js";
import { componentMatrix, decomposeGlyph, matrixAfter } from "./components.js";
import { defaultLayer, defaultMasterId, masterLayer } from "./interpolation/index.js";
import { contoursBounds, roundContours, transformContours, type BoundingBox, type Matrix } from "./outline/index.js";

export interface GlyphChange {
  /** What happens to each letter, or that for a letter with this box and advance width; null for nothing. */
  matrix?: Matrix | ((box: BoundingBox, advanceWidth: number) => Matrix | null);
  /** Changes the outline itself before that. */
  reshape?: (contours: GlyphContour[]) => GlyphContour[];
}

const UNCHANGED: Matrix = [1, 0, 0, 1, 0, 0];

const inverse = ([a, b, c, d, e, f]: Matrix): Matrix => {
  const area = a * d - b * c;
  if (area === 0) return UNCHANGED;
  return [d / area, -b / area, -c / area, a / area, (c * f - d * e) / area, (b * e - a * f) / area];
};

/** To units; adding 0 turns -0 into 0. */
const rounded = (value: number) => Math.round(value) + 0;

/** Without the noise of the calculation, and without what is as usual. */
function componentFrom({ baseGlyph, smart }: GlyphComponent, [a, b, c, d, e, f]: Matrix): GlyphComponent {
  const [xScale, xyScale, yxScale, yScale] = [a, b, c, d].map((value) => Math.round(value * 1e6) / 1e6 + 0);
  return {
    baseGlyph,
    xOffset: rounded(e),
    yOffset: rounded(f),
    ...((xScale !== 1 || yScale !== 1 || xyScale !== 0 || yxScale !== 0) && { xScale, yScale, xyScale, yxScale }),
    ...(smart && { smart }),
  };
}

/** `layer` after `matrix`. Letters become as much wider as their outlines, unless they are turned. */
function changedLayer(layer: GlyphLayer, matrix: Matrix, reshape: GlyphChange["reshape"], ofPart: (name: string) => Matrix): GlyphLayer {
  const [a, b, c, d, , f] = matrix;
  const isTurned = Math.abs(b) > 1e-9;
  const { advanceHeight, verticalOrigin } = layer;
  const contours = reshape ? reshape(outlineOf(layer)) : outlineOf(layer);
  const isSame = matrix.every((value, i) => value === UNCHANGED[i]);
  if (isSame && !(layer.components ?? []).some(({ baseGlyph }) => ofPart(baseGlyph) !== UNCHANGED)) return reshape ? { ...layer, contours } : layer;
  return {
    ...layer,
    advanceWidth: isTurned ? layer.advanceWidth : rounded(layer.advanceWidth * Math.abs(a)),
    ...(!isTurned && advanceHeight !== undefined && { advanceHeight: rounded(advanceHeight * Math.abs(d)) }),
    ...(!isTurned && verticalOrigin !== undefined && { verticalOrigin: rounded(verticalOrigin * d + f) }),
    contours: roundContours(transformContours(contours, matrix)),
    anchors: layer.anchors.map((anchor) => ({ ...anchor, x: rounded(a * anchor.x + c * anchor.y + matrix[4]), y: rounded(b * anchor.x + d * anchor.y + f) })),
    // A part that has changed itself brings its own change along
    ...(layer.components && { components: layer.components.map((part) => componentFrom(part, matrixAfter(matrix, matrixAfter(componentMatrix(part), inverse(ofPart(part.baseGlyph)))))) }),
  };
}

/** `glyph` with another outline, width and so on in one master. */
export function withLayer(project: FontProject, glyph: GlyphData, masterId: string, layer: GlyphLayer): GlyphData {
  if (masterId !== defaultMasterId(project)) return { ...glyph, layers: { ...glyph.layers, [masterId]: layer } };
  // A place in vertical text that is as usual is left out
  return withOutlineFrom(glyph, layer, { advanceHeight: undefined, verticalOrigin: undefined, ...verticalFields(layer), advanceWidth: layer.advanceWidth, anchors: layer.anchors, components: layer.components ?? glyph.components });
}

/**
 * Changes letters of one master together, with their widths, anchors and parts.
 * Accented letters stay whole: a part goes along with its letter, whether the
 * letter it comes from is changed as well or not. The letters are taken as they
 * are in `from`, for a change that is adjusted while it is looked at.
 */
export function transformGlyphs(
  project: FontProject,
  names: readonly string[],
  { matrix = UNCHANGED, reshape }: GlyphChange,
  { masterId = defaultMasterId(project), from = project }: { masterId?: string; from?: FontProject } = {}
): FontProject {
  const layerOf = (name: string): GlyphLayer | null => (from.glyphs[name] && (masterLayer(from, name, masterId) ?? defaultLayer(from.glyphs[name]))) || null;
  const matrices = new Map<string, Matrix>();
  for (const name of names) {
    const layer = layerOf(name);
    if (!layer || !project.glyphs[name]) continue;
    if (typeof matrix !== "function") matrices.set(name, matrix);
    else {
      const box = contoursBounds((layer.components?.length ?? 0) > 0 ? decomposeGlyph(from, name, masterId) : layer.contours);
      matrices.set(name, (box && matrix(box, layer.advanceWidth)) || UNCHANGED);
    }
  }
  const ofPart = (name: string) => matrices.get(name) ?? UNCHANGED;
  const glyphs = { ...project.glyphs };
  for (const [name, own] of matrices) {
    const layer = layerOf(name)!;
    const changed = changedLayer(layer, own, reshape, ofPart);
    // The points of tens of thousands of letters are gigabytes: what was a text becomes one again
    glyphs[name] = withLayer(project, glyphs[name], masterId, isPacked(layer) ? packed(changed) : changed);
  }
  return { ...project, glyphs };
}

const scaledPairs = (pairs: KerningPair[], factor: number) => pairs.map((pair) => ({ ...pair, value: rounded(pair.value * factor) }));

/** Kerning of a master that goes along when all its letters become wider, as it was in `from`. */
export function scaleKerning(project: FontProject, factor: number, masterId = defaultMasterId(project), from = project): FontProject {
  if (masterId === defaultMasterId(project)) return { ...project, kerning: scaledPairs(from.kerning, factor) };
  const own = from.masters.find(({ id }) => id === masterId)?.kerning;
  return own ? { ...project, masters: project.masters.map((master) => (master.id === masterId ? { ...master, kerning: scaledPairs(own, factor) } : master)) } : project;
}

/**
 * Another number of units per em. Everything that is measured in units goes along,
 * in all masters, so that the letters look the same and stay on their artboards.
 */
export function setUnitsPerEm(project: FontProject, unitsPerEm: number): FontProject {
  const factor = unitsPerEm / project.metrics.unitsPerEm;
  if (factor === 1 || !(factor > 0)) return project;
  const scale = (value: number) => rounded(value * factor);
  const metricsOf = ({ italicAngle, unitsPerEm: _em, lines, ...heights }: FontVerticalMetrics): FontVerticalMetrics => ({
    ...(Object.fromEntries(Object.entries(heights).flatMap(([name, value]) => (typeof value === "number" ? [[name, scale(value)]] : []))) as Omit<FontVerticalMetrics, "italicAngle" | "unitsPerEm" | "lines">),
    italicAngle,
    unitsPerEm,
    ...(lines && {
      lines: {
        ...(lines.hhea && { hhea: { ascender: scale(lines.hhea.ascender), descender: scale(lines.hhea.descender), lineGap: scale(lines.hhea.lineGap) } }),
        ...(lines.typo && { typo: { ascender: scale(lines.typo.ascender), descender: scale(lines.typo.descender), lineGap: scale(lines.typo.lineGap) } }),
        ...(lines.win && { win: Object.fromEntries(Object.entries(lines.win).flatMap(([name, value]) => (value === undefined ? [] : [[name, scale(value)]]))) as typeof lines.win }),
        ...(lines.useTypo !== undefined && { useTypo: lines.useTypo }),
      },
    }),
  });
  const hintingOf = ({ zones, horizontalStems, verticalStems, blueShift, blueFuzz, blueScale, ...rest }: MasterHinting): MasterHinting => ({
    ...rest,
    ...(blueShift !== undefined && { blueShift: scale(blueShift) }),
    ...(blueFuzz !== undefined && { blueFuzz: scale(blueFuzz) }),
    // Pixels for each unit, of which there are fewer when the units are smaller
    ...(blueScale !== undefined && { blueScale: Math.round((blueScale / factor) * 1e6) / 1e6 }),
    ...(zones && { zones: zones.map(({ position, overshoot }) => ({ position: scale(position), overshoot: scale(overshoot) })) }),
    ...(horizontalStems && { horizontalStems: horizontalStems.map(scale) }),
    ...(verticalStems && { verticalStems: verticalStems.map(scale) }),
  });
  const matrix: Matrix = [factor, 0, 0, factor, 0, 0];
  const code = (text: string) => scaleFeatureCode(text, factor);
  const layerOf = (layer: GlyphLayer) => changedLayer(layer, matrix, undefined, () => matrix);
  const glyphs = Object.fromEntries(
    Object.entries(project.glyphs).map(([name, glyph]): [string, GlyphData] => [
      name,
      {
        ...withLayer(project, glyph, defaultMasterId(project), layerOf(defaultLayer(glyph))),
        ...scaleMetricsKeys(glyph, factor),
        ...(glyph.layers && { layers: Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, layerOf(layer)])) }),
        ...(glyph.nudges && { nudges: glyph.nudges.map((nudge) => ({ ...nudge, at: scale(nudge.at) })) }),
      },
    ])
  );
  return {
    ...project,
    metrics: metricsOf(project.metrics),
    masters: project.masters.map((master) => ({
      ...master,
      metrics: metricsOf(master.metrics),
      ...(master.kerning && { kerning: scaledPairs(master.kerning, factor) }),
      ...(master.verticalKerning && { verticalKerning: scaledPairs(master.verticalKerning, factor) }),
      ...(master.hinting && { hinting: hintingOf(master.hinting) }),
    })),
    kerning: scaledPairs(project.kerning, factor),
    ...(project.verticalKerning && { verticalKerning: scaledPairs(project.verticalKerning, factor) }),
    features: project.features.map((own) => (own.code ? { ...own, code: code(own.code) } : own)),
    ...(project.rawFeaHeader && { rawFeaHeader: code(project.rawFeaHeader) }),
    glyphs,
  };
}
